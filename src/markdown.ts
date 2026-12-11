import type { LanguageSupport } from "@codemirror/language";
import { classHighlighter, highlightCode } from "@lezer/highlight";
import type MarkdownIt from "markdown-it";
import type StateBlock from "markdown-it/lib/rules_block/state_block.mjs";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import type Token from "markdown-it/lib/token.mjs";
import { parserForLanguageName } from "./language.ts";
import type { Sanitizer } from "./sanitize.ts";

/** A rendered block's source line (0-based) and its offset from the top of the preview. */
export type Anchor = { line: number; top: number };

/** Per-render state, passed to markdown-it as its `env`. */
type RenderEnv = {
  /** Marks this render's placeholders, so a document cannot write one itself. */
  nonce: string;
  /** Our own HTML (typeset math), put back after the document's HTML is sanitized. */
  trusted: string[];
};

type CodeParser = LanguageSupport["language"]["parser"];

/** Parsers for code-fence languages seen so far; `null` for names we have no language for. */
const codeParsers = new Map<string, CodeParser | null>();

let renderer: Promise<MarkdownIt> | null = null;

/** Lazy so files that are not Markdown never load the renderer. */
function loadRenderer(): Promise<MarkdownIt> {
  renderer ??= Promise.all([import("markdown-it"), import("markdown-it-footnote"), import("katex")]).then(
    ([{ default: create }, { default: footnotes }, { default: katex }]) => {
      // Raw HTML passes through here and is filtered by the sanitizer in renderMarkdown.
      const md = create({ html: true, linkify: true, highlight: highlightCodeBlock });
      // The plugin's types come from markdown-it's CommonJS typings, which differ from the ESM ones.
      md.use(footnotes as unknown as (md: MarkdownIt) => void);
      md.core.ruler.push("preview", (state) => annotate(state.tokens, state.Token));

      md.block.ruler.before("table", "front_matter", frontMatter);
      md.renderer.rules.front_matter = (tokens, index, _options, _env, self) =>
        `<pre class="front-matter"${self.renderAttrs(tokens[index])}><code>${highlightCodeBlock(tokens[index].content, "yaml") || md.utils.escapeHtml(tokens[index].content)}</code></pre>\n`;

      // KaTeX positions glyphs with inline styles, which the sanitizer strips, so its output
      // goes around it. A formula KaTeX cannot parse is shown as written, in its error color.
      const typeset = (tex: string, displayMode: boolean, env: RenderEnv): string => {
        env.trusted.push(katex.renderToString(tex, { displayMode, throwOnError: false }));
        return `<span data-trusted="${env.nonce}-${env.trusted.length - 1}"></span>`;
      };
      md.block.ruler.before("fence", "math_block", mathBlock, { alt: ["paragraph", "reference", "blockquote", "list"] });
      md.inline.ruler.after("escape", "math_inline", mathInline);
      md.renderer.rules.math_inline = (tokens, index, _options, env) => typeset(tokens[index].content, false, env);
      md.renderer.rules.math_block = (tokens, index, _options, env, self) =>
        `<div class="math-block"${self.renderAttrs(tokens[index])}>${typeset(tokens[index].content, true, env)}</div>\n`;
      const fence = md.renderer.rules.fence;
      md.renderer.rules.fence = (tokens, index, options, env, self) =>
        fenceLanguage(tokens[index]) === "math"
          ? `<div class="math-block"${self.renderAttrs(tokens[index])}>${typeset(tokens[index].content, true, env)}</div>\n`
          : (fence?.(tokens, index, options, env, self) ?? "");
      return md;
    },
  );
  return renderer;
}

/**
 * Render Markdown to HTML that is safe to put in the app's window: CommonMark plus GFM
 * tables, strikethrough, autolinks, task lists, alerts and footnotes; YAML front matter;
 * code blocks colored by language; `$inline$` and `$$block$$` math (also a `math` fence)
 * typeset by KaTeX; and the document's own HTML, filtered through `sanitize`.
 *
 * Blocks carry `data-line` for scroll sync, and headings `data-anchor` for `#fragment` links.
 */
