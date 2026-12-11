import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { localTarget, renderMarkdown as render, scrollTopForLine, slugify } from "./markdown.ts";
import { createSanitizer } from "./sanitize.ts";

const sanitize = createSanitizer(new JSDOM("").window as unknown as Window & typeof globalThis);
const renderMarkdown = (text: string): Promise<string> => render(text, sanitize);

test("renderMarkdown renders blocks with their source lines", async () => {
  const html = await renderMarkdown("# Title\n\nSome *text*.\n\n```js\nlet a;\n```\n");
  assert.match(html, /<h1 data-line="0" data-anchor="title">Title<\/h1>/);
  assert.match(html, /<p data-line="2">Some <em>text<\/em>\.<\/p>/);
  assert.match(html, /<code data-line="4" class="language-js">/);
});

test("renderMarkdown supports GFM tables, strikethrough, autolinks and task lists", async () => {
  const html = await renderMarkdown(
    "| a | b |\n|---|---|\n| 1 | 2 |\n\n~~gone~~ https://example.com\n\n- [ ] todo\n- [x] done\n- plain\n",
  );
  assert.match(html, /<table/);
  assert.match(html, /<s>gone<\/s>/);
  assert.match(html, /<a href="https:\/\/example.com">/);
  assert.match(html, /<li data-line="6" class="task"><input type="checkbox" disabled=""> todo<\/li>/);
  assert.match(html, /<li data-line="7" class="task"><input type="checkbox" disabled="" checked=""> done<\/li>/);
  assert.match(html, /<li data-line="8">plain<\/li>/);
});

test("renderMarkdown keeps the document's ordinary HTML", async () => {
  const html = await renderMarkdown(
    '<p align="center"><img src="https://example.com/a.png" width="120"></p>\n\n<details><summary>More</summary>\n\nHidden *text*.\n\n</details>\n\nPress <kbd>Ctrl</kbd>. <!-- a comment -->\n',
  );
  assert.match(html, /<p align="center"><img src="https:\/\/example.com\/a.png" width="120"><\/p>/);
  assert.match(html, /<details><summary>More<\/summary>/);
  assert.match(html, /<em>text<\/em>/);
  assert.match(html, /<kbd>Ctrl<\/kbd>/);
  assert.doesNotMatch(html, /comment/);
});

