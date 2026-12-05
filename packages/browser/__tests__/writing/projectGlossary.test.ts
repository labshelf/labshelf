import type { LibraryFileSystem, PaperRecord, ProjectSettings } from "@labshelf/core";
import { createBrowserProjectGlossary } from "../../src/writing/projectGlossary";

/** A flat in-memory library: files by full path, folders derived from them. */
function memoryFs(initial: Record<string, string>): { fs: LibraryFileSystem; files: Map<string, string> } {
  const files = new Map(Object.entries(initial));
  const isDir = (path: string): boolean => [...files.keys()].some((file) => file.startsWith(`${path}/`));
  const fs = {
    exists: async (path: string) => files.has(path) || isDir(path),
    readText: async (path: string) => {
      const text = files.get(path);
      if (text === undefined) throw new Error(`missing ${path}`);
      return text;
    },
    writeText: async (path: string, text: string) => { files.set(path, text); },
    ensureDir: async () => undefined,
    stat: async (path: string) => (files.has(path) ? { isFile: true, isDirectory: false, mtimeMs: 0 } : isDir(path) ? { isFile: false, isDirectory: true, mtimeMs: 0 } : undefined),
    listDir: async (dir: string) => [...new Set([...files.keys()].filter((file) => file.startsWith(`${dir}/`)).map((file) => file.slice(dir.length + 1).split("/")[0]!))],
  };
  return { fs: fs as unknown as LibraryFileSystem, files };
}

const glossaryFile = (terms: Array<{ id: string; term: string; definition: string; symbol?: string }>): string =>
  JSON.stringify({ version: 1, terms: terms.map((entry) => ({ ...entry, origin: "auto" })) });

const paper = (id: string, citeKey: string, title: string): PaperRecord => ({ id, citeKey, title, path: `/library/papers/${id}` }) as unknown as PaperRecord;

const FOLDER = "/projects/p";
const settings = { id: "p", format: "latex" } as ProjectSettings;

function setup(main: string, extra: Record<string, string> = {}) {
  const { fs, files } = memoryFs({
    [`${FOLDER}/main.tex`]: main,
    "/library/papers/a/glossary.json": glossaryFile([{ id: "t1", term: "learning rate", definition: "Step size of the update.", symbol: "\\eta" }]),
    "/library/papers/b/glossary.json": glossaryFile([{ id: "u1", term: "loss", definition: "What training minimizes.", symbol: "L" }]),
    ...extra,
  });
  const papers = [paper("a", "alpha2020", "Paper A"), paper("b", "beta2021", "Paper B")];
  const glossary = createBrowserProjectGlossary({ fs, project: { folder: FOLDER, settings }, papers: async () => papers });
  return { glossary, files };
}

describe("createBrowserProjectGlossary", () => {
  it("suggests the entries of the glossaries of the papers the project cites, labelled by their titles", async () => {
    const { glossary } = setup("\\cite{alpha2020} and \\cite{beta2021}");
    const { view, readOnlyReason } = await glossary.view();
    expect(readOnlyReason).toBeUndefined();
    expect(view.own).toEqual([]);
    const sources = view.suggestions.flatMap((group) => group.sources.map((source) => [source.sourceId, source.label]));
    expect(sources).toEqual(expect.arrayContaining([["a", "Paper A"], ["b", "Paper B"]]));
  });

  it("writes an adopt to .labshelf/glossary.json and tells the listeners", async () => {
    const { glossary, files } = setup("\\cite{alpha2020} uses $\\eta$.");
    const heard = jest.fn();
    const stop = glossary.onChange(heard);
    await glossary.act({ kind: "adopt", sourceId: "a", termId: "t1" });
    stop();
    expect(heard).toHaveBeenCalledTimes(1);
    const written = JSON.parse(files.get(`${FOLDER}/.labshelf/glossary.json`) ?? "{}") as { terms: Array<{ term: string }> };
    expect(written.terms.map((entry) => entry.term)).toEqual(["learning rate"]);
    expect((await glossary.entries()).map((entry) => entry.term)).toEqual(["learning rate"]);
    const table = await glossary.symbolTable.build();
    expect(table?.style).toBe("tabular");
    expect(table?.text).toContain("\\eta");
  });

  it("builds no symbol table without own entries", async () => {
    const { glossary } = setup("\\cite{alpha2020} uses $\\eta$.");
    expect(await glossary.symbolTable.build()).toBeNull();
  });
});
