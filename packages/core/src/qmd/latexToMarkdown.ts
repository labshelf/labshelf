// Turns a fragment of LaTeX source into the LabShelf Markdown a note holds, for a LaTeX paste: sections, emphasis,
// citations, labelled equations, lists, references and quotes; anything else keeps its text and loses its command.
import { paperPageLink } from "./sendTo.js";

/** Display environments read as one `$$` block; the multi-line ones are wrapped in their single-equation form. */
const DISPLAY_ENVS = /\\begin\{(equation|align|alignat|gather|multline|eqnarray|displaymath)(\*?)\}(?:\{[^}]*\})?([\s\S]*?)\\end\{\1\2\}/g;
const WRAPPED: Readonly<Record<string, string>> = { align: "aligned", alignat: "aligned", eqnarray: "aligned", gather: "gathered" };
const SECTION_LEVELS: Readonly<Record<string, number>> = { part: 1, chapter: 1, section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 };
const CITE_COMMANDS = new Set(["cite", "citep", "citet", "citealp", "citealt", "parencite", "textcite", "autocite", "footcite", "Cite", "Citep", "Citet"]);
const REF_COMMANDS = new Set(["ref", "eqref", "autoref", "cref", "Cref", "pageref"]);
/** Commands written as a character. */
const ESCAPES: Readonly<Record<string, string>> = { "%": "%", "&": "&", $: "$", "#": "#", _: "_", "{": "{", "}": "}", " ": " ", ",": " ", ";": " ", "!": "" };
/** Commands without arguments that print something; the others print nothing. */
const WORDS: Readonly<Record<string, string>> = { LaTeX: "LaTeX", TeX: "TeX", ldots: "…", dots: "…", textendash: "–", textemdash: "—", S: "§" };
/** Label prefixes of LaTeX mapped to the ones a qmd body uses. */
const LABEL_KINDS: Readonly<Record<string, string>> = { eq: "eq", fig: "fig", tab: "tbl", tbl: "tbl", sec: "sec" };

const OPEN = "";
const CLOSE = "";

/** A LaTeX label as a qmd one of `kind` when it has no known prefix: `eq:energy` → `eq-energy`, `energy` → `eq-energy`. */
function qmdLabel(label: string, kind: string): string {
  const colon = label.indexOf(":");
  const prefix = colon < 0 ? undefined : LABEL_KINDS[label.slice(0, colon)];
  const rest = (prefix === undefined ? label : label.slice(colon + 1)).replace(/[^A-Za-z0-9_-]+/g, "-");
  return `${prefix ?? kind}-${rest}`;
}

/** The text between the brace at `open` and its match, and the index after the match; unbalanced text runs to the end. */
function braceGroup(text: string, open: number): { inner: string; end: number } {
  let depth = 0;
  for (let index = open; index < text.length; index++) {
    const char = text[index];
    if (char === "\\") { index++; continue; }
    if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return { inner: text.slice(open + 1, index), end: index + 1 };
  }
  return { inner: text.slice(open + 1), end: text.length };
}

/** The optional `[…]` and mandatory `{…}` arguments right after a command name ending at `at`. */
function readArguments(text: string, at: number): { optional: string[]; required: string[]; end: number } {
  const optional: string[] = [];
  const required: string[] = [];
  let index = at;
  for (;;) {
    if (text[index] === "[") {
      const close = text.indexOf("]", index);
      if (close < 0) break;
      optional.push(text.slice(index + 1, close));
      index = close + 1;
    } else if (text[index] === "{") {
      const group = braceGroup(text, index);
      required.push(group.inner);
      index = group.end;
    } else break;
  }
  return { optional, required, end: index };
}

/** A cite command: one key with a page locator becomes a page link, other keys a `[@a; @b]` citation. */
function citation(optional: readonly string[], keysArgument: string): string {
  const keys = keysArgument.split(",").map((key) => key.trim()).filter((key) => key !== "");
  if (keys.length === 0) return "";
  const page = /^\s*(?:pp?\.?\s*(?:~|\s)?\s*)?(\d+)\b/.exec(optional.at(-1) ?? "")?.[1];
  if (page !== undefined && keys.length === 1) return paperPageLink(keys[0]!, Number(page));
  return `[${keys.map((key) => `@${key}`).join("; ")}]`;
}

