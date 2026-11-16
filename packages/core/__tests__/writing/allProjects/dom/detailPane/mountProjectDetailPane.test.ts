/**
 * @jest-environment jsdom
 */
// Tests the project detail pane: its empty, loading and error states, tab and fold memory across updates, the bibliography filter, and the actions it posts.
import { mountProjectPane } from "../../../../../src/writing/allProjects/dom/projectDetailPane";
import type { AllProjectsToHost } from "../../../../../src/writing/allProjects/protocol";
import { detail, row, NOW } from "./fixtures";
import { renderProjectPaneHeadHtml } from "../../../../../src/writing/allProjects/dom/projectDetailPane";

function mount() {
  document.body.innerHTML = "";
  const slot = document.createElement("aside");
  document.body.append(slot);
  const sent: AllProjectsToHost[] = [];
  const post = (m: AllProjectsToHost): void => { sent.push(m); };
  const libraryPapers = jest.fn(async (_id: string) => [{ key: "lecun98", title: "Gradient-based learning", authors: "LeCun et al.", year: "1998" }]);
  const pane = mountProjectPane(slot, { post, libraryPapers, menu: () => ({ rows: [row], commands: [], post }) });
  const show = (d: typeof detail | null = detail, error?: string): void => pane.update({ row, detail: d ?? undefined, error, openLabel: "Open in VS Code" });
  return { slot, sent, pane, show, libraryPapers };
}
type T = ReturnType<typeof mount>;
const click = (t: T, selector: string): void => t.slot.querySelector<HTMLElement>(selector)!.click();
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const quickInput = (): HTMLInputElement => document.querySelector<HTMLInputElement>(".ls-quick input")!;
const pressOn = (el: Element, key: string): void => { el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); };
const submit = async (value: string): Promise<void> => { const input = quickInput(); input.value = value; pressOn(input, "Enter"); await tick(); };

describe("states", () => {
  it("asks for a selection when no row is selected", () => {
    const t = mount();
    expect(t.slot.querySelector(".muted-note")?.textContent).toBe("Select a project to see its details.");
    t.pane.update({ row: undefined, detail: undefined, error: undefined, openLabel: "Open" });
    expect(t.slot.querySelector(".detail-head")).toBeNull();
  });

  it("shows the head and tabs with a loading body while the detail is on its way", () => {
    const t = mount();
    t.show(null);
    expect(t.slot.querySelector(".detail-title")?.textContent).toBe("Attention <is> all");
    expect(t.slot.querySelector(".open-btn")?.textContent).toContain("Open in VS Code");
    expect(t.slot.querySelectorAll('.detail-tabs [data-action="tab"]')).toHaveLength(2);
    expect(t.slot.querySelector(".tab-body .pane-loading")).not.toBeNull();
  });

  it("shows a detail error muted in place of the tab body", () => {
    const t = mount();
    t.show(null, "No such project");
    expect(t.slot.querySelector(".detail-title")).not.toBeNull();
    expect(t.slot.querySelector(".tab-body .muted-note")?.textContent).toBe("No such project");
    expect(t.slot.querySelector(".pane-loading")).toBeNull();
  });
});

