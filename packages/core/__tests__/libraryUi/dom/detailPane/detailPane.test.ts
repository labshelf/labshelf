/**
 * @jest-environment jsdom
 */
// Tests the detail pane through the mounted library UI: head, host data, Used in, tabs, multi-selection, and the read-only note list.
import type { Annotation } from "@labshelf/core";
import { ALL_CAPABILITIES, mountForTest, paper } from "../mountHarness";

const library = [
  paper("a", "papers", {
    title: "Attention", authors: ["Ashish Vaswani", "Noam Shazeer"], year: 2017, journal: "NeurIPS", tags: ["nlp"],
    doi: "10.1/x", summary: "Transformers.",
  }),
  paper("b", "papers/B", { title: "Follow-up", authors: ["Vaswani, A."], year: 2019, tags: ["NLP"] }),
];

function annotation(id: string, page: number, content: string, type: Annotation["type"] = "highlight"): Annotation {
  return { id, paperId: "a", type, pageNumber: page, content, color: "yellow", createdAt: "2024-01-01T00:00:00Z", updatedAt: "2024-01-01T00:00:00Z" };
}

function showA(prefs = {}) {
  const t = mountForTest(prefs, ALL_CAPABILITIES);
  t.snapshot(library, ["papers/a"], [{ name: "B", path: "papers/B", children: [] }], { a: { annotations: 2, lastPage: 4 } });
  t.host.post({ type: "select", id: "a" });
  return t;
}

describe("detail pane head", () => {
  it("continues at the last page and searches an author by family name", () => {
    const t = showA();
    expect(t.detail().querySelector(".open-btn")?.textContent).toBe("Continue · p. 4");
    t.click('[data-action="searchAuthor"]', t.detail());
    expect(t.lib.store.get().query).toBe("author:vaswani");
  });

  it("removes a tag with its x and keeps the others", () => {
    const t = showA();
    t.click('[data-action="removeTag"][data-tag="nlp"]', t.detail());
    expect(t.sent).toContainEqual({ type: "paper.setTags", ids: ["a"], add: [], remove: ["nlp"] });
  });
});

describe("detail data from the host", () => {
  it("asks for a paper's details when it is shown, and again when its sidecar changes", () => {
    const t = showA();
    expect(t.sent.filter((m) => m.type === "paper.details")).toEqual([{ type: "paper.details", id: "a" }]);
    const highlight = { id: "h1", type: "highlight", color: "yellow", content: "x", pageNumber: 1, createdAt: "2026-10-01T00:00:00.000Z" };
    t.host.post({ type: "details", id: "a", details: { annotations: [highlight], reading: null, pdf: { size: 2_500_000, relPath: "a/paper.pdf" } } } as never);
    expect(t.detail().querySelector('[data-tab="annotations"] .tab-badge')?.textContent).toBe("1");
    t.host.post({ type: "sidecarChanged", id: "a" });
    expect(t.sent.filter((m) => m.type === "paper.details")).toHaveLength(2);
  });
});

describe("used in", () => {
  const none = { projects: [], notes: [], spaces: [] };

  it("lists the projects citing the paper and opens the source at the line", () => {
    const t = showA({ detailTab: "usedIn" });
    const projects = [{ project: "thesis", file: "ch/related.tex", line: 11, section: "Related work" }];
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, usedIn: { ...none, projects } } });
    const row = t.detail().querySelector<HTMLElement>('[data-action="openSource"]')!;
    expect(row.textContent).toContain("thesis");
    expect(row.textContent).toContain("Related work");
    expect(row.textContent).toContain("ch/related.tex:12");
    t.click('[data-action="openSource"]', t.detail());
    expect(t.sent).toContainEqual({ type: "project.openSource", project: "thesis", file: "ch/related.tex", line: 11 });
  });

  it("lists notes and Spaces in their groups and opens them", () => {
    const t = showA({ detailTab: "usedIn" });
    const notes = [{ ref: { kind: "project" as const, id: "thesis", file: "notes/ideas.qmd" }, title: "Ideas", place: "thesis", links: 2 }];
    const spaces = [{ id: "geo", name: "Geometry", folders: ["Reading"], desk: true, reading: [], archived: false }];
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, usedIn: { ...none, notes, spaces } } });
    const labels = [...t.detail().querySelectorAll(".sec-title")].map((e) => e.textContent);
    expect(labels).toEqual(["Notes", "Spaces"]);
    expect(t.detail().querySelector('[data-action="openNote"]')?.textContent).toContain("2 links");
    expect(t.detail().querySelector('[data-action="openSpace"]')?.textContent).toContain("Reading · On the desk");
    t.click('[data-action="openNote"]', t.detail());
    expect(t.sent).toContainEqual({ type: "note.open", ref: { kind: "project", id: "thesis", file: "notes/ideas.qmd" } });
    t.click('[data-action="openSpace"]', t.detail());
    expect(t.sent).toContainEqual({ type: "space.open", id: "geo" });
  });

  it("folds a long group behind Show all", () => {
    const t = showA({ detailTab: "usedIn" });
    const spaces = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, name: `Space ${i}`, folders: [], desk: false, reading: [], archived: false }));
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, usedIn: { ...none, spaces } } });
    expect(t.detail().querySelectorAll('[data-action="openSpace"]')).toHaveLength(5);
    t.click('[data-action="toggleUses"]', t.detail());
    expect(t.detail().querySelectorAll('[data-action="openSpace"]')).toHaveLength(7);
  });

  it("sits between Annotations and Related with its count, and says when nothing uses the paper", () => {
    const t = showA({ detailTab: "usedIn" });
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, usedIn: none } });
    expect([...t.detail().querySelectorAll(".detail-tab")].map((e) => e.getAttribute("data-tab"))).toEqual(["details", "annotations", "usedIn", "related"]);
    expect(t.detail().textContent).toContain("Not used anywhere yet.");
    const spaces = [{ id: "geo", name: "Geometry", folders: [], desk: false, reading: [], archived: false }];
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, usedIn: { ...none, spaces } } });
    expect(t.detail().querySelector('[data-tab="usedIn"] .tab-badge')?.textContent).toBe("1");
  });

  it("has no Used in tab where the host does not report uses", () => {
    const t = showA();
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null } });
    expect(t.detail().querySelector('[data-tab="usedIn"]')).toBeNull();
  });
});

