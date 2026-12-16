/** Lists the declarations of R, Julia, Mathematica and JavaScript or TypeScript files with their line spans, without a parser. */
// TRAP: listCodeSymbols (writing/codeLinks) also reads R and Julia, but scans to the end of the file for every unclosed bracket or block, and reads a Julia transpose `x'` as a string.
import { findStatementEnd, lastCodeLine, readCodeText, type CodeText, type StatementRules } from "./codeText.js";
import { nestSymbols, type OutlineKind, type OutlineSymbol } from "./outlineSymbol.js";

function spanOf(code: CodeText, line: number, end: number): OutlineSymbol["lines"] {
  return { start: line + 1, end: lastCodeLine(code, line, end) + 1 };
}

/** The offset of the next character that is not a space or a line break. */
function skipSpace(masked: string, from: number): number {
  let at = from;
  while (at < masked.length && /\s/.test(masked[at]!)) { at++; }
  return at;
}

// ---- R

const R_FUNCTION = /^[ \t]*([\p{L}.][\p{L}\p{N}_.]*|`[^`]+`)[ \t]*(?:<<?-|=)[ \t]*(?:function[ \t]*|\\)(?=\()/u;
const R_STATEMENT: StatementRules = { continues: (last, before) => "+-*/^<>=&|~,!:?".includes(last) || (last === "%" && before !== "") };

/** @param text with LF line breaks */
export function outlineR(text: string): OutlineSymbol[] {
  const code = readCodeText("r", text);
  const found: OutlineSymbol[] = [];
  code.lines.forEach((line, index) => {
    const match = R_FUNCTION.exec(line);
    if (!match) { return; }
    const argumentsEnd = code.partner[code.starts[index]! + match[0].length]!;
    const body = argumentsEnd < 0 ? -1 : skipSpace(code.masked, argumentsEnd + 1);
    const end = body < 0 ? code.starts[index]! : code.masked[body] === "{" ? code.partner[body]! + 1 : findStatementEnd(code, body, R_STATEMENT);
    found.push({ name: match[1]!.replace(/`/g, ""), kind: "function", lines: spanOf(code, index, end) });
  });
  return nestSymbols(found);
}

// ---- Julia

const JL_NAME = "[\\p{L}_][\\p{L}\\p{M}\\p{N}_.!′]*";
const JL_BLOCK = new RegExp(`^[ \\t]*(?:@[\\w.]+[ \\t]+)*(?:(function|macro|module|baremodule)|(?:mutable[ \\t]+)?(struct)|(?:abstract|primitive)[ \\t]+(type))[ \\t]+(${JL_NAME})`, "u");
const JL_CONST = new RegExp(`^[ \\t]*const[ \\t]+(${JL_NAME})(?=[ \\t]*(?:::[^=]*)?=)`, "u");
const JL_SHORT = new RegExp(`^[ \\t]*(?:@[\\w.]+[ \\t]+)*(${JL_NAME})(?=[({])`, "u");
const JL_ASSIGNS = /[ \t]*(?:(?:::|where\b)[^=\n]*)?=(?!=)/y;
const JL_TOKEN = /[([{]|[)\]}]|(?<![\p{L}\p{N}_:.@!])(?:(?:abstract|primitive)[ \t]+type|function|macro|if|for|while|begin|let|struct|quote|do|try|module|baremodule|end)(?![\p{L}\p{N}_!])/gu;
// These open or close a block at the left margin only outside brackets, so an unclosed bracket ends there.
const JL_MARGIN = /^(?:end|function|macro|struct|mutable|module|abstract)\b/;
const JL_STATEMENT: StatementRules = { continues: (last) => "+-*/^<>=&|~,:?".includes(last) };

