// Tests the project export (PDF, zip, arXiv bundle, converted document) and that Install Project Papers imports only the listed papers the library lacks, under the listed keys.
import * as path from "node:path";
import { unzipSync, strFromU8 } from "fflate";
import * as vscode from "vscode";

import type { ImportOutcome, PaperRecord } from "@labshelf/core";
import { addTextLayersOfAdded } from "../../../src/command/index";
import { registerInstallCommand, type InstallServices } from "../../../src/writing/projects/index";
import { exportProject } from "../../../src/writing/projects/exportInstall";
import { commandHandler, fakeHost, fakeLogger, fakeProjects, readyEntry } from "../../support/writingFixtures";

// TRAP: loading the real command module loads exportInstall, which imports this mock while its factory is still running, so a spread copy would miss runSafely; delegate on call instead.
jest.mock("../../../src/command/index", () => {
  const actual = (): typeof import("../../../src/command/index") => jest.requireActual("../../../src/command/index");
  return {
    runSafely: (...args: Parameters<ReturnType<typeof actual>["runSafely"]>) => actual().runSafely(...args),
    addTextLayersOfAdded: jest.fn(),
  };
});

describe("export project", () => {
  const pandoc = jest.fn(async (_request: unknown) => {});
  type Project = Parameters<typeof exportProject>[1];
  const dir = path.join(path.sep, "ws", "paper");
  const MAIN = "\\documentclass{article}\\begin{document}\\cite{a}\\bibliography{refs,labshelf}\\end{document}";
  const REFS = "@article{a, title={A}}\n@article{b, title={B}}\n";
  const GENERATED = "@article{g, title={G}}\n";
  const workspace = vscode.workspace as unknown as { findFiles: jest.Mock; fs: Record<string, jest.Mock> };
  const window = vscode.window as unknown as Record<string, jest.Mock>;
  const env = vscode.env as unknown as { openExternal: jest.Mock };

  const logger = fakeLogger();
  const projects = fakeProjects();
  const deps = { logger, projects, convertDocument: pandoc };
  let files: Record<string, string>;

  const project = (bibliography?: string) => readyEntry(dir, {
    main: "main.tex", settings: { id: "paper", format: "latex", ...(bibliography ? { bibliography } : {}) },
  }) as Project;

  function fileSystem(contents: Record<string, string>): void {
    files = contents;
    workspace.findFiles.mockImplementation(async () => Object.keys(files).map((name) => vscode.Uri.file(path.join(dir, name))));
    workspace.fs["readFile"]!.mockImplementation(async (uri: vscode.Uri) => {
      const text = files[path.relative(dir, uri.fsPath).split(path.sep).join("/")];
      if (text === undefined) { throw new Error(`missing ${uri.fsPath}`); }
      return new TextEncoder().encode(text);
    });
  }

  /** The entries of the zip the last write saved, as text. */
  function savedZip(): Record<string, string> {
    const bytes = workspace.fs["writeFile"]!.mock.calls[0]![1] as Uint8Array;
    return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]));
  }

  beforeEach(() => {
    workspace.findFiles = jest.fn();
    workspace.fs["writeFile"]!.mockClear();
    window["showSaveDialog"]!.mockReset().mockResolvedValue(vscode.Uri.file("/out/saved.zip"));
    window["showInformationMessage"]!.mockClear();
    window["showErrorMessage"]!.mockClear();
    env.openExternal.mockClear();
    workspace.fs["copy"] = jest.fn(async () => {});
    pandoc.mockReset().mockResolvedValue(undefined);
    logger.error.mockClear();
    fileSystem({
      "main.tex": MAIN, "refs.bib": REFS, "labshelf.bib": GENERATED, "gen.bib": GENERATED,
      "main.pdf": "pdf", "main.aux": "aux", "fig/a.png": "png", ".labshelf/state.json": "{}",
    });
  });

  describe("exportProject", () => {
    it("saves the project's files, without build output and the generated bibliography, as <id>.zip", async () => {
      await exportProject(deps, project("gen.bib"), "main.tex", "projectZip");
      expect(window["showSaveDialog"]!.mock.calls[0]![0].defaultUri.fsPath).toMatch(/paper\.zip$/);
      expect(workspace.fs["writeFile"]!.mock.calls[0]![0].fsPath).toBe(path.resolve("/out/saved.zip"));
      const zip = savedZip();
      expect(Object.keys(zip).sort()).toEqual(["fig/a.png", "main.tex", "refs.bib"]);
      expect(zip["refs.bib"]).toBe(REFS);
    });

    it("saves an arXiv zip with only the cited entries of each .bib and no generated bibliography", async () => {
      await exportProject(deps, project("gen.bib"), "main.tex", "arxivZip");
      expect(window["showSaveDialog"]!.mock.calls[0]![0].defaultUri.fsPath).toMatch(/paper-arxiv\.zip$/);
      const zip = savedZip();
      expect(Object.keys(zip).sort()).toEqual(["fig/a.png", "main.tex", "refs.bib"]);
      expect(zip["refs.bib"]).toContain("@article{a");
      expect(zip["refs.bib"]).not.toContain("@article{b");
    });

    it("leaves labshelf.bib out of the arXiv zip when the project uses the default bibliography", async () => {
      await exportProject(deps, project(), "main.tex", "arxivZip");
      expect(Object.keys(savedZip())).not.toContain("labshelf.bib");
    });

    it("writes nothing when the save dialog is cancelled", async () => {
      window["showSaveDialog"]!.mockResolvedValue(undefined);
      await exportProject(deps, project(), "main.tex", "projectZip");
      expect(workspace.fs["writeFile"]).not.toHaveBeenCalled();
      expect(window["showErrorMessage"]).not.toHaveBeenCalled();
    });

    it("opens the built PDF in the system viewer", async () => {
      await exportProject(deps, project(), "main.tex", "systemViewer");
      expect(env.openExternal.mock.calls[0]![0].fsPath).toBe(path.join(dir, "main.pdf"));
    });

    it("tells the user when the root has no built PDF", async () => {
      workspace.fs["stat"]!.mockRejectedValueOnce(new Error("FileNotFound"));
      await exportProject(deps, project(), "main.tex", "systemViewer");
      expect(env.openExternal).not.toHaveBeenCalled();
      expect(window["showInformationMessage"]).toHaveBeenCalledTimes(1);
    });

    it("logs the project, root and target and shows an error when the write fails", async () => {
      const failure = new Error("disk full");
      workspace.fs["writeFile"]!.mockRejectedValueOnce(failure);
      await exportProject(deps, project(), "main.tex", "projectZip");
      expect(logger.error).toHaveBeenCalledWith(expect.any(String), failure, { project: "paper", root: "main.tex", target: "projectZip" });
      expect(window["showErrorMessage"]).toHaveBeenCalledTimes(1);
    });

    it("saves the built PDF where the user picks, offering <id>.pdf", async () => {
      window["showSaveDialog"]!.mockResolvedValue(vscode.Uri.file("/out/paper.pdf"));
      await exportProject(deps, project(), "main.tex", "pdf");
      expect(window["showSaveDialog"]!.mock.calls[0]![0].defaultUri.fsPath).toMatch(/paper\.pdf$/);
      expect(workspace.fs["copy"]!.mock.calls[0]![0].fsPath).toBe(path.join(dir, "main.pdf"));
      expect(workspace.fs["copy"]!.mock.calls[0]![1].fsPath).toBe(path.resolve("/out/paper.pdf"));
    });

    it("asks for a build before saving a PDF that does not exist", async () => {
      workspace.fs["stat"]!.mockRejectedValueOnce(new Error("FileNotFound"));
      await exportProject(deps, project(), "main.tex", "pdf");
      expect(window["showSaveDialog"]).not.toHaveBeenCalled();
      expect(window["showInformationMessage"]).toHaveBeenCalledTimes(1);
    });

    it("converts the root with pandoc to the picked Word file", async () => {
      window["showSaveDialog"]!.mockResolvedValue(vscode.Uri.file("/out/paper.docx"));
      await exportProject(deps, project(), "main.tex", "docx");
      expect(window["showSaveDialog"]!.mock.calls[0]![0].defaultUri.fsPath).toMatch(/paper\.docx$/);
      expect(pandoc).toHaveBeenCalledWith({ format: "latex", folder: dir, main: "main.tex", target: "docx", output: path.resolve("/out/paper.docx") });
    });

    it("shows pandoc's failure, such as pandoc missing, as an export error", async () => {
      pandoc.mockRejectedValueOnce(new Error("Exporting to Word, Markdown or HTML needs pandoc."));
      await exportProject(deps, project(), "main.tex", "markdown");
      expect(window["showErrorMessage"]!.mock.calls[0]![0]).toContain("needs pandoc");
    });

    describe("pandoc setup", () => {
      const setup = (found: string | undefined) => ({
        resolve: jest.fn(async () => found),
        offer: jest.fn(() => ({ version: "3.14", bytes: 43_712_865 })),
        install: jest.fn(async () => "/tools/pandoc/3.14/bin/pandoc"),
      });

      it("converts with the pandoc it finds, without asking", async () => {
        const pandocSetup = setup("/usr/bin/pandoc");
        window["showSaveDialog"]!.mockResolvedValue(vscode.Uri.file("/out/paper.docx"));
        await exportProject({ ...deps, pandoc: pandocSetup }, project(), "main.tex", "docx");
        expect(window["showInformationMessage"]).not.toHaveBeenCalled();
        expect(pandoc.mock.calls[0]![0]).toMatchObject({ executable: "/usr/bin/pandoc" });
      });

      it("offers the install with its size when pandoc is missing, then converts with the installed one", async () => {
        const pandocSetup = setup(undefined);
        window["showInformationMessage"]!.mockResolvedValueOnce("Install pandoc");
        window["showSaveDialog"]!.mockResolvedValue(vscode.Uri.file("/out/paper.md"));
        await exportProject({ ...deps, pandoc: pandocSetup }, project(), "main.tex", "markdown");
        const [message, options, ...buttons] = window["showInformationMessage"]!.mock.calls[0]!;
        expect(message).toContain("needs pandoc");
        expect(options).toMatchObject({ modal: true, detail: expect.stringContaining("about 44 MB") });
        expect(buttons).toEqual(["Install pandoc", "Open pandoc.org"]);
        expect(pandocSetup.install).toHaveBeenCalledTimes(1);
        expect(pandoc.mock.calls[0]![0]).toMatchObject({ executable: "/tools/pandoc/3.14/bin/pandoc" });
      });

      it("opens pandoc.org and exports nothing when the user picks the site", async () => {
        const pandocSetup = setup(undefined);
        window["showInformationMessage"]!.mockResolvedValueOnce("Open pandoc.org");
        await exportProject({ ...deps, pandoc: pandocSetup }, project(), "main.tex", "html");
        expect(env.openExternal.mock.calls[0]![0].toString()).toContain("pandoc.org");
        expect(pandocSetup.install).not.toHaveBeenCalled();
        expect(window["showSaveDialog"]).not.toHaveBeenCalled();
        expect(pandoc).not.toHaveBeenCalled();
      });

      it("shows the install failure with a link to pandoc.org and exports nothing", async () => {
        const pandocSetup = setup(undefined);
        pandocSetup.install.mockRejectedValueOnce(new Error("Checksum mismatch"));
        window["showInformationMessage"]!.mockResolvedValueOnce("Install pandoc");
        await exportProject({ ...deps, pandoc: pandocSetup }, project(), "main.tex", "docx");
        expect(window["showErrorMessage"]!.mock.calls[0]![0]).toContain("Checksum mismatch");
        expect(pandoc).not.toHaveBeenCalled();
      });
    });

    it("reports a document export as unavailable where no converter exists", async () => {
      await exportProject({ logger, projects }, project(), "main.tex", "html");
      expect(window["showSaveDialog"]).not.toHaveBeenCalled();
      expect(window["showErrorMessage"]!.mock.calls[0]![0]).toContain("not available");
    });
  });
});

