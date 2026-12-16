/**
 * @jest-environment jsdom
 */
// Tests the Details tab's editable record: empty rows, inline editing, saving, cancelling and the checks on DOI and cite key.
import { ALL_CAPABILITIES, mountForTest, paper } from "../mountHarness";
import { receiveCiteKeyUses } from "../../../../src/libraryUi/dom/detailPane/fieldEditor";

const library = [
  paper("a", "papers", { title: "Attention", authors: ["Ashish Vaswani"], year: 2017, doi: "10.1/x", summary: "Transformers." }),
  paper("b", "papers", { title: "Other", citeKey: "taken2020" }),
];

function show(caps = { ...ALL_CAPABILITIES, editFields: true }, extra = {}) {
  const t = mountForTest({ detailTab: "details" }, caps, extra);
  t.snapshot(library, ["papers/a", "papers/b"], [], {});
  t.host.post({ type: "select", id: "a" });
  return t;
}

function row(t: ReturnType<typeof show>, field: string): HTMLElement | null {
  return t.detail().querySelector<HTMLElement>(`.kv-editable[data-field="${field}"]`);
}

function input(t: ReturnType<typeof show>): HTMLInputElement {
  return t.detail().querySelector<HTMLInputElement>(".field-input")!;
}

function type(t: ReturnType<typeof show>, value: string, key = "Enter"): void {
  const field = input(t);
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

describe("the editable record", () => {
  it("shows every field in its group, the empty ones as a dash", () => {
    const t = show();
    const labels = (sec: string) => [...t.detail().querySelectorAll(`[data-sec-body="${sec}"] .kv-label`)].map((e) => e.textContent);
    expect(labels("infoPublication")).toEqual(["Title", "Authors", "Publication", "Publisher", "Year", "Volume", "Issue", "Pages"]);
    expect(labels("infoIds")).toEqual(["DOI", "URL", "ISSN", "Cite key"]);
    expect(labels("infoOther")).toEqual(expect.arrayContaining(["Language", "Keywords"]));
    expect(row(t, "publisher")?.textContent).toBe("—");
  });

  it("edits a value on click and sends paper.setFields on Enter, showing it at once", () => {
    const t = show();
    row(t, "publisher")!.click();
    type(t, "  Springer ");
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { publisher: "Springer" } });
    expect(t.detail().querySelector(".field-input")).toBeNull();
    expect(row(t, "publisher")?.textContent).toBe("Springer");
  });

  it("opens the editor with Enter on a focused value", () => {
    const t = show();
    row(t, "volume")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(input(t)?.dataset["field"]).toBe("volume");
  });

  it("cancels with Escape and sends nothing", () => {
    const t = show();
    row(t, "pages")!.click();
    type(t, "1-10", "Escape");
    expect(t.sent.some((m) => m.type === "paper.setFields")).toBe(false);
    expect(row(t, "pages")?.textContent).toBe("—");
  });

  it("removes a field saved empty and reads the year as a number", () => {
    const t = show();
    row(t, "year")!.click();
    type(t, "");
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { year: null } });
    row(t, "year")!.click();
    type(t, "1999");
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { year: 1999 } });
  });

  it("normalises a DOI and keeps an invalid one in the editor with an error", () => {
    const t = show();
    t.click('[data-action="editField"][data-field="doi"]', t.detail());
    type(t, "not a doi");
    expect(t.detail().querySelector(".field-error")?.textContent).toMatch(/not a DOI/);
    expect(t.sent.some((m) => m.type === "paper.setFields")).toBe(false);
    type(t, "https://doi.org/10.1234/ABC.5.");
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { doi: "10.1234/ABC.5" } });
  });

  it("refuses a cite key another paper uses", () => {
    const t = show();
    row(t, "citeKey")!.click();
    type(t, "Taken2020");
    expect(t.detail().querySelector(".field-error")?.textContent).toMatch(/Another source/);
    expect(t.sent.some((m) => m.type === "paper.setFields")).toBe(false);
  });

  it("asks the host how many uses the cite key has, and sends updateReferences when the user picks Update all", async () => {
    const t = show();
    row(t, "citeKey")!.click();
    type(t, "vaswani2017");
    expect(t.sent).toContainEqual({ type: "paper.citeKeyUses", id: "a" });
    receiveCiteKeyUses({ type: "citeKeyUses", id: "a", citations: 2, files: 1, notes: 1 });
    await new Promise((r) => setTimeout(r, 0));
    const update = [...document.querySelectorAll("button")].find((b) => b.textContent === "Update all");
    expect(update).toBeDefined();
    expect(document.body.textContent).toContain("2 citations in 1 file and 1 note");
    update!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { citeKey: "vaswani2017" }, updateReferences: true });
  });

  it("changes a cite key nothing uses at once, without updating references", async () => {
    const t = show();
    row(t, "citeKey")!.click();
    type(t, "vaswani2017");
    receiveCiteKeyUses({ type: "citeKeyUses", id: "a", citations: 0, files: 0, notes: 0 });
    await new Promise((r) => setTimeout(r, 0));
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { citeKey: "vaswani2017" } });
  });

  it("edits the abstract in a text box", () => {
    const t = show();
    t.detail().querySelector<HTMLElement>('.detail-abstract[data-action="editField"]')!.click();
    expect(input(t).tagName).toBe("TEXTAREA");
    type(t, "A new abstract.");
    expect(t.sent).toContainEqual({ type: "paper.setFields", id: "a", fields: { summary: "A new abstract." } });
  });

  it("only shows the values in a read-only pane or without the capability", () => {
    expect(row(show(ALL_CAPABILITIES), "publisher")).toBeNull();
    const t = show({ ...ALL_CAPABILITIES, editFields: true }, { readOnly: true });
    expect(row(t, "publisher")).toBeNull();
    expect(t.detail().querySelector('[data-sec-body="infoPublication"]')?.textContent).toContain("—");
  });
});
