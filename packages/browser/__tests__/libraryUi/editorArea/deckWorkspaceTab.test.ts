// resolveDroppedImage: a file-tree drop becomes a path relative to the deck's folder, or nothing. downloadBuiltDeckPdf (11.3): a compiled
// talk's PDF asks the talk choices and is laid out with the notes of describeSourceDeck, no page being placed without a kept page map.
import { TALK_PDF_CHOICES, describeSourceDeck } from "@labshelf/core";
import { downloadBuiltDeckPdf, keptDeckViews, resolveDroppedImage } from "../../../src/libraryUi/editorArea/deckWorkspaceTab";

const mockPick = jest.fn(async (_items: Array<{ label: string; value: number }>, _options?: unknown): Promise<number | undefined> => undefined);
const mockLayout = jest.fn(async (..._args: unknown[]) => Uint8Array.from([9]));
const mockDownload = jest.fn(async (..._args: unknown[]) => undefined);
const mockToast = jest.fn();
jest.mock("@labshelf/core/dom", () => ({ ...jest.requireActual("@labshelf/core/dom"), pickQuickEntry: (...args: [never, never]) => mockPick(...args), showToast: (...args: unknown[]) => mockToast(...args) }));
jest.mock("@labshelf/core", () => ({ ...jest.requireActual("@labshelf/core"), layoutTalkPdf: (...args: unknown[]) => mockLayout(...args) }));
jest.mock("../../../src/platform", () => ({ ...jest.requireActual("../../../src/platform"), downloadBytes: (...args: unknown[]) => mockDownload(...args) }));

const deck = { projectIds: ["p1", "folder"], folder: "talks", typst: false };

describe("resolveDroppedImage", () => {
  it("returns the path relative to the deck folder", () => {
    expect(resolveDroppedImage([{ projectId: "p1", path: "figures/plot.png" }], deck)).toBe("../figures/plot.png");
  });

  it("accepts either name of the open project", () => {
    expect(resolveDroppedImage([{ projectId: "folder", path: "talks/a.png" }], deck)).toBe("a.png");
  });

  it("refuses a file of another project", () => {
    expect(resolveDroppedImage([{ projectId: "other", path: "figures/plot.png" }], deck)).toBeUndefined();
  });

  it("refuses pdf for Typst but not for LaTeX", () => {
    const files = [{ projectId: "p1", path: "figures/plot.pdf" }];
    expect(resolveDroppedImage(files, { ...deck, typst: true })).toBeUndefined();
    expect(resolveDroppedImage(files, deck)).toBe("../figures/plot.pdf");
  });

  it("refuses non-images and paths that leave the project", () => {
    expect(resolveDroppedImage([{ projectId: "p1", path: "notes.txt" }], deck)).toBeUndefined();
    // B16.3: LaTeX includes no svg, gif or webp; Typst does.
    for (const path of ["a.svg", "a.gif", "a.webp"]) {
      expect(resolveDroppedImage([{ projectId: "p1", path }], deck)).toBeUndefined();
      expect(resolveDroppedImage([{ projectId: "p1", path }], { ...deck, typst: true })).toBe(`../${path}`);
    }
    expect(resolveDroppedImage([{ projectId: "p1", path: "../x.png" }], deck)).toBeUndefined();
  });
});

describe("downloadBuiltDeckPdf of a talk", () => {
  const TYP = "\\documentclass{beamer}\n\\begin{document}\n\\begin{frame}{One}\n\\note{First note}\n\\end{frame}\n\\begin{frame}{Two}\n\\end{frame}\n\\end{document}\n";
  const PATH = "talks/intro/main.tex";
  const pickLabel = (label: string | undefined): void => {
    mockPick.mockImplementation(async (items) => items.find((item) => item.label === label)?.value);
  };
  beforeEach(() => jest.clearAllMocks());

  it("11.3 Handout 6 per page downloads <name>-handout-6.pdf laid out with the source's notes", async () => {
    pickLabel("Handout, 6 per page");
    await downloadBuiltDeckPdf("p1", PATH, TYP, Uint8Array.from([1]));
    expect(mockPick.mock.calls[0]![0].map((item) => item.label)).toEqual(TALK_PDF_CHOICES.map((choice) => choice.label));
    const { notes } = describeSourceDeck("latex", PATH, TYP)!;
    expect(mockLayout).toHaveBeenCalledWith(Uint8Array.from([1]), { kind: "handout", perPage: 6 }, { notes, slideOfPage: [], format: "latex" });
    expect(mockDownload).toHaveBeenCalledWith(Uint8Array.from([9]), "intro-handout-6.pdf", "application/pdf");
    expect(mockToast).toHaveBeenCalledWith("Saved intro-handout-6.pdf", "info");
  });

  it("11.3 Notes pages download <name>-notes.pdf, PDF the built bytes, and a dismissed pick nothing", async () => {
    pickLabel("Notes pages");
    await downloadBuiltDeckPdf("p1", PATH, TYP, Uint8Array.from([1]));
    expect(mockDownload.mock.calls[0]![1]).toBe("intro-notes.pdf");
    pickLabel("PDF");
    await downloadBuiltDeckPdf("p1", PATH, TYP, Uint8Array.from([1]));
    expect(mockDownload.mock.calls[1]).toEqual([Uint8Array.from([1]), "intro.pdf", "application/pdf"]);
    pickLabel(undefined);
    await downloadBuiltDeckPdf("p1", PATH, TYP, Uint8Array.from([1]));
    expect(mockDownload).toHaveBeenCalledTimes(2);
    expect(mockLayout).toHaveBeenCalledTimes(1);
  });
});

describe("keptDeckViews", () => {
  // This suite runs in node: a Map stands in for the page's localStorage.
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    (globalThis as { window?: unknown }).window = { localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } } };
  });
  afterEach(() => { delete (globalThis as { window?: unknown }).window; });
  const file = { projectId: "p1", path: "talks/demo/main.tex" };

  it("keeps the mode per file", () => {
    keptDeckViews(file).mode.write("code");
    expect(keptDeckViews(file).mode.read()).toBe("code");
    expect(keptDeckViews({ ...file, path: "talks/other/main.tex" }).mode.read()).toBeUndefined();
  });

  it("keeps both open panels per file, across mounts", () => {
    expect(keptDeckViews(file).panels!.read()).toBeUndefined();
    keptDeckViews(file).panels!.write({ notes: true, props: false });
    expect(keptDeckViews(file).panels!.read()).toEqual({ notes: true, props: false });
    keptDeckViews(file).panels!.write({ notes: false, props: true });
    expect(keptDeckViews(file).panels!.read()).toEqual({ notes: false, props: true });
    expect(keptDeckViews({ ...file, path: "talks/other/main.tex" }).panels!.read()).toBeUndefined();
  });

  it("reads nothing from a broken stored value", () => {
    store.set("labshelf.deckPanels.p1.talks/demo/main.tex", "{not json");
    expect(keptDeckViews(file).panels!.read()).toBeUndefined();
  });
});
