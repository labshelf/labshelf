/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Pins the notes of the source viewer: adding one to the selected lines, the marks beside the code, the differing-text warning, editing and deleting.
import { LEAN, mountViewer, note } from "./viewerHarness";

let h: ReturnType<typeof mountViewer>;
beforeEach(() => { h = mountViewer(); h.source({ startPath: "PFR/Main.lean" }); h.answer(LEAN); });
afterEach(() => { h.viewer.dispose(); document.body.innerHTML = ""; });

const type = (text: string): void => {
  const form = h.query(".sv-note-editor");
  const toggle = form.querySelector<HTMLElement>(".qmd-editor-toggle")!;
  toggle.click();
  const area = form.querySelector<HTMLTextAreaElement>(".qmd-editor-source")!;
  area.value = text;
  area.dispatchEvent(new Event("input", { bubbles: true }));
};
const save = (): void => h.query(".sv-note-editor .ls-btn-primary").click();

it("adds a note to the selected lines and keeps the draft when saving fails", () => {
  const add = h.query<HTMLButtonElement>(".sv-add-note");
  expect(add.disabled).toBe(true);
  h.select(3, 4);
  expect(h.query(".sv-lines").textContent).toBe("Lines 3–4");
  add.click();
  save();
  expect(h.all("note.add")).toHaveLength(0);
  type("Why is this true?");
  save();
  expect(h.last("note.add")).toMatchObject({ path: "PFR/Main.lean", lines: { start: 3, end: 4 }, body: "Why is this true?" });
  h.receive({ type: "failed", requestId: h.last("note.add").requestId, error: "Read-only folder." });
  expect(h.query(".sv-note-editor").textContent).toContain("Read-only folder.");
  save();
  h.receive({ type: "done", requestId: h.last("note.add").requestId });
  expect(document.querySelector(".sv-note-editor")).toBeNull();
  expect(document.activeElement).toBe(h.code().contentDOM);
});

it("selects whole lines from the line numbers, not the line after them", () => {
  h.code().dispatch({ selection: { anchor: 0, head: h.code().state.doc.line(2).from } });
  h.query(".sv-copy-citation").click();
  expect(h.last("citation.copy").lines).toEqual({ start: 1, end: 1 });
});

it("marks lines with notes and goes from the mark to the note and back", () => {
  h.receive({ type: "notes", notes: [note("n1"), note("n2", { attached: false }), note("n3", { path: "docs/guide.md" })] });
  const mark = h.query(".sv-note-mark");
  expect(mark.title).toBe("2 notes, written on a different text");
  mark.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect((document.activeElement as HTMLElement).dataset.note).toBe("n1");
  h.query('[data-note=n1] .sv-note-place').click();
  expect(h.query(".sv-lines").textContent).toBe("Lines 3–4");
  expect(document.activeElement).toBe(h.code().contentDOM);
});

it("goes to a note's lines from a click on its body, but not from an edit or a selection", () => {
  h.receive({ type: "notes", notes: [note("n1")] });
  const card = h.query(".sv-note[data-note=n1]");
  const lines = (): string => h.query(".sv-lines").textContent ?? "";
  expect(card.querySelectorAll("[tabindex]:not([tabindex='-1'])")).toHaveLength(0);

  h.select(1, 1);
  const selection = jest.spyOn(window, "getSelection").mockReturnValue({ toString: () => "picked" } as Selection);
  card.querySelector<HTMLElement>(".sv-note-body")!.click();
  selection.mockRestore();
  expect(lines()).toBe("Line 1");

  card.querySelector<HTMLElement>(".sv-note-body")!.click();
  expect(lines()).toBe("Lines 3–4");

  h.select(1, 1);
  card.querySelector<HTMLElement>('[aria-label="Edit note"]')!.click();
  card.querySelector<HTMLElement>(".sv-note-editor")!.click();
  card.click();
  expect(lines()).toBe("Line 1");
});

it("says when the text under a note differs, and lists every file's notes", () => {
  h.receive({ type: "notes", notes: [note("n1"), note("n2", { attached: false }), note("n3", { path: "docs/guide.md" })] });
  expect(h.query(".sv-note[data-note=n2]").textContent).toContain("The text under this note differs from the one it was written on");
  expect(h.query(".sv-note[data-note=n1]").textContent).not.toContain("differs");
  expect(document.querySelector(".sv-note[data-note=n3]")).toBeNull();
  h.query("[data-tab=all]").click();
  h.query(".sv-note[data-note=n3] .sv-note-place").click();
  expect(h.last("file.read").path).toBe("docs/guide.md");
  h.answer("a\nb\nc\nd\ne");
  expect(h.query(".sv-lines").textContent).toBe("Lines 3–4");
});

it("keeps a draft when the notes are sent again", () => {
  h.receive({ type: "notes", notes: [note("n1")] });
  h.query("[aria-label='Edit note']").click();
  type("Changed");
  h.receive({ type: "notes", notes: [note("n1", { body: "Other" }), note("n2")] });
  save();
  expect(h.last("note.edit")).toMatchObject({ noteId: "n1", body: "Changed" });
  h.receive({ type: "done", requestId: h.last("note.edit").requestId });
  expect(h.query(".sv-note[data-note=n1]").textContent).toContain("Other");
});

it("deletes a note only once confirmed", async () => {
  h.receive({ type: "notes", notes: [note("n1")] });
  h.query("[aria-label='Delete note']").click();
  expect(h.all("note.delete")).toHaveLength(0);
  h.query(".ls-dialog .ls-btn-danger").click();
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  expect(h.last("note.delete").noteId).toBe("n1");
  h.receive({ type: "done", requestId: h.last("note.delete").requestId });
  expect(document.querySelector(".sv-note")).toBeNull();
});

it("does not say the text differs while the files are unavailable", () => {
  h.source({ files: [], unavailable: { code: "commit-gone", error: "x" } });
  h.receive({ type: "notes", notes: [note("n1", { attached: false })] });
  h.query("[data-tab=all]").click();
  expect(h.query(".sv-note[data-note=n1]").textContent).not.toContain("differs");
  h.source();
  h.receive({ type: "notes", notes: [note("n1", { attached: false })] });
  expect(h.query(".sv-note[data-note=n1]").textContent).toContain("differs");
});

it("says a note is too long and keeps it", () => {
  h.select(3, 4);
  h.query(".sv-add-note").click();
  type("x".repeat(200_001));
  save();
  expect(h.all("note.add")).toHaveLength(0);
  expect(h.query(".sv-note-editor .sv-error").textContent).toContain("at most 200,000 fit");
  expect(h.query<HTMLButtonElement>(".sv-note-editor .ls-btn-primary").disabled).toBe(false);
});
