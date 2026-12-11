/** @jest-environment node */
// Tests the desktop deck export: Export HTML beside the deck, Export PDF through exportDeckPdf with its fallback, and the wiring into registerNodeWriting only.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PDFDocument } from "pdf-lib";
import * as vscode from "vscode";

import { TALK_PDF_CHOICES } from "@labshelf/core";
import { exportDeckPdf } from "@labshelf/core/decks/node";
import { registerDeckExport, runDeckExport, type DeckExportDeps } from "../../../src/activation/node/exportDeck";

jest.mock("@labshelf/core/decks/node", () => ({
  ...jest.requireActual("@labshelf/core/decks/node"),
  // The stored choice and the machine's browsers are left out: the finder answers with the managed copy it is given.
  findSystemChromium: jest.fn(async (managed: () => Promise<string | undefined>) => ({ path: await managed(), source: "managed" })),
}));

jest.mock("vscode", () => {
  const actual = jest.requireActual("vscode");
  // Mock gap: Uri.prototype.with.
  actual.Uri.prototype.with = function (this: InstanceType<typeof actual.Uri>, change: Record<string, string | undefined>) {
    const next = new actual.Uri(
      change.scheme ?? this.scheme, change.authority ?? this.authority, change.path ?? this.path,
      change.query ?? this.query, change.fragment ?? this.fragment,
    );
    next.fsPath = change.path ?? this.fsPath;
    return next;
  };
  if (!actual.window.tabGroups.activeTabGroup) { actual.window.tabGroups.activeTabGroup = { activeTab: undefined }; }
  return actual;
});

const pkgRoot = path.resolve(__dirname, "../../..");
const srcRoot = path.join(pkgRoot, "src");

const DECK = "<!doctype html><html><head><link rel=\"stylesheet\" href=\"theme.css\"></head><body><section class=\"slide\"><img src=\"assets/pic.png\"></section></body></html>";
const THEME = ":root { --accent: #c00; }";
const PIC = Buffer.from([137, 80, 78, 71, 1, 2, 3]);

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) { await new Promise((resolve) => setImmediate(resolve)); }
}

function fakeLogger() {
  const logger = {
    log: jest.fn(async () => undefined),
    error: jest.fn(async () => undefined),
    warn: jest.fn(async () => undefined),
    info: jest.fn(async () => undefined),
    debug: jest.fn(async () => undefined),
  };
  return logger;
}

function loggerWasUsed(logger: ReturnType<typeof fakeLogger>): boolean {
  return Object.values(logger).some((fn) => fn.mock.calls.length > 0);
}

interface Fixture { root: string; deckDir: string; deckPath: string; deckUri: vscode.Uri; doc: { isDirty: boolean; save: jest.Mock } }

let tmpRoots: string[] = [];

function makeDeck(options: { dirty?: string } = {}): Fixture {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "labshelf-deck-export-")));
  tmpRoots.push(root);
  const deckDir = path.join(root, "talks", "intro");
  fs.mkdirSync(path.join(deckDir, "assets"), { recursive: true });
  const deckPath = path.join(deckDir, "deck.html");
  fs.writeFileSync(deckPath, DECK);
  fs.writeFileSync(path.join(deckDir, "theme.css"), THEME);
  fs.writeFileSync(path.join(deckDir, "assets", "pic.png"), PIC);
  const deckUri = vscode.Uri.file(deckPath);
  let memory = options.dirty;
  const doc = {
    uri: deckUri,
    fileName: deckPath,
    languageId: "html",
    get isDirty() { return memory !== undefined; },
    getText: () => memory ?? fs.readFileSync(deckPath, "utf8"),
    save: jest.fn(async () => {
      if (memory !== undefined) { fs.writeFileSync(deckPath, memory); memory = undefined; }
      return true;
    }),
  };
  (vscode.workspace as unknown as { textDocuments: unknown[] }).textDocuments = [doc];
  (vscode.workspace.openTextDocument as jest.Mock).mockImplementation(async () => doc);
  return { root, deckDir, deckPath, deckUri, doc: doc as unknown as Fixture["doc"] };
}

