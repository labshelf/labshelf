/** Verifies formatNotesMarkdown and deriveHighlightComments on notes.qmd text: sections with anchor suffixes, normalised bodies, comments keyed by highlight id. */
import { deriveHighlightComments, formatNotesMarkdown } from "../../../src/migration/export/notesMarkdown";

let counter = 0;
const item = (anchor: string, body: string): string => {
  counter += 1;
  const id = `n-01JB2QN${String(counter).padStart(19, "0")}`;
  return `::: {#${id} .labshelf-item anchor="${anchor}" author="Ana" created="2026-10-01T00:00:00.000Z"}\n${body}\n:::\n`;
};

describe("formatNotesMarkdown", () => {
  it("5.2b returns an empty string for an empty file", () => {
    expect(formatNotesMarkdown("", "Title")).toBe("");
  });

  it("5.2b returns an empty string when every note is blank", () => {
    expect(formatNotesMarkdown(item("", "   "), "Title")).toBe("");
  });

  it("5.2b writes the title and one numbered section per note, ending with exactly one newline", () => {
    const qmd = item("", "First note") + item("", "Second note");
    expect(formatNotesMarkdown(qmd, "My paper")).toBe("# My paper\n\n## Note 1\n\nFirst note\n\n## Note 2\n\nSecond note\n");
  });

  it("5.2b adds the page to a point anchor", () => {
    expect(formatNotesMarkdown(item("p3 point 0.5 0.25", "Look here"), "T")).toBe("# T\n\n## Note 1 — page 3\n\nLook here\n");
  });

  it("5.2b adds the page to a box anchor", () => {
    expect(formatNotesMarkdown(item("p12 box 0.1 0.2 0.3 0.4", "Figure"), "T")).toBe("# T\n\n## Note 1 — page 12\n\nFigure\n");
  });

  it("5.2b marks a note on a highlight", () => {
    expect(formatNotesMarkdown(item("hl:a1", "My comment"), "T")).toBe("# T\n\n## Note 1 — on a highlight\n\nMy comment\n");
  });

  it("5.2b gives a note without an anchor no suffix", () => {
    expect(formatNotesMarkdown(item("", "Plain"), "T")).toBe("# T\n\n## Note 1\n\nPlain\n");
  });

  it("5.2b keeps a multi-line body as it is", () => {
    expect(formatNotesMarkdown(item("", "Line one\n\nLine two\n- a\n- b"), "T")).toBe("# T\n\n## Note 1\n\nLine one\n\nLine two\n- a\n- b\n");
  });

  it("5.2b turns CRLF and CR in a body into LF", () => {
    const qmd = item("", "a\r\nb\rc");
    expect(formatNotesMarkdown(qmd, "T")).toBe("# T\n\n## Note 1\n\na\nb\nc\n");
  });

  it("5.2b skips blank notes and numbers the kept ones from 1", () => {
    const qmd = item("", "One") + item("", "  ") + item("p2 point 0.1 0.1", "Three");
    expect(formatNotesMarkdown(qmd, "T")).toBe("# T\n\n## Note 1\n\nOne\n\n## Note 2 — page 2\n\nThree\n");
  });

  it("5.2b keeps notes in file order", () => {
    const qmd = item("hl:z", "Late id first") + item("", "Second");
    expect(formatNotesMarkdown(qmd, "T")).toBe("# T\n\n## Note 1 — on a highlight\n\nLate id first\n\n## Note 2\n\nSecond\n");
  });

  it("5.2b treats text outside any item as a note without a suffix", () => {
    const qmd = "Loose text before\n\n" + item("p1 point 0.1 0.1", "In item");
    expect(formatNotesMarkdown(qmd, "T")).toBe("# T\n\n## Note 1\n\nLoose text before\n\n## Note 2 — page 1\n\nIn item\n");
  });

  it("5.2b keeps non-ASCII text", () => {
    expect(formatNotesMarkdown(item("", "Café — 日本"), "Étude")).toBe("# Étude\n\n## Note 1\n\nCafé — 日本\n");
  });
});

describe("deriveHighlightComments", () => {
  it("5.2b returns an empty map for an empty file", () => {
    expect(deriveHighlightComments("").size).toBe(0);
  });

  it("5.2b maps the annotation id of a highlight note to its body", () => {
    const comments = deriveHighlightComments(item("hl:a1", "Good point"));
    expect(comments.get("a1")).toBe("Good point");
    expect(comments.size).toBe(1);
  });

  it("5.2b ignores notes with other anchors and loose text", () => {
    const qmd = "Loose\n\n" + item("", "plain") + item("p1 point 0.1 0.1", "point") + item("p1 box 0.1 0.1 0.2 0.2", "box") + item("hl:a2", "kept");
    const comments = deriveHighlightComments(qmd);
    expect([...comments.keys()]).toEqual(["a2"]);
  });

  it("5.2b joins several notes on one highlight with a blank line", () => {
    const comments = deriveHighlightComments(item("hl:a1", "First") + item("hl:b2", "Other") + item("hl:a1", "Second"));
    expect(comments.get("a1")).toBe("First\n\nSecond");
    expect(comments.get("b2")).toBe("Other");
  });

  it("5.2b turns CRLF in a comment into LF and drops trailing newlines", () => {
    const comments = deriveHighlightComments(item("hl:a1", "a\r\nb\r\n\r\n"));
    expect(comments.get("a1")).toBe("a\nb");
  });
});

it("names the file and lines of a note on a source's text", () => {
  const text = '::: {#n-1 .labshelf-item anchor="code a.py#L3-L3 3f2a9c01b7de"}\nBody\n:::\n';
  expect(formatNotesMarkdown(text, "T")).toContain("## Note 1 — a.py, line 3");
});
