/**
 * @jest-environment jsdom
 */
// Tests the import preview dialog: what it shows before anything is written, and how it resolves.
import { showImportPreview, type ImportPreview } from "../../../../src/libraryUi/dom/flows/importPreviewDialog";

const preview = (over: Partial<ImportPreview> = {}): ImportPreview => ({
  requestId: "r1",
  sourceLabel: "Zotero",
  rootFolder: "From Zotero",
  counts: { new: 5, held: 2, attachPdf: 3, withoutPdf: 4, problems: 1 },
  items: [
    { title: "Alpha paper", state: "new", folder: "papers/From Zotero/Thesis" },
    { title: "Beta paper", state: "held", folder: "papers/From Zotero" },
    { title: "Gamma paper", state: "attach-pdf", folder: "papers/From Zotero" },
    { title: "Delta paper", state: "problem", folder: "papers/From Zotero", problem: "No title in the source" },
  ],
  ...over,
});

const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (label: string): HTMLButtonElement => buttons().find((b) => b.textContent?.trim() === label)!;
const text = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");

afterEach(() => {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  document.body.innerHTML = "";
});

describe("showImportPreview", () => {
  it("A5 shows the target folder and every non-zero count before anything is written", () => {
    void showImportPreview(preview());
    const t = text();
    expect(t).toContain("Import from Zotero");
    expect(t).toContain("Papers will go into a new folder: From Zotero");
    expect(t).toContain("5 new papers");
    expect(t).toContain("2 already in your library");
    expect(t).toContain("3 PDFs added to papers you have");
    expect(t).toContain("4 without a PDF");
    expect(t).toContain("1 with problems");
  });

  it("4.1c shows counts as sentences only when they are non-zero", () => {
    void showImportPreview(preview({ counts: { new: 6, held: 0, attachPdf: 0, withoutPdf: 0, problems: 0 } }));
    const t = text();
    expect(t).toContain("6 new papers");
    expect(t).not.toContain("already in your library");
    expect(t).not.toContain("PDFs added to papers you have");
    expect(t).not.toContain("without a PDF");
    expect(t).not.toContain("with problems");
  });

  it("4.1c lists every item by title and shows a problem's reason", () => {
    void showImportPreview(preview());
    const t = text();
    for (const title of ["Alpha paper", "Beta paper", "Gamma paper", "Delta paper"]) expect(t).toContain(title);
    expect(t).toContain("No title in the source");
  });

  it("4.1c shows an item's state in words, so two states of one item read differently", () => {
    const states = ["new", "held", "attach-pdf", "problem"] as const;
    const texts = new Set<string>();
    for (const state of states) {
      const done = showImportPreview(preview({ items: [{ title: "Same title", state, folder: "papers/From Zotero" }] }));
      texts.add(text());
      button("Cancel").click();
      void done;
    }
    expect(texts.size).toBe(states.length);
  });

  it("4.1c puts Cancel before Import and focuses Import", () => {
    void showImportPreview(preview());
    const labels = buttons().map((b) => b.textContent?.trim());
    expect(labels.indexOf("Cancel")).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf("Cancel")).toBeLessThan(labels.indexOf("Import"));
    expect(document.activeElement).toBe(button("Import"));
  });

  it("4.1c resolves true when Import is pressed", async () => {
    const done = showImportPreview(preview());
    button("Import").click();
    await expect(done).resolves.toBe(true);
    expect(button("Import")).toBeUndefined();
  });

  it("A5 resolves false when Cancel is pressed", async () => {
    const done = showImportPreview(preview());
    button("Cancel").click();
    await expect(done).resolves.toBe(false);
    expect(button("Cancel")).toBeUndefined();
  });

  it("4.1c resolves false on Escape", async () => {
    const done = showImportPreview(preview());
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await expect(done).resolves.toBe(false);
  });

  it("4.1c disables Import and says nothing is new when there is nothing new and no PDF to attach", async () => {
    const done = showImportPreview(preview({
      counts: { new: 0, held: 4, attachPdf: 0, withoutPdf: 0, problems: 0 },
      items: [{ title: "Beta paper", state: "held", folder: "papers/From Zotero" }],
    }));
    expect(text()).toContain("Nothing new to import.");
    expect(button("Import").disabled).toBe(true);
    button("Cancel").click();
    await expect(done).resolves.toBe(false);
  });

  it("4.1c keeps Import enabled when only PDFs would be attached to papers you have", async () => {
    const done = showImportPreview(preview({ counts: { new: 0, held: 2, attachPdf: 2, withoutPdf: 0, problems: 0 } }));
    expect(text()).not.toContain("Nothing new to import.");
    expect(button("Import").disabled).toBe(false);
    button("Import").click();
    await expect(done).resolves.toBe(true);
  });

  it("4.1c shows the optional note", () => {
    void showImportPreview(preview({ note: "Mendeley exports carry no PDFs." }));
    expect(text()).toContain("Mendeley exports carry no PDFs.");
  });
});