function deps(overrides: Partial<DeckExportDeps> = {}) {
  const logger = fakeLogger();
  const exportHtml = jest.fn(async () => "<!doctype html><p>EXPORTED SINGLE FILE</p>");
  const exportPdf = jest.fn(async (_html: string, options: { out: string }) => {
    fs.writeFileSync(options.out, "%PDF-1.7");
    return { kind: "pdf" as const, path: options.out };
  });
  const all = { exportHtml, exportPdf, logger, ...overrides } as unknown as DeckExportDeps;
  return { deps: all, logger, exportHtml: all.exportHtml as unknown as jest.Mock, exportPdf: all.exportPdf as unknown as jest.Mock };
}

function infoCall(fragment: string): unknown[] | undefined {
  return (vscode.window.showInformationMessage as jest.Mock).mock.calls.find((call) => String(call[0]).includes(fragment));
}

function chromiumFake(status: unknown) {
  return { status: jest.fn(async () => status), install: jest.fn(async () => "/managed/chrome") };
}

const saveDialog = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  (vscode.window.showInformationMessage as jest.Mock).mockImplementation(async () => undefined);
  (vscode.window.showWarningMessage as jest.Mock).mockImplementation(async () => undefined);
  // The save dialog accepts its default unless a test answers otherwise.
  saveDialog.mockReset().mockImplementation(async (options: { defaultUri: vscode.Uri }) => options.defaultUri);
  (vscode.window as unknown as { showSaveDialog: jest.Mock }).showSaveDialog = saveDialog;
  const wfs = vscode.workspace.fs as unknown as Record<string, jest.Mock>;
  wfs.readFile!.mockImplementation(async (uri: vscode.Uri) => new Uint8Array(fs.readFileSync(uri.fsPath)));
  wfs.writeFile!.mockImplementation(async (uri: vscode.Uri, bytes: Uint8Array) => { fs.writeFileSync(uri.fsPath, bytes); });
  wfs.stat!.mockImplementation(async (uri: vscode.Uri) => {
    const stat = fs.statSync(uri.fsPath);
    return { type: stat.isDirectory() ? 2 : 1, ctime: 0, mtime: stat.mtimeMs, size: stat.size };
  });
  wfs.readDirectory!.mockImplementation(async (uri: vscode.Uri) =>
    fs.readdirSync(uri.fsPath, { withFileTypes: true }).map((entry) => [entry.name, entry.isDirectory() ? 2 : 1]));
});

afterEach(() => {
  for (const root of tmpRoots) { fs.rmSync(root, { recursive: true, force: true }); }
  tmpRoots = [];
});

