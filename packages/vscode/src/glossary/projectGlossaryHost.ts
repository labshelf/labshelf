// The VS Code project glossary host: one writing project's .labshelf/glossary.json over the project fs, composed with the glossaries of the
// project's papers (read through the paper glossary host), the symbol table its LaTeX sources would take now, and the watch that tells open editors.
import * as vscode from "vscode";

import {
  PROJECT_GLOSSARY_PATH, buildSymbolTable, createProjectGlossaryRuntime, createProjectGlossaryStore, listProjectPaperIds, loadedPackages, walkProjectSources,
  type Glossary, type GlossaryStore, type GlossaryTerm, type GlossaryView, type ILogger, type LibraryFileSystem, type OpenSources, type PaperRecord, type PathOps, type ProjectGlossaryAction, type ProjectSettings,
} from "@labshelf/core";

/** A writing project as the host needs it: its folder, its settings (format, listed papers, linked folders). */
interface GlossaryProject { readonly folder: string; readonly settings: ProjectSettings }

/** The open library as the host needs it; the paper glossary is read through the reader's glossary port. */
interface ProjectGlossaryLibrary {
  listPapers(): Promise<readonly PaperRecord[]>;
  paperGlossary(paperId: string): Promise<Glossary | null>;
  /** Where each paper's folder is; a change of a glossary.json under it is a paper glossary change. */
  root: string | undefined;
}

interface ProjectGlossaryHostDeps {
  fs: LibraryFileSystem;
  paths: PathOps;
  /** The open library, or undefined while none is: the project then has no paper sources. */
  library(): ProjectGlossaryLibrary | undefined;
  /** The open editors' unsaved text, read before the disk when the symbol table scans the sources. */
  open: OpenSources;
  logger(): ILogger | undefined;
}

/** One project's glossary service, as the LabShelf editor's bridges and the native hover use it. */
export interface ProjectGlossary {
  view(): Promise<{ readonly view: GlossaryView; readonly readOnlyReason?: string }>;
  act(action: ProjectGlossaryAction): Promise<void>;
  ownEntries(): Promise<readonly GlossaryTerm[]>;
  /** The symbol table the project's LaTeX sources take now; null when the project has no own entry. */
  symbolTable(): Promise<{ text: string; style: "tabular" | "nomencl" | "glossaries" } | null>;
  /** Calls the listener after the project's glossary.json or one of the library's paper glossaries changes, until disposed. */
  watch(listener: () => void): vscode.Disposable;
}

export interface ProjectGlossaryHost {
  forProject(project: GlossaryProject): ProjectGlossary;
}

const WATCH_DELAY_MS = 300;