describe("tabs and folds", () => {
  it("switches the body on a tab click and keeps the tab across an update", () => {
    const t = mount();
    t.show();
    expect(t.slot.querySelector(".tab-body .detail-section")).not.toBeNull();
    click(t, '[data-action="tab"][data-tab="bibliography"]');
    expect(t.slot.querySelector(".tab-body .ls-cite-list")).not.toBeNull();
    expect(t.slot.querySelector(".tab-body .detail-section")).toBeNull();
    t.show();
    expect(t.slot.querySelector(".tab-body .ls-cite-list")).not.toBeNull();
  });

  it("filters the bibliography as the user types, keeping the input and its focus", () => {
    const t = mount();
    t.show();
    click(t, '[data-action="tab"][data-tab="bibliography"]');
    const input = t.slot.querySelector<HTMLInputElement>(".bib-search")!;
    input.focus();
    input.value = "knuth";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(t.slot.querySelector(".bib-search")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect([...t.slot.querySelectorAll(".bib-row")].map((r) => r.getAttribute("data-key"))).toEqual(["knuth84"]);
    t.show();
    expect(t.slot.querySelector<HTMLInputElement>(".bib-search")?.value).toBe("knuth");
    expect(document.activeElement).toBe(t.slot.querySelector(".bib-search"));
  });

  it("folds a section on click and keeps the fold across an update", () => {
    const t = mount();
    t.show();
    const head = t.slot.querySelector<HTMLElement>('.sec-head[aria-expanded="true"]')!;
    const sec = head.dataset["sec"]!;
    head.click();
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(t.slot.querySelector(`[data-sec-body="${sec}"]`)?.classList.contains("hidden")).toBe(true);
    t.show();
    expect(t.slot.querySelector(`.sec-head[data-sec="${sec}"]`)?.getAttribute("aria-expanded")).toBe("false");
    expect(t.slot.querySelector(`[data-sec-body="${sec}"]`)?.classList.contains("hidden")).toBe(true);
  });

  it("folds a section with Enter on its head", () => {
    const t = mount();
    t.show();
    const head = t.slot.querySelector<HTMLElement>('.sec-head[data-sec="outline"]')!;
    pressOn(head, "Enter");
    expect(head.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("actions", () => {
  it.each(["open", "openLog"] as const)("posts %s with the project id", (type) => {
    const t = mount();
    t.show();
    click(t, `[data-action="${type}"]`);
    expect(t.sent).toEqual([{ type, id: row.id }]);
  });

  it("opens an outline heading at its file and line", () => {
    const t = mount();
    t.show();
    click(t, '.outline-row[data-line="6"]');
    expect(t.sent).toEqual([{ type: "openFile", id: row.id, path: "sections/intro.tex", line: 6 }]);
  });

  it("switches to the Bibliography tab from the missing keys line", () => {
    const t = mount();
    t.show();
    click(t, '.attention-item [data-action="tab"]');
    expect(t.slot.querySelector(".bib-search")).not.toBeNull();
  });

  it("copies the cite in the project's format and says so", async () => {
    const writeText = jest.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const t = mount();
    t.show();
    click(t, '[data-action="tab"][data-tab="bibliography"]');
    click(t, '.bib-row[data-key="knuth84"] [data-action="copyCite"]');
    click(t, '.bib-row[data-key="knuth84"] [data-action="copyBibtex"]');
    await tick();
    expect(writeText.mock.calls.map(([text]) => text)).toEqual(["\\cite{knuth84}", detail.bibEntries[0]!.bibtex]);
    expect(document.querySelector(".ls-toasts")?.textContent).toContain("Copied \\cite{knuth84}");
    t.pane.update({ row: { ...row, format: "typst" }, detail, error: undefined, openLabel: "Open" });
    click(t, '.bib-row[data-key="knuth84"] [data-action="copyCite"]');
    await tick();
    expect(writeText).toHaveBeenLastCalledWith("@knuth84");
  });

  it("adds a library paper picked from the host's list", async () => {
    const t = mount();
    t.show();
    click(t, '[data-action="tab"][data-tab="bibliography"]');
    click(t, '[data-action="addPaper"]');
    await tick();
    expect(t.libraryPapers).toHaveBeenCalledWith(row.id);
    pressOn(quickInput(), "Enter");
    await tick();
    expect(t.sent).toEqual([{ type: "addPaper", id: row.id, key: "lecun98" }]);
  });

  it("says so when every library paper is already in the bibliography", async () => {
    const t = mount();
    t.libraryPapers.mockResolvedValueOnce([]);
    t.show();
    click(t, '[data-action="tab"][data-tab="bibliography"]');
    click(t, '[data-action="addPaper"]');
    await tick();
    expect(document.querySelector(".ls-quick")).toBeNull();
    expect(document.querySelector(".ls-toasts")?.textContent).toContain("Every library paper is already in this project's bibliography.");
  });

  it("edits the venue then the deadline and posts setTarget", async () => {
    const t = mount();
    t.show();
    click(t, '[data-action="editTarget"]');
    expect(quickInput().value).toBe("ICLR 2027");
    await submit("NeurIPS 2027");
    expect(quickInput().value).toBe("2026-11-27");
    await submit("2027-05-15");
    expect(t.sent).toEqual([{ type: "setTarget", id: row.id, venue: "NeurIPS 2027", deadline: "2027-05-15" }]);
    expect(document.querySelector(".ls-quick")).toBeNull();
  });

  it("clears the target when both boxes are left empty", async () => {
    const t = mount();
    t.show();
    click(t, '[data-action="editTarget"]');
    await submit("");
    await submit("");
    expect(t.sent).toEqual([{ type: "setTarget", id: row.id }]);
  });

  it("keeps the deadline box open on a malformed or impossible date", async () => {
    const t = mount();
    t.show();
    click(t, '[data-action="editTarget"]');
    await submit("ICLR 2027");
    await submit("15/05/2027");
    expect(quickInput().getAttribute("aria-invalid")).toBe("true");
    await submit("2027-13-45");
    expect(quickInput().getAttribute("aria-invalid")).toBe("true");
    expect(t.sent).toEqual([]);
  });

  it("posts nothing when the deadline box is cancelled", async () => {
    const t = mount();
    t.show();
    click(t, '[data-action="editTarget"]');
    await submit("ICLR 2027");
    pressOn(quickInput(), "Escape");
    await tick();
    expect(document.querySelector(".ls-quick")).toBeNull();
    expect(t.sent).toEqual([]);
  });
});

const render = (html: string): HTMLElement => { const el = document.createElement("div"); el.innerHTML = html; return el; };

describe("renderProjectPaneHeadHtml", () => {
  const head = render(renderProjectPaneHeadHtml(row, detail, { openLabel: "Open in VS Code", now: NOW }));

  it("escapes the title and shows the meta line", () => {
    expect(head.querySelector(".detail-title")?.textContent).toBe("Attention <is> all");
    expect(head.innerHTML).not.toContain("<is>");
    expect(head.querySelector(".detail-meta")?.textContent).toBe("LaTeX · main.tex · xelatex · 8 pages · 5,120 words · modified 2 h ago");
    expect(head.querySelector(".detail-meta")?.getAttribute("title")).toBe("/lib/projects/attn");
  });

  it("offers the more menu, the open button with the host's label and Preview", () => {
    expect(head.querySelector(".head-more [data-action=more]")).not.toBeNull();
    expect(head.querySelector(".detail-toolbar .open-btn[data-action=open]")?.textContent).toBe("Open in VS Code");
    expect(head.querySelector(".detail-toolbar [data-action=preview]")?.textContent).toBe("Preview");
  });

  it("shows the build dot with its status and the target with the days left", () => {
    const status = head.querySelector(".detail-status-row")!;
    expect(status.querySelector(".ls-build-dot")?.className).toContain("b-warnings");
    expect(status.textContent).toContain("2 warnings");
    expect(status.querySelector("svg")).not.toBeNull();
    expect(status.textContent).toContain("ICLR 2027 · 41 d");
  });

  it("reads the status from the row before the detail arrives and drops the target without a venue or deadline", () => {
    const bare = render(renderProjectPaneHeadHtml({ id: "x", title: "t", place: "projects", build: { state: "failed" } }, undefined, { openLabel: "Open", now: NOW }));
    expect(bare.querySelector(".detail-status-row svg")).toBeNull();
    expect(bare.querySelector(".detail-status-row")?.textContent).toBe("Build failed");
  });

  it.each(["ok", "earlier"] as const)("hides the build chip when the build is %s", (state) => {
    const quiet = render(renderProjectPaneHeadHtml({ id: "x", title: "t", place: "projects", build: { state } }, undefined, { openLabel: "Open", now: NOW }));
    expect(quiet.querySelector(".status-build")).toBeNull();
    expect(quiet.querySelector(".detail-status-row")).toBeNull();
  });
});