function reference(name: string, label: string): string {
  if (name === "eqref") return `@${qmdLabel(label, "eq")}`;
  const colon = label.indexOf(":");
  const known = colon < 0 ? undefined : LABEL_KINDS[label.slice(0, colon)];
  return known === undefined ? label : `@${qmdLabel(label, known)}`;
}

/** One command with its arguments as Markdown; `begin`, `end` and `item` stay for the block pass. */
function command(name: string, optional: readonly string[], required: readonly string[], raw: string): string {
  const [first = "", second = ""] = required;
  if (name === "begin" || name === "end" || name === "item") return raw;
  const level = SECTION_LEVELS[name.replace(/\*$/, "")];
  if (level !== undefined) return `\n\n${"#".repeat(level)} ${convertInline(required.at(-1) ?? "").trim()}\n\n`;
  if (CITE_COMMANDS.has(name)) return citation(optional, first);
  if (REF_COMMANDS.has(name)) return reference(name, first.trim());
  switch (name) {
    case "textbf": return `**${convertInline(first)}**`;
    case "emph": case "textit": case "textsl": return `*${convertInline(first)}*`;
    case "texttt": return `\`${first}\``;
    case "url": return `<${first}>`;
    case "href": return `[${convertInline(second)}](${first})`;
    case "label": case "footnote": case "index": return "";
  }
  if (required.length === 0) return WORDS[name] ?? "";
  return convertInline(required.at(-1) ?? "");
}

/** Replaces every command of `text` (outside math, which is protected beforehand) and drops grouping braces. */
function convertInline(text: string): string {
  let out = "";
  for (let index = 0; index < text.length;) {
    const char = text[index]!;
    if (char === "\\") {
      const next = text[index + 1] ?? "";
      if (next === "\\") { out += "\n"; index += 2; continue; }
      const escaped = ESCAPES[next];
      if (escaped !== undefined) { out += escaped; index += 2; continue; }
      const name = /^[A-Za-z]+\*?/.exec(text.slice(index + 1))?.[0];
      if (name === undefined) { out += next; index += 2; continue; }
      let at = index + 1 + name.length;
      if (name === "begin" || name === "end") {
        const args = readArguments(text, at);
        out += text.slice(index, args.end);
        index = args.end;
        continue;
      }
      if (name !== "item") while (text[at] === " " && (text[at + 1] === "{" || text[at + 1] === "[")) at++;
      const args = name === "item" ? { optional: [], required: [], end: at } : readArguments(text, at);
      out += command(name, args.optional, args.required, text.slice(index, args.end));
      index = args.end;
      // A command word swallows the space after it, as TeX does.
      if (args.required.length === 0 && args.optional.length === 0 && name !== "item" && text[index] === " " && !(name in WORDS)) index++;
      continue;
    }
    if (char === "{" || char === "}") { index++; continue; }
    out += char === "~" ? " " : char;
    index++;
  }
  return out;
}

/** Drops `%` comments; a line that held only a comment goes with it. */
function stripComments(text: string): string {
  return text.split("\n").flatMap((line) => {
    const match = /(^|[^\\])%/.exec(line);
    if (!match) return [line];
    const kept = line.slice(0, match.index + match[1]!.length);
    return kept.trim() === "" ? [] : [kept.trimEnd()];
  }).join("\n");
}

