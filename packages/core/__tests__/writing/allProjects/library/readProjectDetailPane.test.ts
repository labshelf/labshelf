/** Verifies the All projects detail and citation counts read through the file-system port from a project folder and the library papers. */
import { readFileSync } from "node:fs";
import * as path from "node:path";

import { posixPathOps } from "../../../../src/path/index";
import type { PaperRecord } from "../../../../src/model/index";
import { BIBLIOGRAPHY_HEADER } from "../../../../src/writing/citations/index";
import { readProjectCitations, readProjectPaneContent } from "../../../../src/writing/allProjects/index";
import type { ProjectBuildReport } from "../../../../src/writing/allProjects/index";
import type { ProjectSettings } from "../../../../src/writing/project/index";
import { fakeLogger } from "../../../support/fakeLogger";
import { MemoryLibraryFs } from "../../../support/memoryLibraryFs";
import { replayLoader } from "../../../support/replayPdfjs";

const PDF_ON_DISK = path.join(__dirname, "..", "..", "checks", "fixtures", "check.pdf");
const PDF = "/p/build/check.pdf";
const build: ProjectBuildReport = { state: "ok", at: 5, warnings: 1, errors: 0 };

const papers: PaperRecord[] = [{
  id: "vaswani2017", title: "Attention", path: "/lib/vaswani2017", citeKey: "vaswani2017", status: "done",
  authors: ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar"], year: 2017,
}];

const MAIN = [
  "\\documentclass{article}", "\\begin{document}", "\\input{sections/intro}", "Local \\cite{local2020}.",
  "\\bibliography{labshelf,refs}", "After the references \\cite{late}.", "\\end{document}",
].join("\n");

async function write(fs: MemoryLibraryFs, folder: string, file: string, text: string): Promise<void> {
  await fs.writeText(`${folder}/${file}`, text);
}

const FOLDER = "/p";

function newFs(): MemoryLibraryFs {
  const fs = new MemoryLibraryFs();
  void fs.ensureDir(FOLDER);
  return fs;
}

const reads = (fs: MemoryLibraryFs, logger = fakeLogger()) => ({ fs, paths: posixPathOps, logger });

async function latexProject(extra: Partial<ProjectSettings> = {}): Promise<{ fs: MemoryLibraryFs; folder: string; settings: ProjectSettings }> {
  const fs = newFs();
  const folder = FOLDER;
  await write(fs, folder, "main.tex", MAIN);
  await write(fs, folder, "sections/intro.tex", "One two three \\cite{vaswani2017, ghost}. % \\cite{commented}\n");
  await write(fs, folder, "refs.bib", "@article{local2020,\n  title = {Local},\n}\n@book{late,\n  title = {Late},\n}\n");
  await write(fs, folder, "labshelf.bib", `${BIBLIOGRAPHY_HEADER}\n\n@article{vaswani2017,\n  title = {Attention},\n}\n`);
  await write(fs, folder, ".labshelf/versions/v1/version.json", JSON.stringify({ name: "Submitted", created: "2026-03-01T10:00:00Z" }));
  await write(fs, folder, ".labshelf/versions/v2/version.json", JSON.stringify({ name: "Revised", created: "2026-05-01T10:00:00Z" }));
  await write(fs, folder, "main.log", "This is pdfTeX\n");
  await fs.writeFile(PDF, readFileSync(PDF_ON_DISK));
  const settings: ProjectSettings = { id: "paper", format: "latex", main: "main.tex", engine: "xelatex", bibliography: "labshelf.bib", ...extra };
  return { fs, folder, settings };
}

const loader = () => replayLoader(PDF_ON_DISK).loader;

