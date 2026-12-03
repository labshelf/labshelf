/** Decodes the LaTeX a .bib value carries (accents, special letters, escapes, dashes, quotes, text commands, braces) into plain Unicode text. */

const COMBINING: ReadonlyMap<string, string> = new Map([
  ["'", "́"], ["`", "̀"], ["^", "̂"], ["\"", "̈"], ["~", "̃"], ["=", "̄"], [".", "̇"],
  ["u", "̆"], ["v", "̌"], ["H", "̋"], ["c", "̧"], ["k", "̨"], ["r", "̊"],
]);
const LETTERS: ReadonlyMap<string, string> = new Map([
  ["ss", "ß"], ["aa", "å"], ["AA", "Å"], ["ae", "æ"], ["AE", "Æ"], ["oe", "œ"], ["OE", "Œ"], ["o", "ø"], ["O", "Ø"], ["l", "ł"], ["L", "Ł"],
]);
const ESCAPES = new Set(["&", "%", "$", "#", "_", "{", "}"]);

/** @returns `text` with its LaTeX commands decoded, the remaining braces removed, whitespace collapsed and the result NFC-normalised. */
export function decodeLatex(text: string): string {
  return scan(text, false).replace(/\s+/g, " ").trim().normalize("NFC");
}

/** @returns the offset just after the `}` that closes the `{` at `open` (escaped characters skipped), or -1 when it never closes. */
export function balancedGroupEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "\\") { i += 1; } else if (text[i] === "{") { depth += 1; } else if (text[i] === "}" && (depth -= 1) === 0) { return i + 1; }
  }
  return -1;
}

// Like balancedGroupEnd, but an unclosed group runs to the end of the text.
function groupEnd(text: string, open: number): number {
  const end = balancedGroupEnd(text, open);
  return end < 0 ? text.length : end;
}

// The offset just after the control word or control symbol that starts at `at` (a backslash).
function commandEnd(text: string, at: number): number {
  const word = /[A-Za-z]+/y;
  word.lastIndex = at + 1;
  return word.test(text) ? word.lastIndex : Math.min(at + 2, text.length);
}

function skipSpaces(text: string, at: number): number {
  while (at < text.length && /\s/.test(text[at]!)) { at += 1; }
  return at;
}

// Reads the argument of an accent command at `at`: a braced group, a command such as `\i`, or one character.
function readAccentArgument(text: string, at: number): { value: string; end: number } {
  if (text[at] === "{") {
    const end = groupEnd(text, at);
    return { value: scan(text.slice(at + 1, text[end - 1] === "}" ? end - 1 : end), true), end };
  }
  if (text[at] === "\\") {
    const end = commandEnd(text, at);
    return { value: scan(text.slice(at, end), true), end };
  }
  return at < text.length ? { value: text[at]!, end: at + 1 } : { value: "", end: at };
}

function scan(text: string, inAccent: boolean): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const char = text[i]!;
    if (char === "\\") {
      const next = text[i + 1];
      if (next === undefined) { break; }
      const name = text.slice(i + 1, commandEnd(text, i));
      const isWord = /^[A-Za-z]+$/.test(name);
      const mark = COMBINING.get(name);
      if (mark !== undefined) {
        const argument = readAccentArgument(text, skipSpaces(text, i + 1 + name.length));
        out += argument.value === "" ? "" : argument.value[0]! + mark + argument.value.slice(1);
        i = argument.end;
      } else if (isWord) {
        i += 1 + name.length;
        const letter = name === "i" ? (inAccent ? "i" : "ı") : name === "j" ? (inAccent ? "j" : "ȷ") : LETTERS.get(name);
        out += letter ?? "";
        // TeX skips the spaces after a control word.
        i = skipSpaces(text, i);
      } else {
        i += 2;
        if (ESCAPES.has(next)) { out += next; } else if (next === "\\" || next === " " || next === ",") { out += " "; } else if (next !== "-") { out += next; }
      }
    } else if (char === "$") {
      let close = i + 1;
      while (close < text.length && text[close] !== "$") { close += text[close] === "\\" ? 2 : 1; }
      if (close >= text.length) { out += char; i += 1; } else { out += text.slice(i, close + 1); i = close + 1; }
    } else if (char === "{" || char === "}") {
      i += 1;
    } else if (char === "~") {
      out += " "; i += 1;
    } else if (text.startsWith("---", i)) {
      out += "—"; i += 3;
    } else if (text.startsWith("--", i)) {
      out += "–"; i += 2;
    } else if (text.startsWith("``", i)) {
      out += "“"; i += 2;
    } else if (text.startsWith("''", i)) {
      out += "”"; i += 2;
    } else {
      out += char; i += 1;
    }
  }
  return out;
}
