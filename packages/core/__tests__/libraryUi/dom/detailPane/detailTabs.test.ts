/**
 * @jest-environment jsdom
 */
// Tests the detail pane's tab bar, the Annotations tab and the Details tab's Attachments through the mounted library UI: count
// badges, the Highlights and Notes sections, remembering the chosen tab, the read-only note rows (a note's cells are never run
// from the pane), and the file rows shared with the list's tray.
import { renderTabBarHtml } from "../../../../src/libraryUi/dom/detailPane/detailTabs";
import { ALL_CAPABILITIES, mountForTest, paper } from "../mountHarness";

const CELLED = "Intro\n\n```{python}\n#| label: calc\nprint(1)\n```\n";
const notes = [
  { id: "n1", anchor: "", body: CELLED, created: "2026-10-01T00:00:00.000Z", author: "Ana" },
  { id: "n2", anchor: "", body: "   ", created: "2026-10-02T00:00:00.000Z", author: "Ana" },
];

const annotation = (id: string, type: string) => ({ id, type, color: "yellow", content: `${type} ${id}`, pageNumber: 1, createdAt: "2026-10-01T00:00:00.000Z" });
const ANNOTATIONS = [annotation("h1", "highlight"), annotation("s1", "note")];

function open(canRunCells: boolean, annotations: unknown[] = []) {
  const t = mountForTest({ detailTab: "annotations" }, ALL_CAPABILITIES);
  t.snapshot([paper("a", "papers")], ["papers/a"]);
  t.host.post({ type: "select", id: "a" });
  const usedIn = { projects: [], notes: [], spaces: [] };
  t.host.post({ type: "details", id: "a", details: { annotations, reading: null, pdf: null, notes, canRunCells, usedIn }, canRunCells } as never);
  return t;
}

const sectionCount = (t: ReturnType<typeof open>, sec: string) => t.detail().querySelector(`[data-sec="${sec}"] .sec-count`)?.textContent;

describe("renderTabBarHtml", () => {
  it("marks the active tab and shows a badge only where there is a count", () => {
    const root = document.createElement("div");
    root.innerHTML = renderTabBarHtml([{ id: "a", label: "A", badge: "2" }, { id: "b", label: "B" }], "b");
    const [a, b] = [...root.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(a!.querySelector(".tab-badge")?.textContent).toBe("2");
    expect(b!.querySelector(".tab-badge")).toBeNull();
    expect(a!.getAttribute("aria-selected")).toBe("false");
    expect(b!.getAttribute("aria-selected")).toBe("true");
  });
});

describe("Attachments section", () => {
  function details() {
    const t = mountForTest({ detailTab: "details" }, ALL_CAPABILITIES);
    t.snapshot([paper("a", "papers")], ["papers/a"]);
    t.host.post({ type: "select", id: "a" });
    return t;
  }
  const files = [
    { name: "paper.pdf", kind: "file", size: 10, modified: "2026-10-01T00:00:00.000Z" },
    { name: "data.csv", kind: "file", size: 5, modified: "2026-10-01T00:00:00.000Z" },
    { name: "metadata.yaml", kind: "file", size: 5, modified: "2026-10-01T00:00:00.000Z" },
  ];

  it("asks the host for the paper's files once", () => {
    const t = details();
    expect(t.sent.filter((m) => m.type === "paper.files")).toEqual([{ type: "paper.files", id: "a" }]);
  });

  it("lists the files the host reports, with their count, and no notes.qmd row before the file exists", () => {
    const t = details();
    t.host.post({ type: "files", id: "a", state: { status: "ready", files } } as never);
    const names = [...t.detail().querySelectorAll(".attach-files .file-row")].map((r) => r.getAttribute("data-name"));
    expect(names).toEqual(["paper.pdf", "data.csv"]);
    expect(t.detail().querySelector('[data-sec="attachments"] .sec-count')?.textContent).toBe("2");
  });

  it("opens a file from its row", () => {
    const t = details();
    t.host.post({ type: "files", id: "a", state: { status: "ready", files } } as never);
    t.click('.attach-files .file-row[data-name="data.csv"]', t.detail());
    t.click('.attach-files .file-row[data-name="paper.pdf"]', t.detail());
    expect(t.sent).toContainEqual({ type: "paper.openFile", id: "a", name: "data.csv" });
    expect(t.sent).toContainEqual({ type: "paper.open", id: "a" });
  });

  it("says No files when the paper has none", () => {
    const t = details();
    t.host.post({ type: "files", id: "a", state: { status: "ready", files: [] } } as never);
    expect(t.detail().querySelector('[data-sec-body="attachments"]')?.textContent).toBe("No files");
  });

  it("no longer repeats the PDF in the record sections", () => {
    const t = details();
    const labels = [...t.detail().querySelectorAll('[data-sec-body^="info"] .kv-label')].map((e) => e.textContent);
    expect(labels).not.toContain("PDF");
  });
});

describe("paper tabs", () => {
  it("lists Details, Annotations, Used in and Related, with no Notes tab", () => {
    const t = open(true);
    expect([...t.detail().querySelectorAll(".detail-tab")].map((e) => e.getAttribute("data-tab"))).toEqual(["details", "annotations", "usedIn", "related"]);
  });

  it("counts the annotations and the non-empty notes together in the Annotations badge", () => {
    const t = open(true, ANNOTATIONS);
    expect(t.detail().querySelector('[data-tab="annotations"] .tab-badge')?.textContent).toBe("3");
  });

  it("shows Highlights and Notes as sections with their own counts, a row per non-empty note", () => {
    const t = open(true, ANNOTATIONS);
    expect(sectionCount(t, "annHighlights")).toBe("2");
    expect(sectionCount(t, "annNotes")).toBe("1");
    expect(t.detail().querySelectorAll(".note-row")).toHaveLength(1);
    expect(t.detail().querySelector('[data-sec-body="annHighlights"] .ann-card.is-note')).not.toBeNull();
  });

  it("does not repeat the PDF's sticky notes under Notes in the PDF", () => {
    const t = open(true, ANNOTATIONS);
    expect(t.detail().textContent).not.toContain("Notes in the PDF");
    expect(t.detail().querySelectorAll(".ann-card.is-note")).toHaveLength(1);
  });

  it("keeps the Notes section and an Open PDF line when there are no annotations", () => {
    const t = open(true);
    expect(t.detail().querySelector('[data-sec-body="annHighlights"] .ann-empty')).not.toBeNull();
    expect(t.detail().querySelector('[data-sec-body="annNotes"] .note-new')).not.toBeNull();
  });

  it("remembers the tab the user picks", () => {
    const t = open(true);
    t.click('[data-tab="details"]', t.detail());
    expect(t.saved).toContainEqual({ detailTab: "details" });
  });

  it("shows a note with cells as a read-only row with no editor, Run button or note bar, even when the host can run cells", () => {
    const t = open(true);
    const row = t.detail().querySelector(".note-row")!;
    expect(row.querySelector(".note-row-title")?.textContent).toBe("Intro");
    expect(t.detail().querySelector(".ProseMirror, [contenteditable], textarea, .qmd-note-bar")).toBeNull();
    expect([...t.detail().querySelectorAll("button")].some((b) => /run|cancel|restart/i.test(`${b.textContent} ${b.getAttribute("aria-label")}`))).toBe(false);
    expect(t.sent.some((m) => String(m.type).startsWith("paper.runCell"))).toBe(false);
  });
});
