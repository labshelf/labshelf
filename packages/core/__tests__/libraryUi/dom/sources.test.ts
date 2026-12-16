/**
 * @jest-environment jsdom
 */
/** Sources of other kinds in the library UI: the kind filter, the rows, the add forms, the details by kind and how each opens. */
import type { HostToUi, LibraryUiCapabilities, PaperRecord, UiToHost } from "@labshelf/core";
import { ADDABLE_SOURCE_KINDS, deriveScope, describeDescriptionAuthor } from "../../../src/libraryUi";
import { SOURCE_FORMS } from "../../../src/libraryUi/dom/flows";
import { ALL_CAPABILITIES, menuLabels, mountForTest, paper } from "./mountHarness";

const COMMIT = "a".repeat(40);
const SHA = "b".repeat(64);
const DESKTOP: LibraryUiCapabilities = {
  ...ALL_CAPABILITIES, findPdf: true, attachPdf: true, askAuthor: true, editFields: true,
  addSources: ADDABLE_SOURCE_KINDS, openSources: ["repo", "dataset", "web", "transcript", "talk"], checkSources: true,
};
const BROWSER: LibraryUiCapabilities = { addFromTabs: false, importIdentifier: true, editFields: true, openSources: ["web", "transcript", "dataset", "talk"] };

const repo = (id: string, extra: Partial<PaperRecord> = {}): PaperRecord => paper(id, "papers", {
  kind: "repo", source: { kind: "repo", origin: "https://github.com/o/mathlib", commit: COMMIT, ref: "main", tag: "v4", license: "MIT" }, ...extra,
});
const web = paper("page", "papers", { kind: "web", source: { kind: "web", url: "https://example.org/a", capturedAt: "2026-01-02T03:04:05.000Z", sha256: SHA } });
const dataset = paper("data", "papers", { kind: "dataset", source: { kind: "dataset", files: [
  { path: "a.csv", bytes: 2048, sha256: SHA, columns: ["x", "y"], stored: true }, { path: "big.bin", bytes: 5, sha256: SHA, stored: false }] } });
const mixed = [paper("p", "papers"), repo("r"), web, dataset];

type Mounted = ReturnType<typeof mountForTest>;
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const toasts = (): string => [...document.querySelectorAll(".ls-toast")].map((t) => t.textContent).join("|");
const sentOf = <T extends UiToHost["type"]>(t: Mounted, type: T): Extract<UiToHost, { type: T }>[] => t.sent.filter((m): m is Extract<UiToHost, { type: T }> => m.type === type);
const form = (): HTMLFormElement => document.querySelector<HTMLFormElement>(".ls-source-form")!;
const submit = (): void => { form().dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); };
const pick = (label: string): void => { [...document.querySelectorAll<HTMLElement>(".ls-menu-item")].find((b) => b.textContent?.includes(label))!.click(); };

function openForm(t: Mounted, menu: string, values: Record<string, string>): void {
  t.click('[data-act="new"]');
  pick(menu);
  for (const [key, value] of Object.entries(values)) form().querySelector<HTMLInputElement>(`[id$="-${key}"]`)!.value = value;
}
const answer = (t: Mounted, result: Extract<HostToUi, { type: "source.addResult" }>["result"]): void =>
  t.host.post({ type: "source.addResult", requestId: sentOf(t, "source.add").at(-1)!.requestId, result });

afterEach(() => { document.body.innerHTML = ""; });

describe("kind filter and rows", () => {
  it("shows neither kinds nor icons while the collection holds only papers", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([paper("p", "papers", { description: "About it" })]);
    expect(t.container.querySelector<HTMLElement>(".kind-filter")!.hidden).toBe(true);
    expect(t.container.querySelector(".title-kind, .title-desc")).toBeNull();
  });

  it("counts the kinds, narrows to one and back, and shows the description as text", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([...mixed, repo("r2", { description: "<b>bold</b>" })]);
    const labels = [...t.container.querySelectorAll(".kind-btn")].map((b) => b.textContent);
    expect(labels).toEqual(["All5", "Papers1", "Repositories2", "Datasets1", "Web pages1"]);
    t.click('[data-kind="repo"]');
    expect(t.rowIds()).toEqual(["r", "r2"]);
    expect(t.container.querySelector('[data-kind="repo"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(t.container.querySelector(".title-desc")!.innerHTML).toBe("&lt;b&gt;bold&lt;/b&gt;");
    t.click('[data-kind="repo"]');
    expect(t.rowIds()).toHaveLength(5);
  });

  it("ignores a filter left over once only papers remain", () => {
    expect(deriveScope({ papers: [paper("p", "papers")], folder: "papers", pdfDirs: new Set(), query: "", kindFilter: "repo" }).shown).toHaveLength(1);
  });

  it("offers to clear a filter that leaves nothing", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot(mixed);
    t.lib.store.set({ kindFilter: "talk" });
    expect(t.container.textContent).toContain("No sources match");
  });
});

