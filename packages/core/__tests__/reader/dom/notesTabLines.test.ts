/**
 * @jest-environment jsdom
 */
/** A note on lines of a source's text in the notes list: its file and lines are its group, and it is not among the unanchored. */
import { NotesTab } from "../../../src/reader/dom/notesTab";

it("names the file and lines and keeps the note out of the unanchored ones", () => {
  const tab = new NotesTab({ post: jest.fn(), on: jest.fn() } as never, jest.fn(), () => 1, { on: jest.fn(), off: jest.fn(), dispatch: jest.fn() } as never);
  tab.show([{ id: "n1", body: "Plain\n", anchor: "code src/My%20File.lean#L10-L14 3f2a9c01b7de", created: "2026-01-01T00:00:00.000Z" }, { id: "n2", body: "Free\n", anchor: "", created: "2026-01-02T00:00:00.000Z" }] as never);
  const groups = (): (string | null)[] => [...tab.el.querySelectorAll(".rd-notes-group")].map((group) => group.textContent);
  expect(groups()).toEqual(expect.arrayContaining(["src/My File.lean, lines 10-14", "Unanchored"]));
  const filter = tab.el.querySelector("select")!;
  filter.value = "unanchored";
  filter.dispatchEvent(new Event("change"));
  expect(groups()).toEqual(["Unanchored"]);
});
