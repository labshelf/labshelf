/** Replaces each stretch from `open` to the next `close`, in linear time on any text; an `open` without a `close` stays. */
export function dropBetween(text: string, open: string, close: string, replacement = " "): string {
  let out = "";
  let from = 0;
  for (;;) {
    const start = text.indexOf(open, from);
    const end = start < 0 ? -1 : text.indexOf(close, start + open.length);
    if (end < 0) { return out + text.slice(from); }
    out += text.slice(from, start) + replacement;
    from = end + close.length;
  }
}