export async function renderMarkdown(text: string, sanitize: Sanitizer): Promise<string> {
  const md = await loadRenderer();
  const env: RenderEnv = { nonce: crypto.randomUUID(), trusted: [] };
  const tokens = md.parse(text, env);
  // Languages load on demand, but markdown-it highlights synchronously: fetch them first.
  const names = new Set(tokens.map((token) => (token.type === "front_matter" ? "yaml" : fenceLanguage(token))));
  await Promise.all(
    [...names].map(async (name) => {
      if (name && !codeParsers.has(name)) codeParsers.set(name, await parserForLanguageName(name));
    }),
  );
  const html = sanitize(md.renderer.render(tokens, md.options, env));
  return html.replace(/<span data-trusted="([\w-]+)-(\d+)"><\/span>/g, (_match, nonce: string, index: string) =>
    nonce === env.nonce ? (env.trusted[Number(index)] ?? "") : "",
  );
}

/** The language named on a code fence (` ```js title=x ` is `js`), or "" for none. */
function fenceLanguage(token: Token): string {
  return token.type === "fence" ? (token.info.trim().split(/\s+/)[0] ?? "").toLowerCase() : "";
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Code as `tok-*` spans, or "" (markdown-it then escapes it plainly) for unknown languages. */
function highlightCodeBlock(code: string, language: string): string {
  const parser = codeParsers.get(language.toLowerCase());
  if (!parser || code.length > 200_000) return "";
  let html = "";
  highlightCode(
    code,
    parser.parse(code),
    classHighlighter,
    (text, classes) => (html += classes ? `<span class="${classes}">${escapeText(text)}</span>` : escapeText(text)),
    () => (html += "\n"),
  );
  return html;
}

const ALERTS: Record<string, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

function annotate(tokens: Token[], TokenType: typeof Token): void {
  const slugs = new Map<string, number>();
  tokens.forEach((token, index) => {
    if (token.map && token.nesting >= 0 && token.type !== "inline") {
      token.attrSet("data-line", String(token.map[0]));
    }
    const inline = tokens[index + 1];
    if (token.type === "heading_open" && inline?.type === "inline") {
      token.attrSet("data-anchor", uniqueSlug(plainText(inline), slugs));
    }
    if (token.type === "list_item_open") markTask(token, tokens[index + 2], TokenType);
    if (token.type === "blockquote_open") markAlert(token, tokens[index + 2], TokenType);
  });
}

/** A quote whose first line is `[!NOTE]` (or TIP, IMPORTANT, WARNING, CAUTION) is a GitHub alert. */
function markAlert(quote: Token, inline: Token | undefined, TokenType: typeof Token): void {
  const children = inline?.type === "inline" ? inline.children : null;
  const first = children?.[0];
  if (!children || first?.type !== "text") return;
  const kind = /^\[!(\w+)\]$/.exec(first.content)?.[1]?.toLowerCase() ?? "";
  const title = ALERTS[kind];
  if (!title || (children[1] && children[1].type !== "softbreak")) return;
  const label = new TokenType("html_inline", "", 0);
  label.content = `<span class="alert-title">${title}</span>`;
  children.splice(0, 2, label);
  quote.attrJoin("class", `alert alert-${kind}`);
}

/** `---` … `---` at the very top of the file is YAML metadata, not a rule and a heading. */
function frontMatter(state: StateBlock, start: number, end: number, silent: boolean): boolean {
  if (start !== 0 || state.level !== 0 || state.src.slice(state.bMarks[0], state.eMarks[0]).trimEnd() !== "---") return false;
  let last = 1;
  while (last < end && !/^(---|\.\.\.)\s*$/.test(state.src.slice(state.bMarks[last], state.eMarks[last]))) last++;
  if (last >= end) return false;
  if (silent) return true;
  const token = state.push("front_matter", "pre", 0);
  token.block = true;
  token.content = state.src.slice(state.bMarks[1], state.bMarks[last]);
  token.map = [0, last + 1];
  state.line = last + 1;
  return true;
}

/** `$$ … $$` on one line or spanning several; an unclosed `$$` is left as text. */
function mathBlock(state: StateBlock, start: number, end: number, silent: boolean): boolean {
  if (state.sCount[start] - state.blkIndent >= 4) return false;
  const lineText = (line: number): string => state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
  const first = lineText(start);
  if (!first.startsWith("$$")) return false;
  let body = first.slice(2);
  let last = start;
  if (body.trimEnd().endsWith("$$")) {
    body = body.trimEnd().slice(0, -2);
  } else {
    for (last = start + 1; last < end; last++) {
      const text = lineText(last).trimEnd();
      if (text.endsWith("$$")) {
        body += `\n${text.slice(0, -2)}`;
        break;
      }
      body += `\n${text}`;
    }
    if (last >= end) return false;
  }
  if (!body.trim()) return false;
  if (silent) return true;
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.content = body;
  token.markup = "$$";
  token.map = [start, last + 1];
  state.line = last + 1;
  return true;
}

/**
 * `$…$` within a line, with or without spaces inside the dollars. The closing one must
 * not be followed by a digit, so prices like "$5 and $10" stay text.
 */
function mathInline(state: StateInline, silent: boolean): boolean {
  const { src, pos } = state;
  if (src[pos] !== "$") return false;
  const start = pos + 1;
  if (start >= state.posMax || src[start] === "$") return false;
  let close = start;
  for (;;) {
    close = src.indexOf("$", close);
    if (close < 0 || close >= state.posMax) return false;
    let slashes = 0;
    while (src[close - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) break;
    close++;
  }
  if (!src.slice(start, close).trim() || /\d/.test(src[close + 1] ?? "")) return false;
  if (!silent) {
    const token = state.push("math_inline", "math", 0);
    token.content = src.slice(start, close);
    token.markup = "$";
  }
  state.pos = close + 1;
  return true;
}

function plainText(inline: Token): string {
  return (inline.children ?? [])
    .filter((child) => child.type === "text" || child.type === "code_inline")
    .map((child) => child.content)
    .join("");
}

/** GitHub-style heading anchor: lowercase, punctuation dropped, spaces to hyphens. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function uniqueSlug(text: string, seen: Map<string, number>): string {
  const slug = slugify(text);
  const count = seen.get(slug) ?? 0;
  seen.set(slug, count + 1);
  return count === 0 ? slug : `${slug}-${count}`;
}

/** Turn a list item starting `[ ]` or `[x]` into a read-only checkbox. */
function markTask(item: Token, inline: Token | undefined, TokenType: typeof Token): void {
  const first = inline?.type === "inline" ? inline.children?.[0] : undefined;
  if (!inline || first?.type !== "text") return;
  const match = /^\[([ xX])\]\s+/.exec(first.content);
  if (!match) return;
  first.content = first.content.slice(match[0].length);
  inline.content = inline.content.slice(match[0].length);
  const box = new TokenType("html_inline", "", 0);
  box.content = `<input type="checkbox" disabled${match[1] === " " ? "" : " checked"}> `;
  inline.children?.unshift(box);
  item.attrJoin("class", "task");
}

/**
 * The file a relative link or image in the document at `basePath` points to, or `null`
 * when it has no path part. Drops `?query` and `#fragment`, decodes `%20`, and folds
 * `.` and `..` so the same file always gives the same path.
 */
export function localTarget(href: string, basePath: string | null | undefined): string | null {
  let raw = href.replace(/[?#].*$/, "");
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Not percent-encoded after all; use it as written.
  }
  if (!raw) return null;
  const absolute = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("/") || raw.startsWith("\\\\");
  if (!absolute && !basePath) return null;
  const dir = absolute || !basePath ? "" : basePath.slice(0, Math.max(basePath.lastIndexOf("/"), basePath.lastIndexOf("\\")) + 1);
  const full = dir + raw;
  const slash = (basePath ?? raw).includes("\\") ? "\\" : "/";
  const root = /^([a-zA-Z]:)?[\\/]+/.exec(full)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of full.slice(root.length).split(/[\\/]+/)) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return root.replace(/[\\/]+/g, slash) + parts.join(slash);
}

/** Where to scroll the preview so that source `line` (fractional, 0-based) sits at its top. */
export function scrollTopForLine(anchors: readonly Anchor[], line: number): number {
  let before: Anchor = { line: 0, top: 0 };
  for (const anchor of anchors) {
    if (anchor.line > line) {
      const share = (line - before.line) / (anchor.line - before.line);
      return before.top + share * (anchor.top - before.top);
    }
    before = anchor;
  }
  return before.top;
}
