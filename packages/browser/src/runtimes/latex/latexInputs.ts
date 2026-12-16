// The pure side of compiling LaTeX in the page: the project as TeX sees it, what a pass asks for next, and the problems read from its log.
import { extractBiberErrors, parseTexLog, type BuildProblem, type LatexEngine } from "@labshelf/core";

/** A project as TeX sees it from the main file's folder: every path relative to that folder, files outside it under `../`. */
export interface LatexJob {
  main: string;
  stem: string;
  files: Map<string, Uint8Array>;
  /** The project path of a file TeX names; the main file for one of TeX Live's own. */
  toProjectPath(path: string): string;
}

/** The name TeX gets for a main file whose own name its command line would split or misread. */
const MAIN_ALIAS = "labshelf-main.tex";

export function deriveLatexJob(main: string, files: ReadonlyMap<string, Uint8Array>): LatexJob {
  const folder = main.split("/").slice(0, -1);
  const relative = (path: string): string => {
    const parts = path.split("/");
    let shared = 0;
    while (shared < folder.length && shared < parts.length - 1 && folder[shared] === parts[shared]) { shared++; }
    return [...folder.slice(shared).map(() => ".."), ...parts.slice(shared)].join("/");
  };
  const own = main.slice(main.lastIndexOf("/") + 1);
  const name = /^[\w.+-]+$/.test(own) ? own : MAIN_ALIAS;
  const projectPaths = new Map([...files.keys()].map((path) => [relative(path), path]));
  const source = files.get(main);
  const staged = new Map([...files].map(([path, bytes]) => [relative(path), bytes]));
  if (name !== own && source) {
    staged.set(name, source);
    projectPaths.set(name, main);
  }
  return {
    main: name, stem: name.replace(/\.[^.]+$/, ""), files: staged,
    toProjectPath: (path) => projectPaths.get(path) ?? (path.startsWith("/") ? main : [...folder, path].join("/")),
  };
}

const captures = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1]!);

/** The .aux files of the chapters `\include` reads, named by the main .aux. */
export function nestedAuxFiles(aux: string): string[] {
  return captures(aux, /\\@input\{([^}]+)\}/g);
}

/** What BibTeX reads from the .aux files (citations, databases, style); undefined when the document uses no BibTeX. A change in it, not in the prose, asks for a new run. */
export function readBibtexRequest(aux: string): { control: string; databases: string[] } | undefined {
  const databases = captures(aux, /\\bibdata\{([^}]*)\}/g).flatMap((names) => names.split(",")).map((name) => name.trim()).filter(Boolean);
  if (databases.length === 0) { return undefined; }
  return { control: (aux.match(/\\(?:citation|bibdata|bibstyle)\{[^}]*\}/g) ?? []).join("\n"), databases: databases.map((name) => name.endsWith(".bib") ? name : `${name}.bib`) };
}

const PARENT = /^(?:\.\.\/)+/;
/** The folder Biber's worker sees for files above the main file's, since it refuses `..`. */
const PARENT_ALIAS = "_parent/";

/** Biber's inputs: the .bib and configuration files, with those outside the main file's folder renamed in both the .bcf and the files. */
export function deriveBiberFiles(bcf: Uint8Array, files: ReadonlyMap<string, Uint8Array>): { bcf: Uint8Array; files: Record<string, Uint8Array> } {
  let control = new TextDecoder().decode(bcf);
  const inputs: Record<string, Uint8Array> = {};
  for (const [path, bytes] of files) {
    if (!/(?:\.bib|\.bbx|\.cbx|\.lbx|(?:^|\/)biber\.conf)$/i.test(path)) { continue; }
    const name = path.replace(PARENT, PARENT_ALIAS);
    if (name !== path) { control = control.split(`>${path}<`).join(`>${name}<`); }
    inputs[name] = bytes;
  }
  return { bcf: new TextEncoder().encode(control), files: inputs };
}

const asCharacters = (bytes: string): string => new TextDecoder().decode(Uint8Array.from(bytes, (byte) => byte.charCodeAt(0)));

/**
 * A .bbl as Biber meant it. The WebAssembly build writes each character it decoded from a macro (`{\~a}`, `{\o}`) as UTF-8 twice, beside text that is
 * right; the pairs matched here are such bytes and never occur in real text. Accents come apart from their letters, which pdfLaTeX cannot set, so they are joined.
 */
export function repairBiberText(bbl: string): string {
  return bbl
    .replace(/[\u00cc\u00cd][\u0080-\u00bf]|[\u00c2-\u00df][\u0080-\u009f]|\u00c3[\u00a5\u00a6\u00b0\u00b8\u00be]|\u00c4\u00b1|[\u00e0-\u00ef][\u0080-\u009f][\u0080-\u00bf]/g, asCharacters)
    .replace(/\p{L}\p{M}+/gu, (letter) => letter.normalize("NFC"));
}

/** Whether the log of a pass asks for another one. TeX wraps its log lines, so any space may be a line break. */
export function asksForRerun(log: string): boolean {
  return /\bre-?run\s+(?:to\s+get|LaTeX)/i.test(log);
}

/** graphicx loads epstopdf, which warns on every document that the page has no shell. An EPS figure still fails with its own error. */
const NO_SHELL = /^Package epstopdf: Shell escape feature is not enabled/;
const NOT_INSTALLED = /^(Package|Document class) "(.+)" is not installed\.$/;

/** Everything before the document's body. The .aux files of another preamble can hold commands this one does not define. */
export function readPreamble(source: string): string {
  const body = source.indexOf("\\begin{document}");
  return body === -1 ? source : source.slice(0, body);
}

/** The files of the packages and classes the log says are missing. */
export function missingFiles(log: string, engine: LatexEngine): string[] {
  return parseTexLog(log, engine).flatMap(({ message }) => {
    const missing = NOT_INSTALLED.exec(message);
    return missing ? [`${missing[2]}${missing[1] === "Package" ? ".sty" : ".cls"}`] : [];
  });
}

/**
 * The problems of the run's log, named by the paths TeX used, and one error when it made no PDF yet names none.
 * `unreachable` holds the missing files TeX Live does have, so only their download failed.
 */
export function deriveLatexProblems(log: string, engine: LatexEngine, hasPdf: boolean, unreachable: ReadonlySet<string> = new Set()): BuildProblem[] {
  const problems = parseTexLog(log, engine).filter(({ message }) => !NO_SHELL.test(message)).map((problem): BuildProblem => {
    const missing = NOT_INSTALLED.exec(problem.message);
    if (missing && unreachable.has(`${missing[2]}${missing[1] === "Package" ? ".sty" : ".cls"}`)) {
      return { ...problem, message: `${missing[1]} "${missing[2]}" could not be downloaded.`, hint: "Check your connection, then compile again." };
    }
    // core's explanation points at tlmgr; the page has all of TeX Live and installs nothing.
    return missing ? { ...problem, message: `${missing[1]} "${missing[2]}" is not in TeX Live.`, hint: "Check the name, or add its file to the project." } : problem;
  });
  if (!hasPdf && !problems.some((problem) => problem.severity === "error")) {
    problems.push({ severity: "error", message: "LaTeX stopped without a PDF and its log names no error." });
  }
  return problems;
}

/** The errors of a BibTeX or Biber log. */
export function deriveBibliographyProblems(tool: "bibtex" | "biber", log: string): BuildProblem[] {
  const messages = tool === "biber" ? extractBiberErrors(log)
    : log.split(/\r?\n/).filter((line) => /^I (?:couldn't open|found no)|---line \d+ of file/.test(line));
  return messages.map((message) => ({ severity: "error", kind: "bibliography", message }));
}