describe("Add menu", () => {
  it("offers every kind the host adds after the ways papers come in", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    t.click('[data-act="new"]');
    expect(menuLabels()).toEqual(["Add from Open Tab…", ...ADDABLE_SOURCE_KINDS.map((kind) => SOURCE_FORMS[kind].menu)]);
  });

  it("says where the other kinds are added on a host without them", () => {
    const t = mountForTest({}, BROWSER);
    t.snapshot([]);
    t.click('[data-act="new"]');
    expect(menuLabels()).toEqual(["Import by Identifier…", "Other kinds in LabShelf for VS Code"]);
  });
});

describe("add form", () => {
  it("asks for what is missing before it sends anything", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    openForm(t, "Repository…", { origin: "git@github.com:o/r" });
    submit();
    expect(form().textContent).toContain("Enter an address that starts with https://.");
    expect(sentOf(t, "source.add")).toEqual([]);
  });

  it("sends the form, shows progress, then selects the item once it is listed", async () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    openForm(t, "Repository…", { origin: "https://github.com/o/r", ref: "v1" });
    submit();
    expect(sentOf(t, "source.add")[0]).toMatchObject({ folder: "papers", form: { kind: "repo", origin: "https://github.com/o/r", ref: "v1" } });
    expect(form().querySelector(".ls-source-status")!.textContent).toBe("Fetching the repository…");
    answer(t, { status: "added", id: "r", title: "Repo", notices: ["A submodule was left out"] });
    expect(document.querySelector(".ls-source-form")).toBeNull();
    expect(toasts()).toContain("A submodule was left out");
    t.snapshot([repo("r")]);
    await tick();
    expect([...t.lib.store.get().selected]).toEqual(["r"]);
  });

  it("selects the item the library already has", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot(mixed);
    t.lib.store.set({ kindFilter: "repo" });
    openForm(t, "Web page…", { url: "https://example.org/a" });
    submit();
    answer(t, { status: "duplicate", id: "page" });
    expect([...t.lib.store.get().selected]).toEqual(["page"]);
    expect(t.rowIds()).toContain("page");
    expect(toasts()).toContain("Already in your sources");
    // One notice, whatever the aria-live region around it announces.
    expect([...document.querySelectorAll(".ls-toast")].filter((n) => n.textContent?.includes("Already in your sources"))).toHaveLength(1);
  });

  it("says in plain words why it failed and keeps what was typed", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    openForm(t, "Repository…", { origin: "https://github.com/o/r" });
    submit();
    answer(t, { status: "failed", code: "git-missing", error: "spawn git ENOENT" });
    expect(form().querySelector('[role="alert"]')!.textContent).toMatch(/Git is not installed/);
    expect(form().textContent).not.toContain("ENOENT");
    expect(form().querySelector<HTMLInputElement>('[id$="-origin"]')!.value).toBe("https://github.com/o/r");
    submit();
    expect(sentOf(t, "source.add")).toHaveLength(2);
  });

  it("Cancel stops the running add and a late answer changes nothing", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    openForm(t, "Web page…", { url: "https://example.org" });
    submit();
    const { requestId } = sentOf(t, "source.add")[0]!;
    [...form().querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click();
    expect(sentOf(t, "source.cancel")).toEqual([{ type: "source.cancel", requestId }]);
    answer(t, { status: "added", id: "x", title: "X", notices: [] });
    expect(toasts()).not.toContain("Added");
  });

  it("returns to the form when the file picker was closed", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    openForm(t, "Dataset…", { title: "D" });
    submit();
    answer(t, { status: "cancelled" });
    expect(form().querySelector<HTMLButtonElement>("button[type=submit]")!.disabled).toBe(false);
    expect(form().querySelector<HTMLElement>('[role="alert"]')!.hidden).toBe(true);
  });

  it.each([["45", 2700], ["45:30", 2730], ["1:05:30", 3930], ["1:75", undefined], ["x", undefined]])("reads the length %s", (duration, durationSeconds) => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([]);
    openForm(t, "Talk…", { title: "T", duration });
    submit();
    expect(sentOf(t, "source.add").map((m) => m.form)).toEqual(durationSeconds === undefined ? [] : [{ kind: "talk", title: "T", durationSeconds }]);
  });
});

