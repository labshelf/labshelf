// The browser's project glossary: the core project glossary runtime over the project's .labshelf/glossary.json and the glossaries of its
// papers in the library snapshot, the own entries the editor's hover reads, the symbol table built from them, and a change signal every
// source tab of the project follows (its Glossary panel and its symbol-table marks).
import {
  buildSymbolTable, createPaperFiles, createPaperGlossaryStore, createProjectGlossaryRuntime, createProjectGlossaryStore, joinWith, listProjectPaperIds,
  loadedPackages, posixPathOps, walkProjectSources,
  type Glossary, type GlossaryTerm, type GlossaryView, type LibraryFileSystem, type PaperRecord, type ProjectGlossaryAction, type ProjectSettings,
} from "@labshelf/core";
import type { SymbolTableSource } from "@labshelf/core/sourceEditor";

export interface BrowserProjectGlossaryDeps {
  fs: LibraryFileSystem;
  /** The project's folder, which holds .labshelf/glossary.json, and its settings, which list its papers and sources' format. */
  project: { readonly folder: string; readonly settings: ProjectSettings };
  /** The library snapshot: the project's papers and their titles come from its records. */
  papers(): Promise<readonly PaperRecord[]>;
}

export interface BrowserProjectGlossary {
  /** The composed view the Glossary panel shows, with the reason it is read-only when the file cannot be written. */
  view(): Promise<{ readonly view: GlossaryView; readonly readOnlyReason?: string }>;
  /** Runs one panel action as a serial update of the project file, then tells every tab of the project. Throws when the file cannot be written. */
  act(action: ProjectGlossaryAction): Promise<void>;
  /** The project's own entries (hidden ones included; the hover and the table skip them), read once per change. */
  entries(): Promise<readonly GlossaryTerm[]>;
  /** The symbol table of the own entries over the project's LaTeX sources; null without own entries or in a Typst project. */
  symbolTable: SymbolTableSource;
  /** Calls `listener` after the project glossary changed in any tab of this page; returns the unsubscribe. */
  onChange(listener: () => void): () => void;
  /** Forgets the entries read so far and tells the listeners, after the file may have changed elsewhere (a coauthor, a sync). */
  refresh(): void;
}

/** The listeners of each project folder, shared by the page's source tabs so an adopt in one tab refreshes the others. */
const listenersByFolder = new Map<string, Set<() => void>>();

/** The project glossary of one project, over the library file system and snapshot. */
export function createBrowserProjectGlossary(deps: BrowserProjectGlossaryDeps): BrowserProjectGlossary {
  const { fs, project } = deps;
  const root = project.folder;
  const context = { fs, paths: posixPathOps };
  const readText = async (path: string): Promise<string | undefined> => ((await fs.exists(path)) ? fs.readText(path) : undefined);
  const writeText = async (path: string, text: string): Promise<void> => {
    await fs.ensureDir(posixPathOps.dirname(path));
    await fs.writeText(path, text);
  };
  const projectFile = createProjectGlossaryStore({ readText, writeText });

  // The records of the last listing: paperTitle is synchronous, and the runtime asks for titles right after the ids.
  let records = new Map<string, PaperRecord>();
  const recordOf = async (paperId: string): Promise<PaperRecord | undefined> => records.get(paperId) ?? (await deps.papers()).find((paper) => paper.id === paperId);
  const glossaryPathOf = async (paperId: string): Promise<string | undefined> => {
    const record = await recordOf(paperId);
    return record ? createPaperFiles(record.path, joinWith("/")).glossary : undefined;
  };
  const paperFile = createPaperGlossaryStore({ readText, writeText, pathOf: glossaryPathOf });

  const runtime = createProjectGlossaryRuntime({
    projectStore: { read: () => projectFile.read(root), update: (_, change) => projectFile.update(root, change) },
    paperIds: async () => {
      const papers = await deps.papers();
      records = new Map(papers.map((paper) => [paper.id, paper]));
      return listProjectPaperIds(context, project, papers);
    },
    // A paper without a glossary.json has no glossary yet, so it suggests nothing.
    paperGlossary: async (paperId): Promise<Glossary | null> => {
      const path = await glossaryPathOf(paperId);
      if (path === undefined || !(await fs.exists(path))) return null;
      return (await paperFile.read(paperId)).glossary;
    },
    paperTitle: (paperId) => records.get(paperId)?.title,
  });

  let cached: Promise<readonly GlossaryTerm[]> | undefined;
  const entries = (): Promise<readonly GlossaryTerm[]> => {
    const reading = cached ?? runtime.ownEntries();
    cached = reading;
    // A failed read is not kept, so the next hover tries again.
    reading.catch(() => { if (cached === reading) cached = undefined; });
    return reading;
  };

  const emit = (): void => {
    for (const listener of [...(listenersByFolder.get(root) ?? [])]) listener();
  };

  const symbolTable: SymbolTableSource = {
    build: async () => {
      if (project.settings.format !== "latex") return null;
      const own = await entries();
      if (own.length === 0) return null;
      const texts: string[] = [];
      for await (const source of walkProjectSources(context, root, "latex")) texts.push(source.text);
      const { text, style } = buildSymbolTable(own, texts, new Set(texts.flatMap((source) => [...loadedPackages(source)])));
      return { text, style };
    },
  };

  return {
    view: () => runtime.view(),
    act: async (action) => {
      try {
        await runtime.act(action);
      } finally {
        // Even a failed update may have changed nothing or something; the listeners read the file again either way.
        cached = undefined;
        emit();
      }
    },
    entries,
    symbolTable,
    onChange: (listener) => {
      const set = listenersByFolder.get(root) ?? new Set<() => void>();
      listenersByFolder.set(root, set);
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0 && listenersByFolder.get(root) === set) listenersByFolder.delete(root);
      };
    },
    refresh: () => { cached = undefined; emit(); },
  };
}
