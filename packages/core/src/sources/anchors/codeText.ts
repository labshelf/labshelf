/** The positions a line scanner needs in masked code: line starts, matching brackets and where a statement ends. */
import { maskCode, type MaskLanguage } from "./maskCode.js";

export interface CodeText {
  /** The code with comments and strings blanked, offset for offset. */
  masked: string;
  lines: readonly string[];
  /** The offset where each line starts. */
  starts: readonly number[];
  /** For the offset of a bracket, the offset of its partner; -1 anywhere else and for a bracket without one. */
  partner: Int32Array;
  /** For each line, the offset of the innermost bracket open where it starts, or -1. */
  enclosing: Int32Array;
  lineAt(offset: number): number;
  /** Where the statements already read end, by the rules and the offset of each line they continue on. */
  statementEnds: Map<StatementRules, Map<number, number>>;
}

const CLOSER: Readonly<Record<string, string>> = { "(": ")", "[": "]", "{": "}" };

/** @param text with LF line breaks */
export function readCodeText(language: MaskLanguage, text: string): CodeText {
  const masked = maskCode(language, text);
  const lines = masked.split("\n");
  const starts: number[] = [];
  let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }
  const lineAt = (at: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle]! <= at) { low = middle; } else { high = middle - 1; } }
    return low;
  };
  return { masked, lines, starts, ...matchBrackets(masked, lines.length), lineAt, statementEnds: new Map() };
}

function matchBrackets(masked: string, lineCount: number): { partner: Int32Array; enclosing: Int32Array } {
  const partner = new Int32Array(masked.length).fill(-1);
  const enclosing = new Int32Array(lineCount).fill(-1);
  const open: number[] = [];
  let braces = 0;
  let line = 0;
  for (let i = 0; i < masked.length; i++) {
    const char = masked[i]!;
    if (char === "\n") { enclosing[++line] = open[open.length - 1] ?? -1; continue; }
    if (char === "(" || char === "[" || char === "{") { open.push(i); braces += char === "{" ? 1 : 0; continue; }
    if (char !== ")" && char !== "]" && char !== "}") { continue; }
    // A closing brace ends the brackets left open inside it, so one typo does not swallow the rest of the file.
    if (char === "}" && braces > 0) { while (masked[open[open.length - 1]!] !== "{") { open.pop(); } }
    const top = open[open.length - 1];
    if (top === undefined || CLOSER[masked[top]!] !== char) { continue; }
    open.pop();
    braces -= char === "}" ? 1 : 0;
    partner[top] = i;
    partner[i] = top;
  }
  return { partner, enclosing };
}

export interface StatementRules {
  /** Whether the code up to a line break, ending in these two characters, needs the next line. */
  continues: (last: string, beforeLast: string) => boolean;
  /** Whether the next line, starting at `at`, carries the statement on. */
  resumes?: (masked: string, at: number, last: string) => boolean;
}

/** The offset after the statement starting at `from`: its `;`, its line break, or the bracket that closes around it. */
export function findStatementEnd(code: CodeText, from: number, rules: StatementRules): number {
  const known = code.statementEnds.get(rules) ?? new Map<number, number>();
  code.statementEnds.set(rules, known);
  // Declarations that run into each other (`a =` line after line) share an end, so it is read once.
  const continued: number[] = [];
  const end = readStatement(code, from, rules, known, continued);
  for (const line of continued) { known.set(line, end); }
  return end;
}

function readStatement(code: CodeText, from: number, rules: StatementRules, known: ReadonlyMap<number, number>, continued: number[]): number {
  const { masked, partner } = code;
  let last = "";
  let beforeLast = "";
  let i = from;
  while (i < masked.length) {
    const char = masked[i]!;
    // `/;` is Mathematica's condition sign, and no other language here ends a statement in `/`.
    if ((char === ";" && masked[i - 1] !== "/") || char === ")" || char === "]" || char === "}") { return i; }
    if (char === "\n") {
      let next = i + 1;
      while (next < masked.length && /\s/.test(masked[next]!)) { next++; }
      if (next >= masked.length || !(last === "" || rules.continues(last, beforeLast) || rules.resumes?.(masked, next, last))) { return i; }
      const end = known.get(next);
      if (end !== undefined) { return end; }
      continued.push(next);
      i = next;
      continue;
    }
    if (char in CLOSER) {
      const close = partner[i]!;
      if (close < 0) { const end = masked.indexOf("\n", i); return end < 0 ? masked.length : end; }
      beforeLast = "";
      last = masked[close]!;
      i = close + 1;
      continue;
    }
    if (char !== " " && char !== "\t") { beforeLast = last; last = char; }
    i++;
  }
  return masked.length;
}

/** The 0-based line of the last code before `end`, for a declaration that starts on `line`. */
export function lastCodeLine(code: CodeText, line: number, end: number): number {
  let last = Math.max(line, code.lineAt(Math.max(0, end - 1)));
  while (last > line && code.lines[last]!.trim() === "") { last--; }
  return last;
}