/** Builds the host over the project fs; every call reads the files afresh, so a coauthor's change shows on the next read. */
export function createProjectGlossaryHost(deps: ProjectGlossaryHostDeps): ProjectGlossaryHost {
  const { fs, paths } = deps;
  const store = createProjectGlossaryStore({
    readText: async (path) => ((await fs.exists(path)) ? fs.readText(path) : undefined),
    writeText: async (path, text) => {
      await fs.mkdir(paths.dirname(path));
      await fs.writeText(path, text);
    },
  });

  const forProject = (project: GlossaryProject): ProjectGlossary => {
    const projectStore: GlossaryStore<void> = { read: () => store.read(project.folder), update: (_, change) => store.update(project.folder, change) };
    let titles = new Map<string, string>();
    const runtime = createProjectGlossaryRuntime({
      projectStore,
      paperIds: async () => {
        const library = deps.library();
        if (!library) { return { cited: [], others: [] }; }
        const papers = await library.listPapers();
        titles = new Map(papers.map((paper) => [paper.id, paper.title]));
        return await listProjectPaperIds({ fs, paths }, { folder: project.folder, settings: project.settings }, papers, deps.open);
      },
      paperGlossary: async (paperId) => {
        try {
          return (await deps.library()?.paperGlossary(paperId)) ?? null;
        } catch (error) {
          await deps.logger()?.error("glossary/project", error, { paperId });
          return null;
        }
      },
      paperTitle: (paperId) => titles.get(paperId),
    });

    const symbolTable = async (): Promise<{ text: string; style: "tabular" | "nomencl" | "glossaries" } | null> => {
      const entries = await runtime.ownEntries();
      if (entries.length === 0 || project.settings.format !== "latex") { return null; }
      const texts: string[] = [];
      for await (const source of walkProjectSources({ fs, paths }, project.folder, "latex", deps.open)) { texts.push(source.text); }
      const { text, style } = buildSymbolTable(entries, texts, new Set(texts.flatMap((source) => [...loadedPackages(source)])));
      return { text, style };
    };

    const watch = (listener: () => void): vscode.Disposable => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const notify = (): void => {
        if (timer !== undefined) { clearTimeout(timer); }
        timer = setTimeout(() => { timer = undefined; listener(); }, WATCH_DELAY_MS);
      };
      const watchers = [vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(project.folder), PROJECT_GLOSSARY_PATH))];
      const root = deps.library()?.root;
      if (root !== undefined) { watchers.push(vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), "**/glossary.json"))); }
      const own = paths.join(project.folder, ...PROJECT_GLOSSARY_PATH.split("/"));
      return vscode.Disposable.from(
        ...watchers.flatMap((watcher) => [watcher, watcher.onDidChange(notify), watcher.onDidCreate(notify), watcher.onDidDelete(notify)]),
        vscode.workspace.onDidSaveTextDocument((document) => { if (document.uri.fsPath === own) { notify(); } }),
        { dispose: () => { if (timer !== undefined) { clearTimeout(timer); } } },
      );
    };

    return { view: runtime.view, act: runtime.act, ownEntries: runtime.ownEntries, symbolTable, watch };
  };

  return { forProject };
}

// The host of the open library, provided at activation; the LabShelf editor and the .tex hover read it when they need it.
let current: ProjectGlossaryHost | undefined;

/** Provides the project glossary host; the result withdraws it. */
export function provideProjectGlossaries(host: ProjectGlossaryHost): vscode.Disposable {
  current = host;
  return new vscode.Disposable(() => { if (current === host) { current = undefined; } });
}

/** @returns the provided host, or undefined before activation provides one. */
export function currentProjectGlossaries(): ProjectGlossaryHost | undefined {
  return current;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The own entry under `column` of a LaTeX line, for the native .tex hover: a symbol macro as written (\eta, not \etaX), else a whole-word term.
 * The line's comment and hidden entries give nothing.
 */
export function findTexGlossaryEntry(line: string, column: number, entries: readonly GlossaryTerm[]): { start: number; end: number; entry: GlossaryTerm } | undefined {
  const comment = line.search(/(?<!\\)%/);
  const code = comment < 0 ? line : line.slice(0, comment);
  if (column > code.length) { return undefined; }
  const visible = entries.filter((entry) => !entry.hidden);
  const patterns = [
    ...visible.flatMap((entry) => {
      const symbol = entry.symbol?.trim();
      return symbol?.startsWith("\\") ? [{ entry, pattern: new RegExp(`(?<!\\\\)${escapeRegExp(symbol)}${/[A-Za-z]$/.test(symbol) ? "(?![A-Za-z])" : ""}`, "g") }] : [];
    }),
    ...visible.filter((entry) => entry.term.trim() !== "").map((entry) => ({ entry, pattern: new RegExp(`(?<![\\p{L}\\p{N}\\\\])${escapeRegExp(entry.term.trim())}(?![\\p{L}\\p{N}])`, "giu") })),
  ];
  for (const { entry, pattern } of patterns) {
    for (const match of code.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (column >= start && column <= end) { return { start, end, entry }; }
    }
  }
  return undefined;
}