describe("install project papers", () => {
  const window = vscode.window as unknown as Record<string, jest.Mock>;
  const paper = (id: string, over: Partial<PaperRecord> = {}): PaperRecord => ({ id, title: id, path: id, citeKey: id, status: "unread", ...over }) as PaperRecord;
  const added = (citeKey: string, hasPdf = true): ImportOutcome => ({ status: "added", record: paper(citeKey, { hasPdf }), needsReview: false, input: "x" });

  beforeEach(() => jest.clearAllMocks());

  function setup(library: PaperRecord[], importFromNetwork: jest.Mock) {
    const logger = fakeLogger();
    const services: InstallServices = {
      importer: { importFromNetwork },
      textLayers: {} as never,
      paperService: { listPapers: async () => library },
      logger,
    };
    registerInstallCommand({ context: { subscriptions: [] } as never, host: fakeHost(logger), projects: { list: () => [], paths: path }, services: () => services });
    return services;
  }

  const project = readyEntry("/code/thesis", {
    settings: {
      id: "thesis", format: "latex",
      papers: [{ key: "held", doi: "10.1000/held" }, { key: "lee20", doi: "10.1000/lee" }, { key: "chen21", doi: "10.1000/chen" }, { key: "ghost" }],
    },
  });

  describe("labshelf.installProjectPapers", () => {
    it("imports only the missing papers by DOI under the listed key and queues the text layers of the added ones", async () => {
      const importFromNetwork = jest.fn(async (doi: string) => (doi.endsWith("lee") ? added("lee20") : added("chen21", false)));
      const services = setup([paper("held")], importFromNetwork);

      await commandHandler("labshelf.installProjectPapers")(project);

      expect(importFromNetwork.mock.calls).toEqual([
        ["10.1000/lee", undefined, { citeKey: "lee20" }],
        ["10.1000/chen", undefined, { citeKey: "chen21" }],
      ]);
      expect(addTextLayersOfAdded).toHaveBeenCalledWith(services, [added("lee20"), added("chen21", false)]);
      expect(window["showWarningMessage"]).toHaveBeenCalledWith(expect.stringContaining("2 added, 1 already in the library, 1 without a PDF, 1 not resolved"));
      expect(window["showWarningMessage"]).toHaveBeenCalledWith(expect.stringContaining("ghost: no DOI listed"));
    });

    it("reports a failed import and says everything is installed when nothing is missing", async () => {
      setup([paper("held")], jest.fn(async (): Promise<ImportOutcome> => ({ status: "failed", error: "Could not find DOI", input: "x" })));
      await commandHandler("labshelf.installProjectPapers")(project);
      expect(window["showWarningMessage"]).toHaveBeenCalledWith(expect.stringContaining("lee20: failed: Could not find DOI"));

      jest.clearAllMocks();
      const importFromNetwork = jest.fn();
      setup([paper("held")], importFromNetwork);
      await commandHandler("labshelf.installProjectPapers")(readyEntry("/code/t", { settings: { id: "t", format: "latex", papers: [{ key: "held" }] } }));
      expect(importFromNetwork).not.toHaveBeenCalled();
      expect(window["showInformationMessage"]).toHaveBeenCalledWith("LabShelf: 0 added, 1 already in the library");
    });

    it("asks for a project when none is chosen or active", async () => {
      const importFromNetwork = jest.fn();
      setup([], importFromNetwork);
      await commandHandler("labshelf.installProjectPapers")(undefined);
      expect(importFromNetwork).not.toHaveBeenCalled();
      expect(window["showInformationMessage"]).toHaveBeenCalledWith(expect.stringContaining("Open a file of a writing project"));
    });
  });
});
