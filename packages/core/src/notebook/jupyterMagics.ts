// Turns the IPython-only lines of a Python cell (magics, shell commands, `name?`) into comments, since LabShelf runs plain Python.

const MAGIC = /^[ \t]*(?:%[A-Za-z_][\w.]*|!\S)/;
const ASSIGNED_MAGIC = /^[ \t]*[A-Za-z_][\w, \t.]*=[ \t]*(?:%[A-Za-z_]|!\S)/;
const HELP = /^[ \t]*(?:\?{1,2}[\w.]+|[\w.]+\?{1,2})[ \t]*$/;

// `%time f()` times a statement the notebook still needs, so the statement stays.
const TIMED = /^([ \t]*)%time(?:it)?[ \t]+(?![-\s])(.+)$/;

const MAGIC_COMMENT = "# Jupyter only, not run:";

/** Where a line of Python starts: inside a triple-quoted string, inside open brackets or after a `\`, a `%` or `!` is not a magic. */
interface LineState { quote: string | null; depth: number; continued: boolean }

/** The state after `line`; only what decides whether the next line starts a statement is followed. */
function advance(line: string, from: LineState): LineState {
  let { quote, depth } = from;
  let i = 0;
  while (i < line.length) {
    if (quote !== null) {
      if (line[i] === "\\") { i += 2; continue; }
      if (line.startsWith(quote, i)) { i += quote.length; quote = null; continue; }
      i += 1;
      continue;
    }
    const char = line[i]!;
    if (char === "#") { break; }
    if (char === "\"" || char === "'") {
      quote = line.startsWith(char.repeat(3), i) ? char.repeat(3) : char;
      i += quote.length;
      continue;
    }
    if ("([{".includes(char)) { depth += 1; } else if (")]}".includes(char)) { depth = Math.max(0, depth - 1); }
    i += 1;
  }
  const continued = /\\$/.test(line);
  // A one-line string ends with its line unless a backslash continues it.
  return { quote: quote !== null && quote.length === 1 && !continued ? null : quote, depth, continued };
}

/** The name of the cell magic (`%%bash`) a cell starts with, or undefined. */
export function cellMagicOf(code: string): string | undefined {
  const first = code.split("\n").find((line) => line.trim() !== "");
  return /^%%([A-Za-z_][\w.]*)/.exec(first?.trimEnd() ?? "")?.[1];
}

/** @returns the code with each IPython-only line commented out (a timed statement keeps its statement), its indentation kept, and how many there were. A block left with no statement gets a `pass`. */
export function commentOutMagics(code: string): { code: string; count: number } {
  let state: LineState = { quote: null, depth: 0, continued: false };
  let count = 0;
  const out: string[] = [];
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fresh = state.quote === null && state.depth === 0 && !state.continued;
    if (!fresh || !(MAGIC.test(line) || ASSIGNED_MAGIC.test(line) || HELP.test(line))) {
      out.push(line);
      state = advance(line, state);
      continue;
    }
    count += 1;
    const timed = TIMED.exec(line);
    if (timed) {
      const statement = `${timed[1]!}${timed[2]!}`;
      out.push(statement);
      state = advance(statement, state);
      continue;
    }
    const indent = /^[ \t]*/.exec(line)![0];
    // An indented magic may be the only statement of its block, and a `pass` beside other statements changes nothing.
    if (indent !== "") { out.push(`${indent}pass`); }
    out.push(`${indent}${MAGIC_COMMENT} ${line.trim()}`);
    // A shell command may run over several lines with a trailing backslash.
    while (/\\[ \t]*$/.test(lines[i]!) && i + 1 < lines.length) {
      i += 1;
      out.push(`${indent}${MAGIC_COMMENT} ${lines[i]!.trim()}`);
    }
  }
  return { code: out.join("\n"), count };
}