describe("readProjectPaneContent", () => {
  it("reads the engine, pages, limits, citations, bibliography, versions and sources of a LaTeX project", async () => {
    const { fs, folder, settings } = await latexProject({ check: { pages: 8, words: 12, countUpTo: "references", anonymous: true } });
    const logger = fakeLogger();
    fs.mtimes.set(`${folder}/labshelf.bib`, 1_700_000_000_400);
    const detail = await readProjectPaneContent(
      reads(fs, logger), { id: "paper", folder, settings, papers, build, pdf: PDF, log: `${folder}/main.log`, pdfjs: loader() },
    );
    expect(detail).toEqual({
      id: "paper",
      location: folder,
      engine: "xelatex",
      pages: 10,
      limits: { countUpTo: "references", pages: { counted: 10, limit: 8 }, words: { counted: expect.any(Number), limit: 12 } },
      build,
      log: "main.log",
      bibliography: { file: "labshelf.bib", entries: 1, generated: true, written: 1_700_000_000_400 },
      outline: [],
      bibEntries: [
        { key: "ghost", status: "missing", source: "none", uses: 1, firstUse: { file: "sections/intro.tex", line: 0 } },
        {
          key: "late", status: "cited", source: "bib", bibFile: "refs.bib", bibLine: 3, bibtex: "@book{late,\n  title = {Late},\n}", title: "Late",
          uses: 1, firstUse: { file: "main.tex", line: 5 },
        },
        {
          key: "local2020", status: "cited", source: "bib", bibFile: "refs.bib", bibLine: 0, bibtex: "@article{local2020,\n  title = {Local},\n}", title: "Local",
          uses: 1, firstUse: { file: "main.tex", line: 3 },
        },
        {
          key: "vaswani2017", status: "cited", source: "library", bibFile: "labshelf.bib", bibLine: 2, bibtex: "@article{vaswani2017,\n  title = {Attention},\n}",
          title: "Attention", authors: "Vaswani et al.", year: "2017", uses: 1, firstUse: { file: "sections/intro.tex", line: 0 },
        },
      ],
      versions: [{ name: "Revised", created: "2026-05-01T10:00:00Z" }, { name: "Submitted", created: "2026-03-01T10:00:00Z" }],
      sources: ["main.tex", "sections/intro.tex"],
    });
    expect(logger.logs.filter((entry) => entry.level === "WARN")).toEqual([]);
  });

  it("counts words up to the references only when the limit counts up to them", async () => {
    const { fs, folder, settings } = await latexProject({ check: { words: 100, countUpTo: "references", anonymous: true } });
    const toReferences = await readProjectPaneContent(reads(fs), { id: "paper", folder, settings, papers, build, pdfjs: loader() });
    const toEnd = await readProjectPaneContent(
      reads(fs), { id: "paper", folder, settings: { ...settings, check: { words: 100, countUpTo: "end", anonymous: true } }, papers, build, pdfjs: loader() },
    );
    expect(toEnd.limits.words!.counted).toBeGreaterThan(toReferences.limits.words!.counted);
    expect(toEnd.limits.countUpTo).toBe("end");
  });

  it("leaves out the parts that do not exist: no PDF, no log, no bibliography, no versions, no limits", async () => {
    const fs = newFs();
    await write(fs, FOLDER, "main.tex", "\\begin{document}Hello\\end{document}");
    const detail = await readProjectPaneContent(
      reads(fs), { id: "p", folder: FOLDER, settings: { id: "p", format: "latex", main: "main.tex" }, papers, build, pdfjs: loader() },
    );
    expect(detail).toEqual({
      id: "p", location: FOLDER, limits: { countUpTo: "references", words: { counted: 1 } }, build, outline: [], bibEntries: [], versions: [], sources: ["main.tex"],
    });
  });

  it("logs a missing PDF with the folder and still returns the rest", async () => {
    const { fs, folder, settings } = await latexProject();
    const logger = fakeLogger();
    const detail = await readProjectPaneContent(reads(fs, logger), { id: "paper", folder, settings, papers, build, pdf: `${folder}/missing.pdf`, pdfjs: loader() });
    expect(detail.pages).toBeUndefined();
    expect(detail.limits.pages).toBeUndefined();
    expect(detail.bibEntries).toHaveLength(4);
    expect(logger.logs).toEqual([{ level: "WARN", module: "writing/allProjects", message: expect.stringContaining("PDF") }]);
  });

  it("marks a bibliography the user wrote as not generated", async () => {
    const { fs, folder, settings } = await latexProject({ bibliography: "refs.bib" });
    const detail = await readProjectPaneContent(reads(fs), { id: "paper", folder, settings, papers, build, pdfjs: loader() });
    expect(detail.bibliography).toEqual({ file: "refs.bib", entries: 2, generated: false, written: 0 });
  });

  it("reads a Typst project from its main file alone and names the compiler version", async () => {
    const fs = newFs();
    await write(fs, FOLDER, "main.typ", "= Title\nSee @vaswani2017 and @nobody.\n");
    await write(fs, FOLDER, "other.typ", "@ignored");
    const settings: ProjectSettings = { id: "t", format: "typst", main: "main.typ", typst: "0.13.1" };
    const detail = await readProjectPaneContent(reads(fs), { id: "t", folder: FOLDER, settings, papers, build, pdfjs: loader() });
    expect(detail.engine).toBe("Typst 0.13.1");
    expect(detail.sources).toEqual(["main.typ"]);
    expect(detail.bibEntries.map((entry) => [entry.key, entry.status, entry.source])).toEqual([["nobody", "missing", "none"], ["vaswani2017", "cited", "library"]]);
    expect(detail.bibEntries[1]!.bibtex).toContain("@article{vaswani2017,");
    expect(detail.outline).toEqual([{ title: "Title", level: 1, file: "main.typ", line: 0, words: 4, children: [] }]);
  });

  it("nests the outline across includes, with each heading's file, line and words", async () => {
    const fs = newFs();
    await write(fs, FOLDER, "main.tex", "\\begin{document}\n\\section{Intro}\na b c\n\\input{sec}\n\\end{document}");
    await write(fs, FOLDER, "sec.tex", "\\subsection{Sub}\nd e\n\\section{Two}\nf");
    const settings: ProjectSettings = { id: "p", format: "latex", main: "main.tex" };
    const detail = await readProjectPaneContent(reads(fs), { id: "p", folder: FOLDER, settings, papers, build, pdfjs: loader() });
    expect(detail.outline).toEqual([
      { title: "Intro", level: 1, file: "main.tex", line: 1, words: 5, children: [{ title: "Sub", level: 2, file: "sec.tex", line: 0, words: 2, children: [] }] },
      { title: "Two", level: 1, file: "sec.tex", line: 2, words: 1, children: [] },
    ]);
  });

  it("lists the .bib entries the sources never cite as unused", async () => {
    const fs = newFs();
    await write(fs, FOLDER, "main.tex", "\\begin{document}\\cite{used}\\end{document}");
    await write(fs, FOLDER, "refs.bib", "@misc{used,\n  title = {Used},\n}\n@misc{spare,\n  title = {Spare},\n  author = {Ada Lovelace},\n}\n");
    const settings: ProjectSettings = { id: "p", format: "latex", main: "main.tex" };
    const detail = await readProjectPaneContent(reads(fs), { id: "p", folder: FOLDER, settings, papers, build, pdfjs: loader() });
    expect(detail.bibEntries.map((entry) => [entry.key, entry.status, entry.uses])).toEqual([["spare", "unused", 0], ["used", "cited", 1]]);
    expect(detail.bibEntries[0]).toMatchObject({ bibFile: "refs.bib", bibLine: 3, authors: "Lovelace" });
    expect(detail.bibEntries[0]!.firstUse).toBeUndefined();
  });
});

describe("readProjectCitations", () => {
  it("counts the distinct cited keys and those found nowhere", async () => {
    const { fs, folder, settings } = await latexProject();
    expect(await readProjectCitations(reads(fs), folder, settings, papers)).toEqual({ cites: 4, unresolved: 1 });
  });

  it("is zero for a project without a main file", async () => {
    expect(await readProjectCitations(reads(newFs()), FOLDER, { id: "p", format: "latex" }, papers)).toEqual({ cites: 0, unresolved: 0 });
  });
});
