/**
 * Blanks the comments and strings of a source text in one pass, keeping every offset and line break, so a line scanner
 * reads only code. Comments become spaces and strings become `"`, so a line holding only a string is not blank.
 */

export type MaskLanguage = "lean" | "r" | "julia" | "wolfram" | "javascript";

interface Span { end: number; fill: " " | "\"" }
/** Reads what a token opens at `at`; "plain" when it opens nothing, "unclosed" when its closing is missing. */
type Reader = (text: string, at: number, token: string) => Span | "plain" | "unclosed";

interface Rules { tokens: RegExp; read: Reader }

const IDENTIFIER_CHAR = /[\p{L}\p{N}_'!?₀-₉]/u;

const lineEnd = (text: string, at: number): number => {
  const end = text.indexOf("\n", at);
  return end < 0 ? text.length : end;
};

const lineComment: Reader = (text, at) => ({ end: lineEnd(text, at), fill: " " });

/** A comment that may hold comments of its own; unclosed, it runs to the end of the file as the compilers read it. */
function nestedComment(marks: RegExp, open: string): Reader {
  return (text, at) => {
    const scan = new RegExp(marks, "g");
    scan.lastIndex = at;
    let depth = 0;
    for (let match = scan.exec(text); match; match = scan.exec(text)) {
      depth += match[0] === open ? 1 : -1;
      if (depth === 0) { return { end: scan.lastIndex, fill: " " }; }
    }
    return { end: text.length, fill: " " };
  };
}

/** A string closed by `quote`, where a backslash escapes the next character. */
function readString(text: string, from: number, quote: string, limit: number): Span | "unclosed" {
  for (let i = from; i < limit; i++) {
    if (text[i] === "\\") { i++; } else if (text.startsWith(quote, i)) { return { end: i + quote.length, fill: "\"" }; }
  }
  return "unclosed";
}

const CHARACTER = /'(?:\\[^\n][0-9A-Fa-f{}]{0,10}|[^\\'\n])'/uy;

/** A character literal; a quote after a name or a bracket is a prime or a transpose instead. */
const character: Reader = (text, at) => {
  if (at > 0 && (IDENTIFIER_CHAR.test(text[at - 1]!) || ")]}.".includes(text[at - 1]!))) { return "plain"; }
  CHARACTER.lastIndex = at;
  return CHARACTER.test(text) ? { end: CHARACTER.lastIndex, fill: "\"" } : "plain";
};

const leanComment = nestedComment(/\/-|-\//, "/-");
const juliaComment = nestedComment(/#=|=#/, "#=");
const wolframComment = nestedComment(/\(\*|\*\)/, "(*");

const readLean: Reader = (text, at, token) => {
  if (token === "--") { return lineComment(text, at, token); }
  if (token === "/-") { return leanComment(text, at, token); }
  if (token === "'") { return character(text, at, token); }
  const open = at + token.length;
  if (token === "\"" || (at > 0 && IDENTIFIER_CHAR.test(text[at - 1]!))) { return readString(text, open, "\"", text.length); }
  const close = `"${token.slice(1, -1)}`;
  const end = text.indexOf(close, open);
  return end < 0 ? "unclosed" : { end: end + close.length, fill: "\"" };
};

const readJulia: Reader = (text, at, token) => {
  if (token === "#=") { return juliaComment(text, at, token); }
  if (token === "#") { return lineComment(text, at, token); }
  return token === "'" ? character(text, at, token) : readString(text, at + token.length, token, text.length);
};

const REGEX_MAX_LENGTH = 1000;

/** A regular expression literal, told from a division by what stands before it. */
function readRegex(text: string, at: number): Span | "plain" | "unclosed" {
  let before = at - 1;
  while (before >= 0 && (text[before] === " " || text[before] === "\t")) { before--; }
  if (before >= 0 && !"(,=:[!&|?{};\n+".includes(text[before]!) && !/\b(?:return|typeof|case|in|of)$/.test(text.slice(Math.max(0, before - 8), before + 1))) { return "plain"; }
  const limit = Math.min(lineEnd(text, at), at + REGEX_MAX_LENGTH);
  let inClass = false;
  for (let i = at + 1; i < limit; i++) {
    const char = text[i]!;
    if (char === "\\") { i++; } else if (char === "[") { inClass = true; } else if (char === "]") { inClass = false; } else if (char === "/" && !inClass) { return { end: i + 1, fill: "\"" }; }
  }
  return "unclosed";
}

const readJavaScript: Reader = (text, at, token) => {
  if (token === "//") { return lineComment(text, at, token); }
  if (token === "/*") {
    const end = text.indexOf("*/", at + 2);
    return { end: end < 0 ? text.length : end + 2, fill: " " };
  }
  return token === "/" ? readRegex(text, at) : readString(text, at + 1, token, lineEnd(text, at));
};

const RULES: Readonly<Record<MaskLanguage, Rules>> = {
  lean: { tokens: /--|\/-|r#*"|"|'/g, read: readLean },
  r: { tokens: /#|"|'|`/g, read: (text, at, token) => token === "#" ? lineComment(text, at, token) : token === "`" ? "plain" : readString(text, at + 1, token, text.length) },
  julia: { tokens: /#=|#|"""|"|`|'/g, read: readJulia },
  wolfram: { tokens: /\(\*|"/g, read: (text, at, token) => token === "\"" ? readString(text, at + 1, token, text.length) : wolframComment(text, at, token) },
  javascript: { tokens: /\/\/|\/\*|\/|"|'|`|\{|\}/g, read: readJavaScript },
};

/** @param text with LF line breaks */
export function maskCode(language: MaskLanguage, text: string): string {
  const { tokens, read } = RULES[language];
  const scan = new RegExp(tokens, "g");
  const out: string[] = [];
  let copied = 0;
  const blank = (from: number, span: Span): void => {
    out.push(text.slice(copied, from), text.slice(from, span.end).replace(/[^\n]/g, span.fill));
    copied = span.end;
    scan.lastIndex = span.end;
  };
  // For each open `${` of a JavaScript template, the braces open inside it.
  const templates: number[] = [];
  const template = (from: number): void => {
    let end = from + 1;
    while (end < text.length && text[end] !== "`" && !text.startsWith("${", end)) { end += text[end] === "\\" ? 2 : 1; }
    const opens = text.startsWith("${", end);
    if (opens) { templates.push(0); }
    blank(from, { end: Math.min(text.length, end + (opens ? 2 : 1)), fill: "\"" });
  };
  // INVARIANT: a token whose closing is missing is not searched for again up to where that search ended; this keeps the pass linear.
  const unclosedUntil = new Map<string, number>();
  for (let match = scan.exec(text); match; match = scan.exec(text)) {
    const token = match[0];
    const at = match.index;
    if (language === "javascript" && (token === "`" || token === "{" || token === "}")) {
      const open = templates.length - 1;
      if (token === "`") { template(at); } else if (open >= 0 && token === "{") { templates[open]!++; } else if (open >= 0 && templates[open]! > 0) { templates[open]!--; } else if (open >= 0) { templates.pop(); template(at); }
      continue;
    }
    if (at < (unclosedUntil.get(token) ?? 0)) { continue; }
    const span = read(text, at, token);
    if (span === "unclosed") { unclosedUntil.set(token, language === "javascript" ? lineEnd(text, at) : text.length); } else if (span !== "plain") { blank(at, span); }
  }
  out.push(text.slice(copied));
  return out.join("");
}