describe("details by kind", () => {
  const show = (caps: LibraryUiCapabilities, id: string, items: PaperRecord[] = mixed): Mounted => {
    const t = mountForTest({}, caps);
    t.snapshot(items);
    t.lib.store.selectOnly(id);
    return t;
  };

  it("keeps the paper actions for papers", () => {
    expect(show(DESKTOP, "p").detail().querySelectorAll('[data-action="findPdf"], [data-action="askAuthor"]')).toHaveLength(2);
    for (const id of ["r", "page", "data"]) {
      const t = show(DESKTOP, id);
      expect(t.detail().querySelector('[data-action="findPdf"], [data-action="attachPdf"], [data-action="askAuthor"], [data-action="makeSearchable"]')).toBeNull();
      t.detail().querySelector<HTMLElement>(".head-more")!.click();
      expect(menuLabels()).not.toEqual(expect.arrayContaining(["Find PDF"]));
      expect(menuLabels()).not.toEqual(expect.arrayContaining(["Fetch Metadata Online"]));
    }
  });

  it("shows a repo's commit and versions, checks for updates and adds the new one", () => {
    const t = show(DESKTOP, "r", [repo("r"), repo("old", { source: { kind: "repo", origin: "https://github.com/o/mathlib.git", commit: "c".repeat(40), tag: "v3" } })]);
    expect(t.detail().querySelector(".kv-value .mono")!.textContent).toBe("aaaaaaa");
    expect(t.detail().querySelector(`[data-action="copyField"][data-text="${COMMIT}"]`)).not.toBeNull();
    expect(t.detail().querySelector('[data-action="openRelated"][data-id="old"]')!.textContent).toContain("v3");
    t.click('[data-action="checkUpdate"]', t.detail());
    expect(t.sent).toContainEqual({ type: "source.checkUpdate", id: "r" });
    expect(t.detail().textContent).toContain("Checking…");
    t.host.post({ type: "source.updateResult", id: "r", result: { status: "checked", commit: "d".repeat(40), tag: "v5", changed: true } });
    expect(t.detail().textContent).toContain("newer commit of main: v5, ddddddd");
    t.click('[data-action="addVersion"]', t.detail());
    expect(sentOf(t, "source.addVersion")).toHaveLength(1);
  });

  it("says in the browser where a repo's files are, and still shows its facts", () => {
    const t = show(BROWSER, "r");
    expect(t.detail().textContent).toContain("LabShelf for VS Code, on a computer with Git");
    expect(t.detail().textContent).toContain("MIT");
    expect(t.detail().querySelector('[data-action="checkUpdate"], [data-action="open"]')).toBeNull();
  });

  it("lists a dataset's files and what Verify found", () => {
    const t = show(DESKTOP, "data");
    expect(t.detail().textContent).toContain("2 columns:");
    expect([...t.detail().querySelectorAll(".source-column")].map((c) => c.textContent)).toEqual(["x", "y"]);
    expect(t.detail().textContent).toContain("Not stored, only its checksum");
    t.click('[data-action="verifyDataset"]', t.detail());
    t.host.post({ type: "source.verifyResult", id: "data", result: { status: "checked", files: [{ path: "a.csv", status: "changed" }, { path: "big.bin", status: "missing" }] } });
    expect(t.detail().textContent).toContain("1 changed, 1 not found on this computer, 0 unchanged.");
    t.click('[data-action="openSourceFile"]', t.detail());
    expect(t.sent).toContainEqual({ type: "source.open", id: "data", file: "a.csv" });
  });

  it("keeps a column name with a comma or quotes as one chip, quoted in the hover text", () => {
    const names = ["Smith, John", 'the "id"', "plain"];
    const t = show(DESKTOP, "data", [paper("data", "papers", { kind: "dataset", source: { kind: "dataset", files: [{ path: "a.csv", bytes: 5, sha256: SHA, columns: names, stored: true }] } })]);
    expect([...t.detail().querySelectorAll(".source-column")].map((c) => c.textContent)).toEqual(names);
    expect(t.detail().querySelector<HTMLElement>(".source-file-columns")!.title).toBe('"Smith, John", "the \\"id\\"", "plain"');
  });

  it("shows a book only the fields of a book, with no empty Abstract", () => {
    const book = paper("bk", "papers", { kind: "book", authors: ["Ada"], publisher: "MIT Press", edition: "2", isbn: "9780262033848", volume: "7" });
    const t = show(DESKTOP, "bk", [book]);
    const labels = (sec: string): (string | null)[] => [...t.detail().querySelectorAll(`[data-sec-body="${sec}"] .kv-label`)].map((e) => e.textContent);
    expect(labels("infoPublication")).toEqual(["Title", "Authors", "Publisher", "Edition", "Year"]);
    expect(labels("infoIds")).toEqual(["DOI", "ISBN", "Address", "Cite key"]);
    expect(t.detail().querySelector('[data-sec-body="abstract"]')).toBeNull();
    expect(t.detail().textContent).not.toMatch(/abstract/i);
    t.detail().querySelector<HTMLElement>('.kv-editable[data-field="edition"]')!.click();
    const input = t.detail().querySelector<HTMLInputElement>(".field-input")!;
    input.value = "3";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    // Only the edited field travels; the hidden volume stays in the record.
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "bk", fields: { edition: "3" } });
    expect(t.lib.store.get().papers.find((p) => p.id === "bk")).toMatchObject({ edition: "3", volume: "7" });
  });

  it.each(["repo", "dataset", "web", "talk", "transcript"] as const)("shows a %s only the fields that make sense for it", (kind) => {
    const item = paper("it", "papers", { kind, volume: "7", journal: "J", language: "en" });
    const t = show(DESKTOP, "it", [item]);
    const labels = (sec: string): (string | null)[] => [...t.detail().querySelectorAll(`[data-sec-body="${sec}"] .kv-label`)].map((e) => e.textContent);
    expect(labels("infoPublication")).toEqual(["Title", "Authors", "Year"]);
    expect(labels("infoIds")).toEqual(["Address", "Cite key"]);
    expect(t.detail().querySelector('[data-sec-body="infoOther"]')).toBeNull();
  });

  it("links only to web addresses", () => {
    const t = show(DESKTOP, "page");
    expect([...t.detail().querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain("https://example.org/a");
    const bad = show(DESKTOP, "x", [paper("x", "papers", { kind: "web", url: "javascript:alert(1)" })]);
    expect([...bad.detail().querySelectorAll("a")].filter((a) => /javascript/i.test(a.getAttribute("href") ?? ""))).toEqual([]);
    expect(bad.detail().textContent).toContain("missing or not valid");
  });

  it("edits the description of any kind and says who wrote it", () => {
    const t = show(DESKTOP, "r", [repo("r", { description: "Old", descriptionBy: "ai:model-x" })]);
    expect(t.detail().textContent).toContain("Generated by model-x");
    t.click('[data-action="editField"][data-field="description"]', t.detail());
    const input = t.detail().querySelector<HTMLTextAreaElement>(".field-input")!;
    input.value = "Mine";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "r", fields: { description: "Mine" } });
    expect(t.detail().textContent).toContain("Written by a person");
    expect(describeDescriptionAuthor({ description: "d", descriptionBy: "source" })).toBe("Taken from the source itself");
    expect(describeDescriptionAuthor({ description: "d" })).toBe("");
  });
});