/** @param text with LF line breaks */
export function outlineJulia(text: string): OutlineSymbol[] {
  const code = readCodeText("julia", text);
  const blockEnds = findJuliaBlockEnds(code.lines);
  const found: OutlineSymbol[] = [];
  code.lines.forEach((line, index) => {
    const block = JL_BLOCK.exec(line);
    if (block) {
      const kind: OutlineKind = block[2] ? "struct" : block[3] ? "type" : block[1] === "baremodule" ? "module" : block[1] as OutlineKind;
      found.push({ name: block[4]!, kind, lines: { start: index + 1, end: (blockEnds.get(index) ?? index) + 1 } });
      return;
    }
    const start = code.starts[index]!;
    const constant = JL_CONST.exec(line);
    if (constant) {
      found.push({ name: constant[1]!, kind: "variable", lines: spanOf(code, index, findStatementEnd(code, start, JL_STATEMENT)) });
      return;
    }
    const short = JL_SHORT.exec(line);
    if (!short) { return; }
    let at = start + short[0].length;
    if (code.masked[at] === "{") { at = code.partner[at]! + 1; }
    if (code.masked[at] !== "(" || code.partner[at]! < 0) { return; }
    JL_ASSIGNS.lastIndex = code.partner[at]! + 1;
    if (!JL_ASSIGNS.test(code.masked)) { return; }
    // `f(x) = begin … end` closes with its block.
    const end = findStatementEnd(code, JL_ASSIGNS.lastIndex, JL_STATEMENT);
    const last = Math.max(lastCodeLine(code, index, end), blockEnds.get(index) ?? index);
    found.push({ name: short[1]!, kind: "function", lines: { start: index + 1, end: last + 1 } });
  });
  return nestSymbols(found);
}

/** For each line that opens a block, the line of the `end` of its first one. */
function findJuliaBlockEnds(lines: readonly string[]): Map<number, number> {
  const ends = new Map<number, number>();
  const open: { line: number; first: boolean }[] = [];
  let depth = 0;
  lines.forEach((line, index) => {
    if (JL_MARGIN.test(line)) { depth = 0; }
    let first = true;
    for (const [token] of line.matchAll(JL_TOKEN)) {
      if ("([{".includes(token)) { depth++; continue; }
      if (")]}".includes(token)) { depth = Math.max(0, depth - 1); continue; }
      if (depth > 0) { continue; }
      if (token !== "end") { open.push({ line: index, first }); first = false; continue; }
      const closed = open.pop();
      if (closed?.first) { ends.set(closed.line, index); }
    }
  });
  return ends;
}

// ---- Mathematica

