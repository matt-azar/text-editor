import "katex/dist/katex.min.css";
import { renderMarkdown, scrollTopForLine, type Anchor } from "./markdown.ts";
import { createSanitizer } from "./sanitize.ts";

export type PreviewHost = {
  /** A link that is not an in-page `#fragment` was clicked. */
  openLink(href: string): void;
  /** Object URL for an image file the document references, or `null` if it cannot be shown. */
  loadImage(src: string): Promise<string | null>;
};

export type Preview = {
  /** Replace the preview with `text` rendered; keeps the scroll position. */
  render(text: string): Promise<void>;
  /** Resolves when the rendered document's images and math fonts have loaded, or failed to. */
  ready(): Promise<void>;
  /** Scroll so source `line` (fractional, 0-based) is at the top, or to the bottom when `atEnd`. */
  scrollToLine(line: number, atEnd: boolean): void;
  /** Empty the pane and forget loaded images, for another document or when hiding. */
  reset(): void;
};

export function createPreview(el: HTMLElement, host: PreviewHost): Preview {
  /** Bumps per render and reset; a slower, older render is dropped. */
  let seq = 0;
  let anchors: Anchor[] | null = null;
  const sanitize = createSanitizer(window);
  const images = new Map<string, Promise<string | null>>();

  const onLink = (event: MouseEvent): void => {
    const link = (event.target as Element | null)?.closest?.("a[href]");
    if (!link) return;
    // Never let the webview navigate away from the app.
    event.preventDefault();
    if (event.type !== "click") return;
    const href = link.getAttribute("href") ?? "";
    if (!href.startsWith("#")) {
      host.openLink(href);
      return;
    }
    let name = href.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {
      // Use it as written.
    }
    el.querySelector(`[data-anchor="${CSS.escape(name.toLowerCase())}"]`)?.scrollIntoView();
  };
  el.addEventListener("click", onLink);
  el.addEventListener("auxclick", onLink);
  // Images change the layout as they arrive.
  el.addEventListener("load", () => (anchors = null), true);
  window.addEventListener("resize", () => (anchors = null));
  // So do math fonts.
  document.fonts.addEventListener("loadingdone", () => (anchors = null));

  function measure(): Anchor[] {
    const base = el.getBoundingClientRect().top - el.scrollTop;
    return [...el.querySelectorAll<HTMLElement>("[data-line]")]
      // Footnotes are gathered at the end, out of source order.
      .filter((node) => !node.closest(".footnotes"))
      .map((node) => ({ line: Number(node.dataset.line), top: node.getBoundingClientRect().top - base }));
  }

  function loadImages(): void {
    for (const img of el.querySelectorAll<HTMLImageElement>("img[data-local-src]")) {
      const src = img.dataset.localSrc ?? "";
      let url = images.get(src);
      if (!url) {
        url = host.loadImage(src).catch(() => null);
        images.set(src, url);
      }
      void url.then((loaded) => {
        if (loaded && img.isConnected) img.src = loaded;
      });
    }
  }

  return {
    async render(text) {
      const mine = ++seq;
      const html = await renderMarkdown(text, sanitize);
      if (mine !== seq) return;
      const top = el.scrollTop;
      el.innerHTML = html;
      anchors = null;
      loadImages();
      el.scrollTop = top;
    },
    async ready() {
      await Promise.all(images.values());
      const loading = [...el.querySelectorAll("img")]
        .filter((img) => img.src && !img.complete)
        .map(
          (img) =>
            new Promise((done) => {
              img.addEventListener("load", done, { once: true });
              img.addEventListener("error", done, { once: true });
            }),
        );
      // A web image that never answers should not hold the caller forever.
      await Promise.race([Promise.all(loading), new Promise((done) => setTimeout(done, 5000))]);
      if (el.querySelector(".katex")) {
        const fonts: Promise<unknown>[] = [];
        document.fonts.forEach((font) => {
          if (font.family.includes("KaTeX")) fonts.push(font.load().catch(() => null));
        });
        await Promise.all(fonts);
      }
      await document.fonts.ready;
    },
    scrollToLine(line, atEnd) {
      anchors ??= measure();
      // The first block sits below the pane's padding; the top of the source is still the top.
      el.scrollTop = atEnd ? el.scrollHeight : line <= 0 ? 0 : scrollTopForLine(anchors, line);
    },
    reset() {
      seq++;
      el.replaceChildren();
      el.scrollTop = 0;
      anchors = null;
      for (const url of images.values()) {
        void url.then((loaded) => {
          if (loaded) URL.revokeObjectURL(loaded);
        });
      }
      images.clear();
    },
  };
}
