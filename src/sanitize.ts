import createDOMPurify from "dompurify";

export type Sanitizer = (html: string) => string;

/**
 * HTML filter for rendered Markdown, which may carry raw HTML from the document.
 * Keeps ordinary markup (`<details>`, `<img width>`, `<p align>`, `<kbd>` …) and drops
 * what could act as the app or dress up as it: scripts and event handlers (DOMPurify's
 * defaults), plus `<style>`, `<form>` and inline `style`.
 *
 * `id` and `name` would collide with the app's own element ids, so they become
 * `data-anchor`, which is what `#fragment` links in the preview look up. Images that
 * are not on the web get `data-local-src` in place of `src`, for the preview to load.
 */
export function createSanitizer(win: Window & typeof globalThis): Sanitizer {
  const purify = createDOMPurify(win);
  purify.addHook("beforeSanitizeAttributes", (node) => {
    if (node.nodeType !== 1) return;
    const anchor = node.getAttribute("id") || (node.nodeName === "A" ? node.getAttribute("name") : null);
    if (anchor && !node.hasAttribute("data-anchor")) node.setAttribute("data-anchor", anchor.toLowerCase());
  });
  purify.addHook("afterSanitizeAttributes", (node) => {
    if (node.nodeName !== "IMG") return;
    const src = node.getAttribute("src");
    if (!src || /^(https?:)?\/\//i.test(src) || /^data:/i.test(src)) return;
    node.removeAttribute("src");
    node.setAttribute("data-local-src", src);
  });
  return (html) =>
    purify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["style", "form"],
      FORBID_ATTR: ["style", "id", "name", "autoplay"],
    });
}
