// The Rendered view of a source's Markdown file: the note Markdown reader's HTML, with nothing left that could load, run or navigate.
import { markdownToClipboardHtml } from "../../qmd/clipboardHtml.js";
import { renderElement } from "../../ui/dom/index.js";

/** Reading a larger file into a document would stall the page; it is shown as source only. */
export const RENDERED_MAX_CHARS = 400_000;

export const isMarkdownPath = (path: string): boolean => /\.(md|markdown|qmd|rmd)$/i.test(path);

function readWebUrl(href: string | null): string | undefined {
  return href && /^https?:\/\//i.test(href) ? href : undefined;
}

/**
 * Renders `text`; raw HTML in it stays text. Web links call `onLink` instead of navigating, other links are plain text, and an image is named
 * rather than loaded: opening a source must not reach an address its author chose.
 */
export function renderSourceMarkdown(text: string, onLink: (url: string) => void): HTMLElement {
  // A template's content is inert, so no image is requested before it is replaced.
  const template = document.createElement("template");
  template.innerHTML = markdownToClipboardHtml(text);
  for (const image of template.content.querySelectorAll("img")) {
    image.replaceWith(renderElement("span", { class: "sv-image", text: `[Image: ${image.alt || image.getAttribute("src") || "no description"}]` }));
  }
  for (const link of template.content.querySelectorAll("a")) {
    const url = readWebUrl(link.getAttribute("href"));
    if (url) { link.title = url; } else { link.replaceWith(...link.childNodes); }
  }
  const el = renderElement("div", { class: "sv-rendered", tabindex: "0", role: "document", "aria-label": "Rendered file" });
  el.append(template.content);
  const follow = (event: MouseEvent): void => {
    const url = readWebUrl((event.target as Element).closest("a")?.getAttribute("href") ?? null);
    if (!url) return;
    event.preventDefault();
    if (event.button <= 1) onLink(url);
  };
  el.addEventListener("click", follow);
  el.addEventListener("auxclick", follow);
  return el;
}
