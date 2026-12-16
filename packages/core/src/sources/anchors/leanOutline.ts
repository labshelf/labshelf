/** Lists the declarations of a Lean 4 file with their full names and marks the ones left unproved, without a parser. */
import { lastCodeLine, readCodeText, type CodeText } from "./codeText.js";
import type { OutlineKind, OutlineSymbol } from "./outlineSymbol.js";

const MODIFIERS = "private|protected|public|meta|noncomputable|unsafe|partial|nonrec|local|scoped";
const DECLARATIONS = "theorem|lemma|def|abbrev|structure|class|inductive|instance|axiom";
const OTHER_COMMANDS = "namespace|section|end|mutual|open|variable|universe|set_option|attribute|example|import|export|opaque|alias|include|omit|initialize|"
  + "notation3?|infix[lr]?|prefix|postfix|macro|macro_rules|syntax|declare_syntax_cat|elab|elab_rules|simproc|run_cmd|run_meta|irreducible_def|add_decl_doc|deriving[ \\t]+instance";

// A body never starts a line with one of these at its declaration's indentation or less, so they end it.
const COMMAND = new RegExp(`[ \\t]*(?:@\\[|#[a-z]|(?:${MODIFIERS}|${DECLARATIONS}|${OTHER_COMMANDS})(?![\\p{L}\\p{N}_'.!?]))`, "uy");
const MODIFIER = new RegExp(`(?:${MODIFIERS})(?=\\s)`, "y");
const DECLARATION = new RegExp(`(${DECLARATIONS})(?![\\p{L}\\p{N}_'.!?])`, "uy");
const NAME = /(?:«[^»\n]*»|[^\s:({[⦃«"|,=@])+/uy;
const SCOPE = /^[ \t]*(?:@\[[^\]]*\][ \t]*)?(?:(?:public|noncomputable|meta)[ \t]+)*(namespace|section|mutual|end)(?![\p{L}\p{N}_'.!?])[ \t]*((?:«[^»]*»|[^\s«])*)/u;
// `admit` is the tactic spelling of `sorry`. TRAP: `stop`, which skips the rest of a proof, is not recognised.
const SORRY = /(?<![\p{L}\p{N}_'.«!?])(?:sorry|admit)(?![\p{L}\p{N}_'!?])/u;
const INSTANCE_NAME_MAX = 120;

/** `namespace` is the full name of the namespace inside the scope, empty at the root. */
interface Scope { name: string; namespace: string }
interface Header { kind: OutlineKind; name: string; line: number }

/** @param text with LF line breaks */
export function outlineLean(text: string): OutlineSymbol[] {
  const code = readCodeText("lean", text);
  const raw = text.split("\n");
  const scopes: Scope[] = [];
  const symbols: OutlineSymbol[] = [];
  for (let line = 0; line < code.lines.length; line++) {
    if (!startsCommand(code, line)) { continue; }
    const scope = SCOPE.exec(code.lines[line]!);
    if (scope) { applyScope(scopes, scope[1]!, scope[2]!); continue; }
    const header = readHeader(code, code.starts[line]!);
    if (!header) { continue; }
    const end = findDeclarationEnd(code, header.line, indentOf(code.lines[line]!));
    const body = code.lines.slice(line, end + 1).join("\n");
    const unproved = header.kind === "axiom" ? "axiom" : SORRY.test(body) ? "sorry" : undefined;
    symbols.push({
      name: deriveFullName(scopes, header.name), kind: header.kind,
      lines: { start: findDocStart(code, raw, line) + 1, end: end + 1 }, ...(unproved && { unproved }),
    });
    line = end;
  }
  return symbols;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

function startsCommand(code: CodeText, line: number): boolean {
  COMMAND.lastIndex = 0;
  return COMMAND.test(code.lines[line]!);
}

function applyScope(scopes: Scope[], command: string, name: string): void {
  if (command === "namespace") {
    // `namespace A.B` opens two scopes, which `end A.B` or `end B` and `end A` close.
    for (const part of name.match(/(?:«[^»]*»|[^.«])+/g) ?? []) { scopes.push({ name: part, namespace: joinName(scopes, part) }); }
    return;
  }
  if (command !== "end") { scopes.push({ name: command === "section" ? name : "", namespace: scopes[scopes.length - 1]?.namespace ?? "" }); return; }
  let rest = name;
  do {
    const closed = scopes.pop();
    if (!closed || closed.name === "" || rest === closed.name || !rest.endsWith(`.${closed.name}`)) { return; }
    rest = rest.slice(0, -closed.name.length - 1);
  } while (rest !== "");
}

function joinName(scopes: readonly Scope[], name: string): string {
  const namespace = scopes[scopes.length - 1]?.namespace;
  return namespace ? `${namespace}.${name}` : name;
}

const deriveFullName = (scopes: readonly Scope[], name: string): string => name.startsWith("_root_.") ? name.slice("_root_.".length) : joinName(scopes, name);

/** Reads attributes and modifiers, over several lines if need be, then the declaration keyword and its name. */
function readHeader(code: CodeText, from: number): Header | undefined {
  const { masked, partner } = code;
  let at = skipSpace(masked, from);
  for (;;) {
    MODIFIER.lastIndex = at;
    if (masked.startsWith("@[", at) && partner[at + 1]! >= 0) { at = skipSpace(masked, partner[at + 1]! + 1); } else if (MODIFIER.test(masked)) { at = skipSpace(masked, MODIFIER.lastIndex); } else { break; }
  }
  DECLARATION.lastIndex = at;
  const keyword = DECLARATION.exec(masked);
  if (!keyword) { return undefined; }
  const line = code.lineAt(at);
  at = skipSpace(masked, DECLARATION.lastIndex);
  let kind = keyword[1] as OutlineKind;
  if (kind === "class" && /^(?:inductive|abbrev)\s/.test(masked.slice(at, at + 10))) { at = skipSpace(masked, masked.indexOf(" ", at)); }
  if (kind === "instance" && /^\(\s*priority\b/.test(masked.slice(at, at + 40)) && partner[at]! >= 0) { at = skipSpace(masked, partner[at]! + 1); }
  NAME.lastIndex = at;
  // `foo.{u}` leaves the dot of its universe list behind.
  const name = NAME.exec(masked)?.[0].replace(/\.$/, "");
  if (name) { return { kind, name, line }; }
  return kind === "instance" ? { kind, name: deriveInstanceName(masked, at), line } : undefined;
}

/** An instance without a name is called by what it states, since Lean's own generated name needs its elaborator. */
function deriveInstanceName(masked: string, from: number): string {
  const statement = masked.slice(from, from + 1000).split(/:=|\bwhere\b|\n[ \t]*\n/, 1)[0]!;
  return `instance ${statement.replace(/\s+/g, " ").trim()}`.slice(0, INSTANCE_NAME_MAX).trim();
}

function skipSpace(masked: string, from: number): number {
  let at = from;
  while (at < masked.length && /\s/.test(masked[at]!)) { at++; }
  return at;
}

function findDeclarationEnd(code: CodeText, line: number, indent: number): number {
  let next = line + 1;
  while (next < code.lines.length && !(startsCommand(code, next) && indentOf(code.lines[next]!) <= indent)) { next++; }
  return lastCodeLine(code, line, next < code.lines.length ? code.starts[next]! : code.masked.length);
}

/** The first line of the `/-- … -/` right above the declaration, which Lean reads as part of it. */
function findDocStart(code: CodeText, raw: readonly string[], line: number): number {
  let start = line - 1;
  if (start < 0 || !raw[start]!.trimEnd().endsWith("-/")) { return line; }
  while (start >= 0 && code.lines[start]!.trim() === "") {
    const text = raw[start]!.trimStart();
    if (text.startsWith("/-")) { return text.startsWith("/--") ? start : line; }
    start--;
  }
  return line;
}