describe("detail tabs", () => {
  it("lists annotations by page and copies them as the core Markdown", () => {
    const t = showA({ detailTab: "annotations" });
    t.host.post({ type: "details", id: "a", details: { annotations: [annotation("2", 5, "later"), annotation("1", 2, "first")], reading: null, pdf: null } });
    expect([...t.detail().querySelectorAll(".ann-page")].map((e) => e.textContent)).toEqual(["Page 2", "Page 5"]);
    t.click('[data-action="copyAnnotations"]', t.detail());
    const copy = t.sent.at(-1) as { text: string; label: string };
    expect(copy.label).toBe("2 annotations");
    expect(copy.text).toContain("Vaswani & Shazeer, 2017 · `@key-a`");
    expect(copy.text).toContain("## Page 2\n\n> first");
    t.click('.ann-card[data-page="5"]', t.detail());
    expect(t.sent.at(-1)).toEqual({ type: "paper.open", id: "a", page: 5 });
  });

  it("lists the notes read-only, each with its title, excerpt and date, and opens them in the notes editor", () => {
    const t = showA({ detailTab: "annotations" });
    const notes = [{ id: "n1", anchor: "", body: "## Proof strategy\nSeparate the majorant.", created: "2026-10-28T12:00:00Z", author: "" }];
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, notes } });
    const row = t.detail().querySelector(".note-row")!;
    expect(row.querySelector(".note-row-title")?.textContent).toBe("Proof strategy");
    expect(row.querySelector(".note-row-excerpt")?.textContent).toBe("Separate the majorant.");
    expect(row.querySelector(".note-row-date")?.textContent).toBe("Oct 28");
    expect(t.detail().querySelector(".ProseMirror, [contenteditable], textarea")).toBeNull();
    expect(t.detail().querySelector('[data-tab="annotations"] .tab-badge')?.textContent).toBe("1");
    t.click(".note-row", t.detail());
    expect(t.sent.at(-1)).toEqual({ type: "paper.openNotes", id: "a" });
    t.click(".note-new", t.detail());
    expect(t.sent.at(-1)).toEqual({ type: "paper.openNotes", id: "a" });
  });

  it("offers New note when the host serves notes, and only a muted line without them", () => {
    const t = showA({ detailTab: "annotations" });
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null, notes: [] } });
    expect(t.detail().querySelector(".note-new")).not.toBeNull();
    t.host.post({ type: "details", id: "a", details: { annotations: [], reading: null, pdf: null } });
    expect(t.detail().querySelector(".note-new")).toBeNull();
    expect(t.detail().textContent).toContain("No notes.");
  });

  it("finds related papers by the same author and shared tags across folders, and reveals one", () => {
    const t = showA({ detailTab: "related" });
    expect(t.sent).toContainEqual({ type: "paper.similar", id: "a" });
    t.host.post({ type: "similar", id: "a", items: [] });
    const titles = [...t.detail().querySelectorAll(".sec-title")].map((e) => e.textContent);
    expect(titles).toEqual(["Same authors", "Shared tags & keywords"]);
    t.click('.rel-row[data-id="b"]', t.detail());
    expect(t.lib.store.get().folder).toBe("papers");
    expect([...t.lib.store.get().selected]).toEqual(["b"]);
    t.lib.store.openFolder("papers/B");
    t.lib.store.selectOnly("b");
    t.click('.rel-row[data-id="a"]', t.detail());
    expect(t.lib.store.get().folder).toBe("papers");
    expect([...t.lib.store.get().selected]).toEqual(["a"]);
  });
});

describe("multi-selection", () => {
  it("shows the common tags and the selected papers", () => {
    const t = showA();
    t.lib.store.set({ selected: new Set(["a", "b"]) });
    expect(t.detail().querySelector(".detail-title")?.textContent).toBe("2 sources selected");
    expect([...t.detail().querySelectorAll(".tag-name")].map((e) => e.textContent)).toEqual(["nlp"]);
    expect(t.detail().querySelectorAll(".sel-list .rel-row")).toHaveLength(2);
  });

  it("labels the status button Status when the selected papers differ, and with the shared status when they agree", () => {
    const t = mountForTest({}, ALL_CAPABILITIES);
    const mixed = [paper("a", "papers", { status: "reading" }), paper("b", "papers", { status: "done" })];
    t.snapshot(mixed, ["papers/a"], [], {});
    t.lib.store.set({ selected: new Set(["a", "b"]) });
    expect(t.detail().querySelector(".status-btn")?.textContent).toContain("Status");
    t.snapshot([paper("a", "papers", { status: "done" }), paper("b", "papers", { status: "done" })], ["papers/a"], [], {});
    t.lib.store.set({ selected: new Set(["a", "b"]) });
    expect(t.detail().querySelector(".status-btn")?.textContent).toContain("Done");
  });
});

