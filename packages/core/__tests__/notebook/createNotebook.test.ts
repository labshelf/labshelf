import { createBlankNotebook, createNotebookFromNote, deriveNotebookTitle } from "../../src/notebook";
import { addItem, newItemId, parseItemFile, serializeItemFile } from "../../src/qmd";

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const item = (body: string): string => serializeItemFile(addItem({ segments: [] }, { id: newItemId(), body }));
const reader = (files: Record<string, string>) => async (path: string) => (path in files ? new TextEncoder().encode(files[path]!) : null);
const ids = (text: string): string[] => parseItemFile(text).segments.flatMap((segment) => (segment.kind === "item" ? [segment.id] : []));

describe("a notebook made from a note", () => {
  it("copies the files the note shows, moving those above it into the project", async () => {
    const note = item("# N\n\n![a](assets/a.png) ![b](../figures/b.png) ![c](../../x/b.png) ![w](https://x.org/w.png) [other](other.qmd) ![gone](assets/gone.png)\n");
    const made = await createNotebookFromNote({ text: note, title: "N", read: reader({ "assets/a.png": "A", "../figures/b.png": "B", "../../x/b.png": "C" }) });
    expect(made.files.map((file) => file.path)).toEqual(["notebook.qmd", "assets/a.png", "figures/b.png", "x/b.png"]);
    expect(made.missing).toEqual(["assets/gone.png"]);
    const text = decode(made.files[0]!.bytes);
    expect(text).toContain("![b](figures/b.png)");
    expect(text).toContain("![w](https://x.org/w.png)");
    expect(text).toContain("[other](other.qmd)");
  });

  it("never gives two files one path, nor a file the notebook's own name", async () => {
    const note = "![1](img/f.png) ![2](../img/f.png) ![3](../img/F.png)\n";
    const made = await createNotebookFromNote({ text: note, title: "T", read: reader({ "img/f.png": "1", "../img/f.png": "2", "../img/F.png": "3" }) });
    const paths = made.files.map((file) => file.path.toLowerCase());
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("gives its items new ids and says which paper it came from", async () => {
    const note = `${item("one\n")}\n${item("two\n")}`;
    const made = await createNotebookFromNote({ text: note, title: "Notes on k", paperKey: "wei2022", read: reader({}) });
    const text = decode(made.files[0]!.bytes);
    expect(ids(text)).toHaveLength(3);
    expect(ids(text).some((id) => ids(note).includes(id))).toBe(false);
    expect(text).toContain("labshelf:wei2022");
  });

  it("keeps the note's own heading instead of repeating it, and a YAML header on top", async () => {
    const text = "---\ntitle: X\n---\n\n# My study\n\ntext\n";
    const same = decode((await createNotebookFromNote({ text, title: "My study", read: reader({}) })).files[0]!.bytes);
    expect(same.match(/# My study/g)).toHaveLength(1);
    const renamed = decode((await createNotebookFromNote({ text, title: "Other", read: reader({}) })).files[0]!.bytes);
    expect(renamed.startsWith("---\ntitle: X\n---")).toBe(true);
    expect(renamed).toContain("# Other");
  });

  it("makes a notebook from an empty note", async () => {
    const made = await createNotebookFromNote({ text: "", title: "Empty", read: reader({}) });
    expect(decode(made.files[0]!.bytes)).toContain("# Empty");
  });
});

it("keeps a title with line breaks or markup on one heading line", () => {
  expect(decode(createBlankNotebook("a\nb").files[0]!.bytes)).toContain("# a b\n");
  expect(deriveNotebookTitle("my_first-analysis.ipynb")).toBe("my first analysis");
  expect(deriveNotebookTitle(".ipynb")).not.toBe("");
});