test("renderMarkdown strips HTML that could act as the app", async () => {
  const html = await renderMarkdown(
    [
      "<script>alert(1)</script>",
      "<img src=x onerror=alert(1)>",
      "[x](javascript:alert(1)) <a href=\"javascript:alert(1)\">y</a>",
      "<style>body { display: none }</style>",
      "<div style=\"position: fixed; inset: 0\" id=\"modal\" onclick=\"alert(1)\">cover</div>",
      "<form action=\"https://example.com\"><input name=\"q\"></form>",
      "<iframe src=\"https://example.com\"></iframe>",
      "<span data-trusted=\"00000000-0000-0000-0000-000000000000-0\"></span>",
    ].join("\n\n"),
  );
  assert.doesNotMatch(html, /<script|onerror|onclick|href="javascript|<style|style=|<form|<iframe| id=| name=|data-trusted/i);
  assert.match(html, /<div data-anchor="modal">cover<\/div>/);
});

test("renderMarkdown colors code blocks by language", async () => {
  const html = await renderMarkdown("```js\nconst a = \"<b>\"; // why\n```\n\n```nonsense\na < b\n```\n\n```\nplain\n```\n");
  assert.match(html, /<code data-line="0" class="language-js"><span class="tok-keyword">const<\/span>/);
  assert.match(html, /<span class="tok-string">"&lt;b&gt;"<\/span>/);
  assert.match(html, /<span class="tok-comment">\/\/ why<\/span>/);
  assert.match(html, /<code data-line="4" class="language-nonsense">a &lt; b\n<\/code>/);
  assert.match(html, /<code data-line="8">plain\n<\/code>/);
});

test("renderMarkdown shows front matter as metadata, only at the top", async () => {
  const html = await renderMarkdown("---\ntitle: Hello\ntags: [a, b]\n---\n\n# Body\n\n---\n\ntext\n---\n");
  assert.match(html, /^<pre class="front-matter" data-line="0"><code>/);
  assert.match(html, /title/);
  assert.match(html, /<h1 data-line="5" data-anchor="body">Body<\/h1>/);
  assert.match(html, /<hr data-line="7">/);
  assert.match(html, /<h2 data-line="9" data-anchor="text">text<\/h2>/);
  assert.doesNotMatch(await renderMarkdown("---\nnever closed\n"), /front-matter/);
});

test("renderMarkdown renders footnotes with working anchors", async () => {
  const html = await renderMarkdown("Claim[^1].\n\n[^1]: The source.\n");
  assert.match(html, /<sup class="footnote-ref"><a href="#fn1" data-anchor="fnref1">\[1\]<\/a><\/sup>/);
  assert.match(html, /<section class="footnotes">/);
  assert.match(html, /<li class="footnote-item" data-anchor="fn1">/);
  assert.match(html, /The source\. <a href="#fnref1" class="footnote-backref">/);
});

test("renderMarkdown renders GitHub alerts", async () => {
  const html = await renderMarkdown("> [!WARNING]\n> Careful.\n\n> [!NOTE] inline is a plain quote\n\n> [!BOGUS]\n> plain\n");
  assert.match(html, /<blockquote data-line="0" class="alert alert-warning">\s*<p data-line="0"><span class="alert-title">Warning<\/span>Careful\.<\/p>/);
  assert.equal(html.match(/class="alert /g)?.length, 1);
  assert.match(html, /\[!NOTE\] inline is a plain quote/);
  assert.match(html, /\[!BOGUS\]/);
});

test("renderMarkdown typesets inline and block math", async () => {
  const html = await renderMarkdown(
    "Euler: $e^{i\\pi} + 1 = 0$.\n\n$$\n\\int_0^1 x^2\\,dx\n$$\n\n$$a^2 + b^2 = c^2$$\n\n```math\n\\frac{1}{2}\n```\n",
  );
  assert.match(html, /<p data-line="0">Euler: <span class="katex">/);
  assert.match(html, /<div class="math-block" data-line="2"><span class="katex-display">/);
  assert.match(html, /<div class="math-block" data-line="6"><span class="katex-display">/);
  assert.match(html, /<div class="math-block" data-line="8"><span class="katex-display">/);
  assert.equal(html.match(/katex-display/g)?.length, 3);
  assert.doesNotMatch(html, /\$/);
});

test("renderMarkdown accepts spaces inside inline math dollars", async () => {
  const html = await renderMarkdown("Padded $ x + y $, left $ a$, right $b $ and empty $ $.\n");
  assert.equal(html.match(/class="katex"/g)?.length, 3);
  assert.match(html, /and empty \$ \$\./);
});

test("renderMarkdown leaves prices, escaped dollars, code and unclosed math as text", async () => {
  const html = await renderMarkdown("It costs $5 and $10, or \\$x\\$.\n\n`$a$`\n\n$$\nnever closed\n");
  assert.doesNotMatch(html, /katex/);
  assert.match(html, /It costs \$5 and \$10, or \$x\$\./);
  assert.match(html, /<code>\$a\$<\/code>/);
  assert.match(html, /never closed/);
});

test("renderMarkdown shows a broken formula instead of failing", async () => {
  const html = await renderMarkdown("$\\frac{1$\n");
  assert.match(html, /katex-error/);
});

test("renderMarkdown leaves web images alone and detaches local ones", async () => {
  const html = await renderMarkdown("![web](https://example.com/a.png) ![local](./img/b%20c.png)\n\n<img src=\"logo.png\" width=\"80\">\n");
  assert.match(html, /<img src="https:\/\/example.com\/a.png" alt="web">/);
  assert.match(html, /<img alt="local" data-local-src=".\/img\/b%20c.png">/);
  assert.match(html, /<img width="80" data-local-src="logo.png">/);
});

test("heading anchors are slugged and deduplicated", async () => {
  assert.equal(slugify("  Hello, World! "), "hello-world");
  assert.equal(slugify("Åpen `code` & more"), "åpen-code--more");
  const html = await renderMarkdown("# Setup\n\n## Setup\n\n## Use `npm`\n");
  assert.match(html, /data-anchor="setup"/);
  assert.match(html, /data-anchor="setup-1"/);
  assert.match(html, /data-anchor="use-npm"/);
});

test("localTarget resolves links against the document's folder", () => {
  assert.equal(localTarget("other.md", "/home/me/docs/readme.md"), "/home/me/docs/other.md");
  assert.equal(localTarget("./img/a%20b.png", "/home/me/docs/readme.md"), "/home/me/docs/img/a b.png");
  assert.equal(localTarget("../x/y.md#part", "/home/me/docs/readme.md"), "/home/me/x/y.md");
  assert.equal(localTarget("/etc/hosts", "/home/me/docs/readme.md"), "/etc/hosts");
  assert.equal(localTarget("img/a.png", "C:\\docs\\readme.md"), "C:\\docs\\img\\a.png");
  assert.equal(localTarget("..\\a.png", "C:\\docs\\sub\\readme.md"), "C:\\docs\\a.png");
  assert.equal(localTarget("#part", "/home/me/readme.md"), null);
  assert.equal(localTarget("other.md", null), null);
});

test("scrollTopForLine interpolates between rendered blocks", () => {
  const anchors = [
    { line: 0, top: 10 },
    { line: 4, top: 110 },
    { line: 4, top: 120 },
    { line: 10, top: 420 },
  ];
  assert.equal(scrollTopForLine(anchors, 0), 10);
  assert.equal(scrollTopForLine(anchors, 2), 60);
  assert.equal(scrollTopForLine(anchors, 7), 270);
  assert.equal(scrollTopForLine(anchors, 50), 420);
  assert.equal(scrollTopForLine([{ line: 4, top: 100 }], 1), 25);
  assert.equal(scrollTopForLine([], 3), 0);
});