const WL_NAME = /[\p{L}$][\p{L}\p{N}$`]*/uy;
const WL_ASSIGNS = /^\s*\^?(?::=|=(?![=!.]))/;
const WL_STATEMENT: StatementRules = {
  // A lone `&` ends a pure function; every other operator here needs its right side.
  continues: (last, before) => "=+-*/@<>~:,|^?".includes(last) || (last === "&" && before === "&"),
};

/** @param text with LF line breaks */
export function outlineWolfram(text: string): OutlineSymbol[] {
  const code = readCodeText("wolfram", text);
  const { masked, partner } = code;
  const found: OutlineSymbol[] = [];
  for (let at = skipSpace(masked, 0); at < masked.length; at = skipSpace(masked, at)) {
    const end = findStatementEnd(code, at, WL_STATEMENT);
    WL_NAME.lastIndex = at;
    const name = WL_NAME.exec(masked)?.[0];
    if (name) {
      let after = at + name.length;
      while (masked[after] === "[" && partner[after]! >= 0) { after = partner[after]! + 1; }
      const left = masked.slice(at, after);
      let rest = masked.slice(after, end);
      // `f[x_] /; x > 0 := …`
      if (/^\s*\/;/.test(rest)) { rest = rest.slice(Math.max(0, rest.indexOf(":="))); }
      if (WL_ASSIGNS.test(rest)) {
        const takesArguments = left.includes("[") && (left.includes("_") || /^\s*\^?:=/.test(rest));
        found.push({ name, kind: takesArguments ? "function" : "variable", lines: spanOf(code, code.lineAt(at), end) });
      }
    }
    at = end + 1;
  }
  return found;
}

// ---- JavaScript and TypeScript

const JS_NAME = "[\\p{L}$_][\\p{L}\\p{N}$_]*";
const JS_DECLARATION = new RegExp(`^[ \\t]*(?:export[ \\t]+)?(?:default[ \\t]+)?(?:declare[ \\t]+)?(?:(?:abstract|async)[ \\t]+)*(?:(function)(?:[ \\t]*\\*[ \\t]*|[ \\t]+)|(?:const[ \\t]+)?(enum)[ \\t]+|(class|interface|type|namespace|module|const|let|var)[ \\t]+)(${JS_NAME})`, "u");
const JS_MEMBER = new RegExp(`^[ \\t]*(?:(?:public|private|protected|static|override|abstract|async|readonly|get|set|accessor|declare)[ \\t]+)*\\*?[ \\t]*(#?${JS_NAME})[?!]?[ \\t]*(?:(?=[(<])|=[ \\t]*(?=(?:async[ \\t]*)?(?:\\(|function\\b)))`, "u");
const JS_FUNCTION_VALUE = new RegExp(`[ \\t]*=\\s*(?:async\\s*)?(?:function\\b|${JS_NAME}\\s*=>|(\\())`, "uy");
const JS_TYPE_BODY = /[ \t]*[=<]/y;

const jsContinues = (last: string, before: string): boolean => "=+-*/%&|^,<?:!~.".includes(last) || (last === ">" && before === "=");
const JS_BODY: StatementRules = {
  continues: jsContinues,
  resumes: (masked, at, last) => last !== "}" && (masked[at] === "{" || masked[at] === ":" || /^(?:extends|implements)\b/.test(masked.slice(at, at + 11))),
};
const JS_VALUE: StatementRules = { continues: jsContinues, resumes: (masked, at) => ".?:=&|+-*/%<>".includes(masked[at]!) };

/** @param text with LF line breaks */
export function outlineJavaScript(text: string): OutlineSymbol[] {
  const code = readCodeText("javascript", text);
  const { masked, partner, enclosing } = code;
  const found: OutlineSymbol[] = [];
  const classBodies = new Set<number>();
  const namespaceBodies = new Set<number>();
  code.lines.forEach((line, index) => {
    const start = code.starts[index]!;
    if (classBodies.has(enclosing[index]!)) {
      const member = JS_MEMBER.exec(line);
      if (member) { found.push({ name: member[1]!, kind: "method", lines: spanOf(code, index, findStatementEnd(code, start, JS_BODY)) }); }
      return;
    }
    const match = JS_DECLARATION.exec(line);
    if (!match) { return; }
    const word = match[1] ?? match[2] ?? match[3]!;
    const nameEnd = start + match[0].length;
    const isValue = word === "const" || word === "let" || word === "var" || word === "type";
    JS_TYPE_BODY.lastIndex = nameEnd;
    if (word === "type" && !JS_TYPE_BODY.test(masked)) { return; }
    // A variable inside a function is a detail of that function.
    if (isValue && word !== "type" && enclosing[index]! >= 0 && !namespaceBodies.has(enclosing[index]!)) { return; }
    const end = findStatementEnd(code, nameEnd - 1, isValue ? JS_VALUE : JS_BODY);
    if (word === "class" || word === "namespace" || word === "module") {
      const close = findLastBrace(masked, nameEnd, end);
      if (close >= 0 && partner[close]! >= 0) { (word === "class" ? classBodies : namespaceBodies).add(partner[close]!); }
    }
    const kind: OutlineKind = word === "module" ? "namespace" : word === "const" || word === "let" || word === "var" ? (isFunctionValue(code, nameEnd) ? "function" : "variable") : word as OutlineKind;
    found.push({ name: match[4]!, kind, lines: spanOf(code, index, end) });
  });
  return nestSymbols(found);
}

function findLastBrace(masked: string, from: number, end: number): number {
  let at = end - 1;
  while (at > from && /\s/.test(masked[at]!)) { at--; }
  return masked[at] === "}" ? at : -1;
}

/** Whether the variable holds a function: `= function`, `= x =>` or `= (x) =>`. */
function isFunctionValue(code: CodeText, nameEnd: number): boolean {
  JS_FUNCTION_VALUE.lastIndex = nameEnd;
  const match = JS_FUNCTION_VALUE.exec(code.masked);
  if (!match) { return false; }
  if (match[1] === undefined) { return true; }
  const close = code.partner[JS_FUNCTION_VALUE.lastIndex - 1]!;
  return close >= 0 && /^\s*(?:=>|:[^=\n]*=>)/.test(code.masked.slice(close + 1, close + 200));
}
