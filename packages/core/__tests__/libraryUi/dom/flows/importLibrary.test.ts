/**
 * @jest-environment jsdom
 */
// Tests the library import and export entries of the UI: the Library menu, the messages they send, and the host's
// preview, progress and done messages, through a mounted library UI.
import { menuLabels, mountForTest, paper } from "../mountHarness";
import { showExportDialog } from "../../../../src/libraryUi/dom/flows/importLibrary";

const item = (label: string): HTMLButtonElement =>
  [...document.querySelectorAll<HTMLButtonElement>(".ls-menu-item")].find((b) => b.querySelector(".ls-menu-label")?.textContent === label)!;
const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const text = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");

/** The header's Library menu button, found by its name since the spec fixes its label, not its markup. */
function libraryButton(t: ReturnType<typeof mountForTest>): HTMLElement {
  const candidates = [...t.container.querySelectorAll<HTMLElement>(".list-header button")];
  return candidates.find((b) => b.dataset["act"] === "library")
    ?? candidates.find((b) => [b.textContent, b.getAttribute("aria-label"), b.title].some((s) => s?.trim() === "Library"))!;
}

function setup() {
  const t = mountForTest();
  t.snapshot([paper("a", "papers", { title: "Alpha" })]);
  return t;
}

const library = (sent: ReturnType<typeof mountForTest>["sent"]) =>
  sent.filter((m) => m.type === "importLibrary" || m.type === "importLibraryConfirm" || m.type === "exportLibrary" || m.type === "cancelLibraryTask");

const PREVIEW = {
  requestId: "r1",
  sourceLabel: "Zotero",
  rootFolder: "From Zotero",
  counts: { new: 5, held: 2, attachPdf: 3, withoutPdf: 4, problems: 0 },
  items: [{ title: "Alpha paper", state: "new" as const, folder: "papers/From Zotero" }],
};

afterEach(() => {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  document.querySelectorAll(".ls-toasts, .ls-menu, .ls-dialog").forEach((n) => n.remove());
});

describe("the header Library menu", () => {
  it("4.1a lists Import library… and Export library…", () => {
    const t = setup();
    libraryButton(t).click();
    expect(menuLabels()).toEqual(["Import library…", "Export library…"]);
  });

  it("4.1a Import library… sends importLibrary", () => {
    const t = setup();
    libraryButton(t).click();
    item("Import library…").click();
    expect(library(t.sent)).toEqual([{ type: "importLibrary" }]);
  });

  it("4.1a Export library… asks about highlights first and sends nothing until Export", () => {
    const t = setup();
    libraryButton(t).click();
    item("Export library…").click();
    expect(text()).toContain("Put highlights into the exported PDFs");
    expect(library(t.sent)).toEqual([]);
  });

  it("4.1a Export sends exportLibrary for the whole library with highlights embedded by default", () => {
    const t = setup();
    libraryButton(t).click();
    item("Export library…").click();
    const box = checkbox(button("Export")!);
    expect(box.checked).toBe(true);
    button("Export")!.click();
    expect(library(t.sent)).toEqual([{ type: "exportLibrary", embedHighlights: true }]);
  });

  it("4.1a Export sends embedHighlights false once the checkbox is cleared", () => {
    const t = setup();
    libraryButton(t).click();
    item("Export library…").click();
    checkbox(button("Export")!).click();
    button("Export")!.click();
    expect(library(t.sent)).toEqual([{ type: "exportLibrary", embedHighlights: false }]);
  });

  it("4.1a Cancel in the export dialog sends nothing", () => {
    const t = setup();
    libraryButton(t).click();
    item("Export library…").click();
    button("Cancel")!.click();
    expect(library(t.sent)).toEqual([]);
    expect(button("Export")).toBeUndefined();
  });
});

/** The checkbox of the dialog that holds `from`. */
function checkbox(from: HTMLElement): HTMLInputElement {
  let el: HTMLElement | null = from;
  while (el && !el.querySelector("input[type=checkbox]")) el = el.parentElement;
  return el!.querySelector<HTMLInputElement>("input[type=checkbox]")!;
}

describe("the import preview sent by the host", () => {
  it("A5 shows the counts and the target folder, and has sent no confirmation yet", () => {
    const t = setup();
    t.host.post({ type: "importLibraryPreview", preview: PREVIEW });
    const shown = text();
    expect(shown).toContain("Import from Zotero");
    expect(shown).toContain("Papers will go into a new folder: From Zotero");
    expect(shown).toContain("5 new papers");
    expect(shown).toContain("2 already in your library");
    expect(shown).toContain("3 PDFs added to papers you have");
    expect(shown).toContain("4 without a PDF");
    expect(library(t.sent)).toEqual([]);
  });

  it("A5 Cancel sends importLibraryConfirm with confirmed false and nothing else", async () => {
    const t = setup();
    t.host.post({ type: "importLibraryPreview", preview: PREVIEW });
    button("Cancel")!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(library(t.sent)).toEqual([{ type: "importLibraryConfirm", requestId: "r1", confirmed: false }]);
  });

  it("4.1c Escape sends importLibraryConfirm with confirmed false", async () => {
    const t = setup();
    t.host.post({ type: "importLibraryPreview", preview: PREVIEW });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
    expect(library(t.sent)).toEqual([{ type: "importLibraryConfirm", requestId: "r1", confirmed: false }]);
  });

  it("4.1c Import sends importLibraryConfirm with confirmed true for the same request", async () => {
    const t = setup();
    t.host.post({ type: "importLibraryPreview", preview: PREVIEW });
    button("Import")!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(library(t.sent)).toEqual([{ type: "importLibraryConfirm", requestId: "r1", confirmed: true }]);
  });
});