/** Moves math out of the text into `math`, leaving a placeholder: display math as its own block, inline math as `$…$`. */
function protectMath(text: string, math: string[]): string {
  const hold = (markdown: string): string => `${OPEN}${math.push(markdown) - 1}${CLOSE}`;
  const display = (body: string, env?: string): string => {
    const label = /\\label\{([^}]*)\}/.exec(body)?.[1];
    let tex = body.replace(/\\label\{[^}]*\}/g, "").replace(/\\(?:nonumber|notag)\b/g, "").trim();
    const wrapped = env === undefined ? undefined : WRAPPED[env];
    if (wrapped !== undefined) tex = `\\begin{${wrapped}}\n${tex}\n\\end{${wrapped}}`;
    return `\n\n${hold(`$$\n${tex}\n$$${label === undefined ? "" : ` {#${qmdLabel(label.trim(), "eq")}}`}`)}\n\n`;
  };
  return text
    .replace(DISPLAY_ENVS, (_all, env: string, _star: string, body: string) => display(body, env))
    .replace(/\\\[([\s\S]*?)\\\]/g, (_all, body: string) => display(body))
    .replace(/\$\$([\s\S]*?)\$\$/g, (_all, body: string) => display(body))
    .replace(/\\\(([\s\S]*?)\\\)/g, (_all, body: string) => hold(`$${body.trim()}$`))
    .replace(/(^|[^\\])\$((?:\\.|[^$\\])+)\$/g, (_all, before: string, body: string) => `${before}${hold(`$${body.trim()}$`)}`);
}

/** The lines of one list item: the marker on the first, the others (a nested list keeps its own indentation) under its text, blank lines dropped. */
function listItem(marker: string, text: string): string {
  const lines = text.trim().split("\n").map((line) => line.trimEnd()).filter((line) => line !== "");
  const indent = " ".repeat(marker.length + 1);
  return lines.map((line, index) => (index === 0 ? `${marker} ${line}` : `${indent}${line}`)).join("\n");
}

/** Converts itemize and enumerate environments, innermost first, into Markdown lists. */
function convertLists(text: string): string {
  const innermost = /\\begin\{(itemize|enumerate|description)\}((?:(?!\\begin\{(?:itemize|enumerate|description)\})[\s\S])*?)\\end\{\1\}/;
  let out = text;
  for (let match = innermost.exec(out); match; match = innermost.exec(out)) {
    const [whole, kind, body = ""] = match;
    const items = body.split(/\\item\b/).slice(1);
    const list = items.map((item, index) => {
      const term = /^\s*\[([^\]]*)\]/.exec(item);
      const content = term ? `**${term[1]!.trim()}** ${item.slice(term[0].length)}` : item;
      return listItem(kind === "enumerate" ? `${index + 1}.` : "-", content);
    }).join("\n");
    out = `${out.slice(0, match.index)}\n\n${list}\n\n${out.slice(match.index + whole.length)}`;
  }
  return out;
}

function convertQuotes(text: string): string {
  return text.replace(/\\begin\{(quote|quotation)\}([\s\S]*?)\\end\{\1\}/g, (_all, _env: string, body: string) => {
    const lines = body.split("\n").map((line) => line.trim());
    while (lines[0] === "") lines.shift();
    while (lines.at(-1) === "") lines.pop();
    return `\n\n${lines.map((line) => (line === "" ? ">" : `> ${line}`)).join("\n")}\n\n`;
  });
}

/**
 * The Markdown of a LaTeX fragment: `\section` → `#` (and deeper levels), `\textbf`/`\emph`/`\texttt` → `**`/`*`/backticks,
 * `\cite[p.~N]{k}` → `[k, p. N](labshelf:k#pN)`, `\cite{a,b}` → `[@a; @b]`, equation and align environments (and `\[…\]`)
 * with `\label{eq:x}` → `$$…$$ {#eq-x}`, itemize/enumerate → lists, `\ref{fig:x}`/`\eqref{eq:x}` → `@fig-x`/`@eq-x`, the
 * quote environment → `> ` lines. Comments are dropped; an unknown command keeps the text of its last argument and other
 * environments their content.
 */
export function latexToMarkdown(latex: string): string {
  const math: string[] = [];
  let text = protectMath(stripComments(latex.replace(/\r\n?/g, "\n")), math);
  text = convertInline(text);
  // LaTeX indentation is meaningless, Markdown's makes code blocks: every line starts flush before lists add their own.
  text = text.split("\n").map((line) => line.trim()).join("\n");
  text = convertQuotes(convertLists(text));
  text = text.replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])?/g, "\n");
  text = text.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return text.replace(new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g"), (_all, index: string) => math[Number(index)] ?? "");
}
