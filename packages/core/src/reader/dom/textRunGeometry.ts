// Measures pdf.js text runs: the selector of a text layer's runs, sideways runs and the screen boxes of character ranges.

export const TEXT_RUN_SELECTOR = 'span[role="presentation"]';

/** The smallest box around `rects`. */
export function deriveUnionRect(rects: readonly DOMRect[]): DOMRect {
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  return new DOMRect(left, top, Math.max(...rects.map((r) => r.right)) - left, Math.max(...rects.map((r) => r.bottom)) - top);
}

/** Screen box of characters [from, to) of a run, which may hold nested find-highlight spans. */
export function deriveCharRangeRect(run: HTMLElement, from: number, to: number): DOMRect {
  const range = document.createRange();
  const walker = document.createTreeWalker(run, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!started && from <= seen + length) { range.setStart(node, Math.max(0, from - seen)); started = true; }
    if (started && to <= seen + length) { range.setEnd(node, Math.max(0, to - seen)); break; }
    seen += length;
  }
  // jsdom's Range has no getBoundingClientRect: fall back to the run's box there.
  const rect = started && !range.collapsed && typeof range.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
  return rect && rect.width > 0 ? rect : run.getBoundingClientRect();
}

/** A run of several characters that is taller than wide is set sideways. */
export function isSideways(text: string, rect: DOMRect): boolean {
  return text.trim().length > 3 && rect.height > rect.width * 1.5;
}
