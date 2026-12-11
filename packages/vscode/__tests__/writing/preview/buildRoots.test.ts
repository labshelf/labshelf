// Tests the build roots module: the roots message (limits and chrome fields), the preprint problems of the user's .bib files.
import * as path from "node:path";
import * as vscode from "vscode";

import { BIBLIOGRAPHY_HEADER, keepDeckPageMap } from "@labshelf/core";
import { createPreviewBuildRootsMessage, createProjectPreprints } from "../../../src/writing/preview/buildRoots";
import { fakeDocument } from "../../support/textDocument";
import { fakeLogger, fakeProjectData, readyEntry } from "../../support/writingFixtures";

import type { ReadyProject } from "../../../src/writing/projects/index";

describe("roots message", () => {
  const ROOT = "main.tex";
  const PDF_PROBLEM = { kind: "undefinedCitation", severity: "error", message: "Unknown cite", subject: "doe" };

  function input(check?: Record<string, unknown>) {
    const base = readyEntry("/lib/paper") as ReadyProject;
    const project = { ...base, settings: { ...base.settings, ...(check ? { check } : {}) } } as ReadyProject;
    return {
      project, built: [ROOT], focused: ROOT, shown: ROOT,
      problemsOf: () => [], failed: () => false, paths: path, data: fakeProjectData(),
      pdfProblemsOf: async () => ({ pdfProblems: [PDF_PROBLEM] as never, cites: 4 }),
      wordsOf: async () => 1200,
    };
  }

  describe("previewRootsMessage limits", () => {
    it("carries check.pages as pageLimit", async () => {
      expect((await createPreviewBuildRootsMessage(input({ pages: 9, anonymous: true }))).pageLimit).toBe(9);
    });

    it("carries check.words as wordLimit", async () => {
      expect((await createPreviewBuildRootsMessage(input({ words: 6000, anonymous: true }))).wordLimit).toBe(6000);
    });

    it("carries check.countUpTo as countUpTo", async () => {
      expect((await createPreviewBuildRootsMessage(input({ countUpTo: "conclusion", anonymous: true }))).countUpTo).toBe("conclusion");
    });

    it("omits the limits when the project sets none", async () => {
      for (const message of [await createPreviewBuildRootsMessage(input({ anonymous: true })), await createPreviewBuildRootsMessage(input())]) {
        for (const field of ["pageLimit", "wordLimit", "countUpTo", "checks", "options"]) { expect(field in message).toBe(false); }
      }
    });
  });

  describe("previewRootsMessage chrome fields", () => {
    it("carries the build options", async () => {
      const options = { autoCompile: "typing" as const, engine: null };
      expect((await createPreviewBuildRootsMessage({ ...input(), options })).options).toEqual(options);
    });

    it("carries the findings of the last check", async () => {
      expect((await createPreviewBuildRootsMessage({ ...input(), checks: 0 })).checks).toBe(0);
    });

    it("fills pdfProblems, cites and words per built root", async () => {
      const [root] = (await createPreviewBuildRootsMessage(input())).roots;
      expect(root).toMatchObject({ pdfProblems: [PDF_PROBLEM], cites: 4, words: 1200 });
    });

    it("leaves pdfProblems and cites absent and logs when placing the problems fails", async () => {
      const logger = fakeLogger();
      const failing = async () => { throw new Error("no synctex"); };
      const [root] = (await createPreviewBuildRootsMessage({ ...input(), logger, pdfProblemsOf: failing })).roots;
      expect(root).toMatchObject({ words: 1200 });
      expect(root).not.toHaveProperty("pdfProblems");
      expect(root).not.toHaveProperty("cites");
      expect(logger.error).toHaveBeenCalledWith("writing/preview", expect.any(Error), expect.objectContaining({ root: ROOT }));
    });

    it("gives a talk root each page's frame number and part total from the build's page map", async () => {
      const talk = "talks/t/main.tex";
      const text = ["\\documentclass{beamer}", "\\begin{document}", "\\begin{frame}{A}", "\\pause", "\\end{frame}",
        "\\begin{frame}[noframenumbering]{B}", "\\end{frame}", "\\begin{frame}{C}", "\\end{frame}", "\\end{document}", ""].join("\n");
      const openDocuments = vscode.workspace.textDocuments as unknown as unknown[];
      openDocuments.splice(0, openDocuments.length, fakeDocument("/lib/paper/talks/t/main.tex", text));
      const unit = (line: number) => ({ kind: "frame" as const, line, file: "./main.tex" });
      keepDeckPageMap("/lib/paper", talk, { pages: [unit(3), unit(3), unit(6), unit(8)], blocks: [] });
      try {
        const [root] = (await createPreviewBuildRootsMessage({ ...input(), built: [talk], focused: talk, shown: talk })).roots;
        expect(root!.deck).toMatchObject({ kind: "talk", slideOfPage: [0, 0, 1, 2], numberOfPage: [1, 1, 0, 2], totalOfPage: [2, 2, 2, 2] });
      } finally {
        openDocuments.splice(0, openDocuments.length);
      }
    });

    it("leaves words absent when counting fails", async () => {
      const failing = async () => { throw new Error("unreadable"); };
      const [root] = (await createPreviewBuildRootsMessage({ ...input(), wordsOf: failing })).roots;
      expect(root).not.toHaveProperty("words");
      expect(root).toMatchObject({ cites: 4 });
    });
  });
});

describe("project preprints", () => {
  const workspace = vscode.workspace as unknown as Record<string, jest.Mock>;
  const PREPRINT = "@article{vaswani2017,\n  title = {Attention},\n  doi = {10.1/x},\n  eprint = {1706.03762},\n  archivePrefix = {arXiv}\n}\n";
  const project = readyEntry("/proj") as ReadyProject;
  const lookup = jest.fn(async () => ({ doi: "10.5555/attn", record: { title: "Attention", journal: "NeurIPS", authors: ["Vaswani, A."], year: 2017 } }));

  function listBibs(documents: Record<string, string>): void {
    const byPath = new Map(Object.entries(documents).map(([file, text]) => [file, fakeDocument(file, text)]));
    workspace.findFiles = jest.fn(async () => [...byPath.keys()].map((file) => vscode.Uri.file(file)));
    workspace.openTextDocument = jest.fn(async (uri: vscode.Uri) => byPath.get(uri.fsPath));
  }

  describe("createProjectPreprints", () => {
    it("reports the preprint of a user .bib with its file and line, and skips the generated file", async () => {
      listBibs({ "/proj/labshelf.bib": `${BIBLIOGRAPHY_HEADER}\n\n${PREPRINT}`, "/proj/refs.bib": `% refs\n\n${PREPRINT}` });
      const found = await createProjectPreprints({ logger: () => undefined, lookup: lookup as never })(project);
      expect(found).toEqual([expect.objectContaining({ key: "vaswani2017", file: "/proj/refs.bib", line: 3, message: expect.any(String) })]);
    });

    it("logs and answers nothing when the .bib files cannot be read", async () => {
      workspace.findFiles = jest.fn(async () => { throw new Error("denied"); });
      const logger = fakeLogger();
      expect(await createProjectPreprints({ logger: () => logger, lookup: lookup as never })(project)).toEqual([]);
      expect(logger.error).toHaveBeenCalledWith("writing/preview", expect.any(Error), expect.objectContaining({ projectFolder: "/proj" }));
    });
  });
});