describe("Export HTML", () => {
  it("8.3a writes <folder name>.html beside the deck with exportDeckHtml's output", async () => {
    const fx = makeDeck();
    const { deps: d } = deps();
    const result = await runDeckExport(fx.deckUri, "html", d);
    const out = path.join(fx.deckDir, "intro.html");
    expect(fs.readFileSync(out, "utf8")).toBe("<!doctype html><p>EXPORTED SINGLE FILE</p>");
    expect(result?.fsPath).toBe(out);
  });

  it("8.3a passes the deck html and the deck folder's theme.css to exportDeckHtml", async () => {
    const fx = makeDeck();
    const { deps: d, exportHtml } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    expect(exportHtml).toHaveBeenCalledTimes(1);
    const [html, options] = exportHtml.mock.calls[0]!;
    expect(html).toBe(DECK);
    expect(options.theme).toBe(THEME);
  });

  it("8.3a gives exportDeckHtml a readAsset that reads assets from the deck folder", async () => {
    const fx = makeDeck();
    const { deps: d, exportHtml } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    const options = exportHtml.mock.calls[0]![1];
    const bytes = await options.readAsset("assets/pic.png");
    expect(Buffer.from(bytes)).toEqual(PIC);
  });

  it("8.3a saves a dirty deck document before exporting it", async () => {
    const edited = DECK.replace("<img", "<h1>Edited</h1><img");
    const fx = makeDeck({ dirty: edited });
    const { deps: d, exportHtml } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    expect(fx.doc.save).toHaveBeenCalled();
    expect(exportHtml.mock.calls[0]![0]).toBe(edited);
  });

  it("8.3a reports 'Exported <name>.html' with Open and Reveal", async () => {
    const fx = makeDeck();
    const { deps: d } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    await flush();
    const call = infoCall("Exported intro.html");
    expect(call).toBeDefined();
    expect(call).toEqual(expect.arrayContaining(["Open", "Reveal"]));
  });

  it("8.3a Open opens the exported file externally", async () => {
    const fx = makeDeck();
    (vscode.window.showInformationMessage as jest.Mock).mockImplementation(async (message: string) => (String(message).includes("Exported") ? "Open" : undefined));
    const { deps: d } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    await flush();
    expect(vscode.env.openExternal).toHaveBeenCalledWith(expect.objectContaining({ fsPath: path.join(fx.deckDir, "intro.html") }));
  });

  it("8.3a Reveal reveals the exported file in the OS", async () => {
    const fx = makeDeck();
    (vscode.window.showInformationMessage as jest.Mock).mockImplementation(async (message: string) => (String(message).includes("Exported") ? "Reveal" : undefined));
    const { deps: d } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    await flush();
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("revealFileInOS", expect.objectContaining({ fsPath: path.join(fx.deckDir, "intro.html") }));
  });

  it("A7 asks where to save with <folder name>.html beside the deck as the default, and no Replace prompt of its own", async () => {
    const fx = makeDeck();
    fs.writeFileSync(path.join(fx.deckDir, "intro.html"), "OLD");
    const result = await runDeckExport(fx.deckUri, "html", deps().deps);
    expect(saveDialog).toHaveBeenCalledTimes(1);
    const options = saveDialog.mock.calls[0]![0];
    expect(options.defaultUri.fsPath).toBe(path.join(fx.deckDir, "intro.html"));
    expect(options.filters).toEqual({ HTML: ["html"] });
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(result?.fsPath).toBe(path.join(fx.deckDir, "intro.html"));
  });

  it("A7 a cancelled save dialog writes nothing and says nothing", async () => {
    const fx = makeDeck();
    saveDialog.mockImplementation(async () => undefined);
    const { deps: d, exportPdf } = deps();
    expect(await runDeckExport(fx.deckUri, "html", d)).toBeUndefined();
    expect(await runDeckExport(fx.deckUri, "pdf", d)).toBeUndefined();
    await flush();
    expect(exportPdf).not.toHaveBeenCalled();
    expect(fs.readdirSync(fx.deckDir).filter((name) => /^intro\./.test(name))).toEqual([]);
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it("A7 writes to the chosen file and opens the next dialog of this deck in that folder", async () => {
    const fx = makeDeck();
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "labshelf-export-dest-"));
    saveDialog.mockImplementationOnce(async () => vscode.Uri.file(path.join(elsewhere, "mine.html")));
    const { deps: d } = deps();
    const result = await runDeckExport(fx.deckUri, "html", d);
    expect(result?.fsPath).toBe(path.join(elsewhere, "mine.html"));
    expect(fs.existsSync(path.join(fx.deckDir, "intro.html"))).toBe(false);
    await runDeckExport(fx.deckUri, "pdf", d);
    expect(saveDialog.mock.calls[1]![0].defaultUri.fsPath).toBe(path.join(elsewhere, "intro.pdf"));
  });

  it("A4 gives the export a math renderer that works in the extension host", async () => {
    const fx = makeDeck();
    const { deps: d, exportHtml } = deps();
    await runDeckExport(fx.deckUri, "html", d);
    const { renderMath } = exportHtml.mock.calls[0]![1];
    expect(renderMath("a^2+b^2=c^2", false)).toMatch(/^<svg[\s\S]*<path/);
    expect(renderMath("\\int_0^1 x", true)).toContain("<svg");
  });

  it("8.3a shows 'Export failed: <message>' and logs when the export throws", async () => {
    const fx = makeDeck();
    const { deps: d, logger } = deps({ exportHtml: jest.fn(async () => { throw new Error("The deck has errors: DECK001."); }) as never });
    const result = await runDeckExport(fx.deckUri, "html", d);
    expect(result).toBeUndefined();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("Export failed: The deck has errors: DECK001."));
    expect(loggerWasUsed(logger)).toBe(true);
  });
});

