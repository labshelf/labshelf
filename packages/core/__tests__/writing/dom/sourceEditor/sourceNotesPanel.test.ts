/** @jest-environment jsdom */
// Pins the source editor's Notes panel: the open comment threads of comments.qmd and the notes/ files show grouped by file with the
// file in view first, the panel moves the editor's content right by its width, and deleting a comment removes its replies too.
import { mountSourceNotesPanel, type SourceNoteFile, type SourceNotesPort } from "../../../../src/writing/dom/sourceEditor/sourceNotesPanel";

const COMMENTS = [
  '::: {#n-root .labshelf-item file="intro.tex"}',
  "Revisar a equação",
  ":::",
  "",
  '::: {#n-reply .labshelf-item thread="n-root"}',
  "Concordo",
  ":::",
  "",
  '::: {#n-done .labshelf-item file="intro.tex" resolved="true"}',
  "Já resolvido",
  ":::",
  "",
  '::: {#n-other .labshelf-item file="methods.tex"}',
  "Outro arquivo",
  ":::",
  "",
].join("\n");

const NOTES = ['::: {#n-note .labshelf-item}', "Nota do arquivo", ":::", ""].join("\n");

function createPort(files: SourceNoteFile[]): SourceNotesPort & { removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    list: async () => files,
    addItem: async () => "n-new",
    editItem: async () => undefined,
    removeItem: async (_path, id) => { removed.push(id); },
  };
}

const logger = { log: async () => undefined, error: async () => undefined } as unknown as Parameters<typeof mountSourceNotesPanel>[1]["logger"];
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("source notes panel", () => {
  test("lists open comments and source notes grouped by file, the file in view first", async () => {
    const container = document.body.appendChild(document.createElement("div"));
    const port = createPort([{ path: ".labshelf/comments.qmd", text: COMMENTS }, { path: "notes/intro.tex.qmd", text: NOTES }]);
    const panel = mountSourceNotesPanel(container, { path: "intro.tex", port, logger });
    panel.toggle();
    await settle();
    const groups = [...container.querySelectorAll(".rd-notes-group")].map((group) => group.textContent);
    expect(groups).toEqual(["intro.tex", "methods.tex"]);
    expect(container.querySelector(".rd-notes-group-current")?.textContent).toBe("intro.tex");
    const titles = [...container.querySelectorAll(".rd-note-preview-title")].map((title) => title.textContent);
    expect(titles).toEqual(expect.arrayContaining(["Revisar a equação", "Nota do arquivo", "Outro arquivo"]));
    expect(titles).not.toContain("Já resolvido");
    expect(titles).not.toContain("Concordo");
    // Open, the panel is a card of its own and the editor's content starts right of it and the gap.
    expect(container.classList.contains("ls-notes-open")).toBe(true);
    expect(container.style.paddingLeft).toBe("326px");
    panel.toggle();
    expect(container.classList.contains("ls-notes-open")).toBe(false);
    expect(container.style.paddingLeft).toBe("");
    panel.dispose();
  });

  test("deleting a comment removes its replies and then the comment", async () => {
    const container = document.body.appendChild(document.createElement("div"));
    const port = createPort([{ path: ".labshelf/comments.qmd", text: COMMENTS }]);
    const panel = mountSourceNotesPanel(container, { path: "intro.tex", port, logger });
    panel.toggle();
    await settle();
    const row = [...container.querySelectorAll(".rd-note-row")].find((item) => item.textContent?.includes("Revisar"));
    const remove = row?.querySelector<HTMLButtonElement>(".rd-note-delete");
    remove?.click();
    remove?.click();
    await settle();
    expect(port.removed).toEqual(["n-reply", "n-root"]);
    panel.dispose();
  });
});
