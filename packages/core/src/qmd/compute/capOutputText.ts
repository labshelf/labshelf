// Keeps the text a cell printed within what a note stores, whichever runner printed it.

/** The stored size of one run's printed text: longer lines are cut, and past the line or character budget the middle is left out. */
const MAX_LINE_CHARS = 5_000;
const MAX_STORED_LINES = 2_000;
const MAX_STORED_CHARS = 200_000;
const HEAD_SHARE = 0.75;

function cutLine(line: string): string {
  return line.length <= MAX_LINE_CHARS ? line : `${line.slice(0, MAX_LINE_CHARS)}… (${line.length - MAX_LINE_CHARS} more characters)`;
}

/** @returns `text` within the stored budget: lines cut to MAX_LINE_CHARS, and the head and tail of a longer text around one `… N lines not shown …` line. */
export function capOutputText(text: string): string {
  const ending = text.endsWith("\n") ? "\n" : "";
  const lines = (ending ? text.slice(0, -1) : text).split("\n").map(cutLine);
  const size = lines.reduce((total, line) => total + line.length + 1, 0);
  if (lines.length <= MAX_STORED_LINES && size <= MAX_STORED_CHARS) { return lines.join("\n") + ending; }
  const head: string[] = [];
  const tail: string[] = [];
  let used = 0;
  const headBudget = MAX_STORED_CHARS * HEAD_SHARE;
  for (const line of lines) {
    if (head.length >= MAX_STORED_LINES * HEAD_SHARE || used + line.length > headBudget) { break; }
    head.push(line);
    used += line.length + 1;
  }
  for (let i = lines.length - 1; i >= head.length; i--) {
    const line = lines[i]!;
    if (head.length + tail.length >= MAX_STORED_LINES || used + line.length > MAX_STORED_CHARS) { break; }
    tail.unshift(line);
    used += line.length + 1;
  }
  const left = lines.length - head.length - tail.length;
  return [...head, `… ${left} lines not shown …`, ...tail].join("\n") + ending;
}