describe("Export PDF", () => {
  it("8.3b asks exportDeckPdf for <folder name>.pdf beside the deck under an 'Exporting PDF' notification", async () => {
    const fx = makeDeck();
    const { deps: d, exportPdf } = deps();
    await runDeckExport(fx.deckUri, "pdf", d);
    expect(exportPdf).toHaveBeenCalledTimes(1);
    const options = exportPdf.mock.calls[0]![1];
    expect(options.out).toBe(path.join(fx.deckDir, "intro.pdf"));
    expect(options.logger).toBeDefined();
    expect(vscode.window.withProgress).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Exporting PDF", location: vscode.ProgressLocation.Notification }), expect.any(Function),
    );
  });

  it("G31 prints the single-file export with the deck folder's theme and assets, not the raw deck source", async () => {
    const fx = makeDeck();
    const { deps: d, exportPdf, exportHtml } = deps();
    await runDeckExport(fx.deckUri, "pdf", d);
    expect(exportHtml).toHaveBeenCalledTimes(1);
    expect(exportHtml.mock.calls[0]![0]).toBe(DECK);
    expect(exportHtml.mock.calls[0]![1].theme).toBe(THEME);
    expect(exportPdf.mock.calls[0]![0]).toBe("<!doctype html><p>EXPORTED SINGLE FILE</p>");
  });

  it("8.3b returns the PDF uri and reports 'Exported <name>.pdf' with Open on a pdf result", async () => {
    const fx = makeDeck();
    const { deps: d } = deps();
    const result = await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    expect(result?.fsPath).toBe(path.join(fx.deckDir, "intro.pdf"));
    const call = infoCall("Exported intro.pdf");
    expect(call).toBeDefined();
    expect(call).toEqual(expect.arrayContaining(["Open", "Reveal"]));
  });

  it("8.3b Open on the PDF message opens the PDF externally", async () => {
    const fx = makeDeck();
    (vscode.window.showInformationMessage as jest.Mock).mockImplementation(async (message: string) => (String(message).includes("Exported") ? "Open" : undefined));
    const { deps: d } = deps();
    await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    expect(vscode.env.openExternal).toHaveBeenCalledWith(expect.objectContaining({ fsPath: path.join(fx.deckDir, "intro.pdf") }));
  });

  function fallbackDeps(fx: Fixture, overrides: Partial<DeckExportDeps> = {}, chromiumFound = false) {
    const htmlPath = path.join(fx.deckDir, "intro-print.html");
    const exportPdf = jest.fn(async () => {
      fs.writeFileSync(htmlPath, "<p>print me</p>");
      return { kind: "fallback" as const, htmlPath, message: "No Chromium was found, so the deck opened for printing.", chromiumFound };
    });
    return { htmlPath, ...deps({ exportPdf: exportPdf as never, ...overrides }) };
  }

  it("8.3b on fallback opens the HTML with #print and returns undefined", async () => {
    const fx = makeDeck();
    const { deps: d, htmlPath } = fallbackDeps(fx);
    const result = await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    expect(result).toBeUndefined();
    expect(vscode.env.openExternal).toHaveBeenCalledWith(expect.objectContaining({ fsPath: htmlPath, fragment: "print" }));
  });

  it("8.3b on fallback shows the Chromium message with Install Chromium when a provider is set", async () => {
    const fx = makeDeck();
    const { deps: d } = fallbackDeps(fx, { chromium: chromiumFake({ installed: false }) as never });
    await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    const call = infoCall("No Chromium was found, so the deck opened for printing.");
    expect(call).toBeDefined();
    expect(call).toEqual(expect.arrayContaining(["Install Chromium"]));
  });

  it("offers no Install Chromium when Chromium was found and failed to print (QA 0.0.4 UI validation)", async () => {
    const fx = makeDeck();
    const { deps: d } = fallbackDeps(fx, { chromium: chromiumFake({ installed: false }) as never }, true);
    await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    expect(infoCall("No Chromium was found")).not.toContain("Install Chromium");
  });

  it("8.3b on fallback offers no Install Chromium without a provider", async () => {
    const fx = makeDeck();
    const { deps: d } = fallbackDeps(fx);
    await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    const call = infoCall("No Chromium was found, so the deck opened for printing.");
    expect(call).toBeDefined();
    expect(call).not.toContain("Install Chromium");
  });

  it("8.3b Install Chromium runs the provider's install", async () => {
    const fx = makeDeck();
    const chromium = chromiumFake({ installed: false });
    (vscode.window.showInformationMessage as jest.Mock).mockImplementation(async (_message: string, ...items: unknown[]) => (items.includes("Install Chromium") ? "Install Chromium" : undefined));
    const { deps: d } = fallbackDeps(fx, { chromium: chromium as never });
    await runDeckExport(fx.deckUri, "pdf", d);
    await flush();
    expect(chromium.install).toHaveBeenCalled();
  });

  it("8.3b passes a find that offers the installed managed Chromium to the search under the stored choice", async () => {
    const fx = makeDeck();
    const chromium = chromiumFake({ installed: true, version: "1", executable: "/tools/chrome/1/chrome-headless-shell" });
    const { deps: d, exportPdf } = deps({ chromium: chromium as never });
    await runDeckExport(fx.deckUri, "pdf", d);
    const options = exportPdf.mock.calls[0]![1];
    expect(typeof options.find).toBe("function");
    await expect(options.find()).resolves.toEqual({ path: "/tools/chrome/1/chrome-headless-shell", source: "managed" });
  });

  it("8.3b passes no find when the managed Chromium is not installed", async () => {
    const fx = makeDeck();
    const { deps: d, exportPdf } = deps({ chromium: chromiumFake({ installed: false }) as never });
    await runDeckExport(fx.deckUri, "pdf", d);
    expect(exportPdf.mock.calls[0]![1].find).toBeUndefined();
  });

  it("8.3b shows 'Export failed: <message>' when exportDeckPdf throws", async () => {
    const fx = makeDeck();
    const { deps: d, logger } = deps({ exportPdf: jest.fn(async () => { throw new Error("disk full"); }) as never });
    const result = await runDeckExport(fx.deckUri, "pdf", d);
    expect(result).toBeUndefined();
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("Export failed: disk full"));
    expect(loggerWasUsed(logger)).toBe(true);
  });
});