describe("open by kind", () => {
  it("reads papers and books with a PDF in the reader and asks the host for the rest", () => {
    const t = mountForTest({}, DESKTOP);
    t.snapshot([...mixed, paper("b", "papers", { kind: "book" })], ["papers/p", "papers/b", "papers/r"]);
    for (const id of ["p", "b", "r"]) { t.lib.store.selectOnly(id); t.key("Enter"); }
    expect(t.sent.filter((m) => m.type === "paper.open" || m.type === "source.open")).toEqual([
      { type: "paper.open", id: "p" }, { type: "paper.open", id: "b" }, { type: "source.open", id: "r" },
    ]);
  });

  const menuFor = (t: Mounted, id: string): string[] => {
    t.lib.store.selectOnly(id);
    t.container.querySelector<HTMLElement>(".detail .head-more, .head-more")!.click();
    const labels = menuLabels();
    document.querySelector(".ls-menu")?.remove();
    return labels;
  };

  it("lets a book without a PDF get one, and a scanned book be made searchable", () => {
    const t = mountForTest({}, { ...DESKTOP, textLayer: true });
    const scan = { state: "missing" } as NonNullable<PaperRecord["textLayer"]>;
    t.snapshot([paper("b", "papers", { kind: "book" }), paper("scan", "papers", { kind: "book", textLayer: scan }), repo("r", { textLayer: scan })], ["papers/scan", "papers/r"]);
    expect(menuFor(t, "b")).toContain("Attach PDF…");
    expect(menuFor(t, "b")).not.toContain("Make Searchable (OCR)");
    expect(menuFor(t, "scan")).toContain("Make Searchable (OCR)");
    expect(menuFor(t, "scan")).not.toContain("Attach PDF…");
    expect(menuFor(t, "r")).not.toContain("Attach PDF…");
    expect(menuFor(t, "r")).not.toContain("Make Searchable (OCR)");
    t.lib.store.selectOnly("b");
    t.click('[data-action="attachPdf"]');
    expect(sentOf(t, "paper.attachPdf")).toEqual([{ type: "paper.attachPdf", id: "b" }]);
  });

  it("says why when this app cannot open it", () => {
    const t = mountForTest({}, BROWSER);
    t.snapshot(mixed);
    t.lib.store.selectOnly("r");
    t.key("Enter");
    expect(sentOf(t, "source.open")).toEqual([]);
    expect(toasts()).toContain("LabShelf for VS Code");
  });
});