describe("progress and the end of a library task", () => {
  it("4.1c shows the progress label and replaces it with the next one", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskProgress", requestId: "r1", done: 1, total: 5, label: "Importing Alpha paper" });
    expect(text()).toContain("Importing Alpha paper");
    t.host.post({ type: "libraryTaskProgress", requestId: "r1", done: 2, total: 5, label: "Importing Beta paper" });
    expect(text()).toContain("Importing Beta paper");
    expect(text()).not.toContain("Importing Alpha paper");
  });

  it("4.1c cancelling the progress sends cancelLibraryTask for the request", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskProgress", requestId: "r1", done: 1, total: 5, label: "Importing Alpha paper" });
    button("Cancel")!.click();
    expect(library(t.sent)).toEqual([{ type: "cancelLibraryTask", requestId: "r1" }]);
  });

  it("4.1c libraryTaskDone closes the progress and shows the summary as a toast", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskProgress", requestId: "r1", done: 5, total: 5, label: "Importing Alpha paper" });
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero." });
    expect(text()).not.toContain("Importing Alpha paper");
    expect(button("Cancel")).toBeUndefined();
    expect(document.querySelector(".ls-toast")?.textContent).toContain("Imported 5 papers into From Zotero.");
    expect(library(t.sent)).toEqual([]);
  });
});

describe("showExportDialog, the one dialog behind Export library… and Export folder…", () => {
  const settle = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve(); };

  it("4.1a asks about highlights with the checkbox checked, Cancel before Export", () => {
    void showExportDialog();
    expect(text()).toContain("Put highlights into the exported PDFs");
    const box = checkbox(button("Export")!);
    expect(box.checked).toBe(true);
    const labels = [...document.querySelectorAll<HTMLButtonElement>("button")].map((b) => b.textContent?.trim());
    expect(labels.indexOf("Cancel")).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf("Cancel")).toBeLessThan(labels.indexOf("Export"));
  });

  it("4.1a resolves { embedHighlights: true } on Export with the default", async () => {
    const result = showExportDialog();
    button("Export")!.click();
    expect(await result).toEqual({ embedHighlights: true });
  });

  it("4.1a resolves { embedHighlights: false } once the checkbox is cleared", async () => {
    const result = showExportDialog();
    checkbox(button("Export")!).click();
    button("Export")!.click();
    expect(await result).toEqual({ embedHighlights: false });
  });

  it("4.1a resolves undefined on Cancel", async () => {
    const result = showExportDialog();
    button("Cancel")!.click();
    expect(await result).toBeUndefined();
    await settle();
    expect(button("Export")).toBeUndefined();
  });

  it("4.1a resolves undefined on Escape", async () => {
    const result = showExportDialog();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(await result).toBeUndefined();
  });
});

const FIND = "Find open-access PDFs";
const findRequests = (sent: ReturnType<typeof mountForTest>["sent"]) => sent.filter((m) => m.type === "findOpenAccessPdfs");

describe("the summary after an import that left papers without a PDF", () => {
  it("7.3a shows Find open-access PDFs with the summary when libraryTaskDone lists papers without a PDF", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero.", withoutPdf: ["a", "b"] });
    expect(text()).toContain("Imported 5 papers into From Zotero.");
    expect(button(FIND)).toBeDefined();
  });

  it("7.3a sends nothing until the button is used", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero.", withoutPdf: ["a", "b"] });
    expect(findRequests(t.sent)).toEqual([]);
  });

  it("7.3a clicking Find open-access PDFs sends findOpenAccessPdfs with exactly those paper ids", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero.", withoutPdf: ["a", "b"] });
    button(FIND)!.click();
    expect(findRequests(t.sent)).toEqual([{ type: "findOpenAccessPdfs", paperIds: ["a", "b"] }]);
  });

  it("A9 offers the finder when a single paper is left without a PDF", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskDone", requestId: "r2", summary: "Imported 1 paper.", withoutPdf: ["only"] });
    button(FIND)!.click();
    expect(findRequests(t.sent)).toEqual([{ type: "findOpenAccessPdfs", paperIds: ["only"] }]);
  });

  it("7.3a shows no Find open-access PDFs when withoutPdf is empty", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero.", withoutPdf: [] });
    expect(text()).toContain("Imported 5 papers into From Zotero.");
    expect(button(FIND)).toBeUndefined();
  });

  it("7.3a shows no Find open-access PDFs when libraryTaskDone has no withoutPdf", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero." });
    expect(button(FIND)).toBeUndefined();
  });

  it("7.3a still closes the progress dialog of the task when the offer is shown", () => {
    const t = setup();
    t.host.post({ type: "libraryTaskProgress", requestId: "r1", done: 5, total: 5, label: "Importing Alpha paper" });
    t.host.post({ type: "libraryTaskDone", requestId: "r1", summary: "Imported 5 papers into From Zotero.", withoutPdf: ["a"] });
    expect(text()).not.toContain("Importing Alpha paper");
    expect(button("Cancel")).toBeUndefined();
  });
});

describe("the import preview note", () => {
  const MENDELEY_NOTE = "Mendeley exports do not include PDFs or highlights. To bring them, import your Mendeley library into Zotero (File › Import › Mendeley Reference Manager) and then import from Zotero.";

  it("7.3b shows the Zotero-route note of a Mendeley preview", () => {
    const t = setup();
    t.host.post({ type: "importLibraryPreview", preview: { ...PREVIEW, sourceLabel: "Mendeley", rootFolder: "From Mendeley", note: MENDELEY_NOTE } });
    expect(text()).toContain(MENDELEY_NOTE);
  });

  it("7.3b shows no note text for a preview without one", () => {
    const t = setup();
    t.host.post({ type: "importLibraryPreview", preview: PREVIEW });
    expect(text()).not.toContain("Mendeley");
  });
});