// 11.3: an HTML talk's PDF asks the talk choices; the real exportDeckPdf over a fake Chromium lays the PDF out with layoutTalkPdf.
const TALK = "<!doctype html><html data-deck=\"talk\"><body><section data-slide><h1>One</h1><aside data-notes>First note</aside></section>"
  + "<section data-slide><h1>Two</h1></section></body></html>";

function talkDeps() {
  const exportPdf = jest.fn(async (html: string, options: Parameters<typeof exportDeckPdf>[1]) => exportDeckPdf(html, {
    ...options,
    find: async () => ({ path: "/fake/chrome", source: "system" }),
    run: async (_exe: string, args: string[]) => {
      const slides = await PDFDocument.create();
      for (let i = 0; i < 2; i += 1) { slides.addPage([960, 540]).drawRectangle({ x: 10, y: 10, width: 100, height: 50 }); }
      fs.writeFileSync(args.find((arg) => arg.startsWith("--print-to-pdf="))!.slice("--print-to-pdf=".length), await slides.save());
      return { code: 0, output: "" } as never;
    },
  }));
  return { ...deps({ exportPdf: exportPdf as never }), exportPdf };
}

const pickLabel = (label: string | undefined): void => {
  (vscode.window.showQuickPick as jest.Mock).mockImplementation(async (items: Array<{ label: string }>) => items.find((item) => item.label === label));
};

describe("Export PDF of a talk", () => {
  it("11.3 offers the six talk choices with label and detail", async () => {
    pickLabel(undefined);
    await runDeckExport(makeDeck({ dirty: TALK }).deckUri, "pdf", talkDeps().deps);
    const items = (vscode.window.showQuickPick as jest.Mock).mock.calls[0]![0] as Array<{ label: string; detail: string }>;
    expect(items.map((item) => [item.label, item.detail])).toEqual(TALK_PDF_CHOICES.map((choice) => [choice.label, choice.detail]));
  });

  it("11.3 Handout 4 per page writes <name>-handout-4.pdf laid out on one A4 page", async () => {
    const fx = makeDeck({ dirty: TALK });
    pickLabel("Handout, 4 per page");
    const written = await runDeckExport(fx.deckUri, "pdf", talkDeps().deps);
    expect(written?.fsPath).toBe(path.join(fx.deckDir, "intro-handout-4.pdf"));
    expect(fs.existsSync(path.join(fx.deckDir, "intro.pdf"))).toBe(false);
    const doc = await PDFDocument.load(fs.readFileSync(written!.fsPath));
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
  });

  it("11.3 Notes pages writes <name>-notes.pdf with the notes from parseDeck and no frames or format", async () => {
    const fx = makeDeck({ dirty: TALK });
    pickLabel("Notes pages");
    const { deps: d, exportPdf } = talkDeps();
    await runDeckExport(fx.deckUri, "pdf", d);
    const options = exportPdf.mock.calls[0]![1];
    expect(options.out).toBe(path.join(fx.deckDir, "intro-notes.pdf"));
    expect(options.talk).toEqual({ layout: { kind: "notes" }, notes: { notes: ["First note", ""] } });
    expect((await PDFDocument.load(fs.readFileSync(options.out))).getPageCount()).toBe(2);
  });

  it("11.3 PDF writes the plain <name>.pdf with no layout, and Escape cancels", async () => {
    const fx = makeDeck({ dirty: TALK });
    pickLabel("PDF");
    const { deps: d, exportPdf } = talkDeps();
    await runDeckExport(fx.deckUri, "pdf", d);
    expect(exportPdf.mock.calls[0]![1].out).toBe(path.join(fx.deckDir, "intro.pdf"));
    expect(exportPdf.mock.calls[0]![1].talk).toBeUndefined();
    pickLabel(undefined);
    exportPdf.mockClear();
    expect(await runDeckExport(makeDeck({ dirty: TALK }).deckUri, "pdf", d)).toBeUndefined();
    expect(exportPdf).not.toHaveBeenCalled();
  });
});

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { return sourceFiles(full); }
    return /\.(ts|tsx|mts|js|mjs)$/.test(entry.name) ? [full] : [];
  });
}

function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) { specs.push(match[1]!); }
  return specs;
}

describe("wiring", () => {
  it("8.3c registerDeckExport registers labshelf.decks.exportPdf and labshelf.decks.exportHtml", async () => {
    const context = { subscriptions: [] as vscode.Disposable[] };
    const { deps: d, exportHtml } = deps({ chromium: chromiumFake({ installed: false }) as never });
    registerDeckExport(context as never, d);
    const ids = (vscode.commands.registerCommand as jest.Mock).mock.calls.map((call) => call[0]);
    expect(ids).toEqual(expect.arrayContaining(["labshelf.decks.exportPdf", "labshelf.decks.exportHtml"]));
    const fx = makeDeck();
    const handler = (vscode.commands.registerCommand as jest.Mock).mock.calls.find((call) => call[0] === "labshelf.decks.exportHtml")![1];
    await handler(fx.deckUri);
    expect(exportHtml).toHaveBeenCalled();
  });

  it("8.3c registerNodeWriting calls registerDeckExport", () => {
    const source = fs.readFileSync(path.join(srcRoot, "activation/node/desktopPlatform.ts"), "utf8");
    const start = source.indexOf("export const registerNodeWriting");
    expect(start).toBeGreaterThanOrEqual(0);
    const end = source.indexOf("\n};", start);
    const body = source.slice(start, end);
    expect(body).toMatch(/registerDeckExport\s*\(/);
    expect(importSpecifiers(source).some((spec) => /^\.\/exportDeck(\.js)?$/.test(spec))).toBe(true);
  });

  it("8.3c package.json declares the export commands", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(pkgRoot, "package.json"), "utf8"));
    const ids = (manifest.contributes.commands as Array<{ command: string }>).map((entry) => entry.command);
    expect(ids).toEqual(expect.arrayContaining(["labshelf.decks.exportPdf", "labshelf.decks.exportHtml"]));
  });

  it("8.3c no file under src but activation/node/desktopPlatform.ts imports ./exportDeck", () => {
    const target = path.join(srcRoot, "activation/node/exportDeck");
    const importers = sourceFiles(srcRoot).filter((file) => {
      const specs = importSpecifiers(fs.readFileSync(file, "utf8"));
      return specs.some((spec) => {
        if (!spec.startsWith(".")) { return false; }
        const resolved = path.resolve(path.dirname(file), spec).replace(/\.(js|ts|mjs)$/, "");
        return resolved === target;
      });
    }).map((file) => path.relative(srcRoot, file).split(path.sep).join("/"));
    expect(importers).toEqual(["activation/node/desktopPlatform.ts"]);
  });
});

describe("Export PDF names (A7)", () => {
  it("suggests a name of its own for every talk and poster choice", async () => {
    const names: string[] = [];
    const run = async (source: string, label: string): Promise<void> => {
      const fx = makeDeck({ dirty: source });
      pickLabel(label);
      await runDeckExport(fx.deckUri, "pdf", deps().deps);
      names.push(path.basename(saveDialog.mock.calls.at(-1)![0].defaultUri.fsPath));
    };
    for (const label of ["PDF", "Handout, 2 per page", "Handout, 3 per page", "Handout, 4 per page", "Handout, 6 per page", "Notes pages"]) await run(TALK, label);
    expect(names).toEqual(["intro.pdf", "intro-handout-2.pdf", "intro-handout-3.pdf", "intro-handout-4.pdf", "intro-handout-6.pdf", "intro-notes.pdf"]);
  });
});
