/** @jest-environment jsdom */
// A LaTeX talk's speaker notes field under the page and its Properties panel: what they show for the selected slide and what they write.
import { createNotesField } from "../../../../src/decks/dom/workspace/notesField";
import { mountDeckWorkspace } from "../../../../src/decks/dom/workspace/index";
import type { DeckWorkspacePanels, DeckWorkspacePorts } from "../../../../src/decks/dom/workspace/types";
import { button, flush, mount, slideRows, type Rig } from "./workspaceHarness";

const SOURCE = [
  "% labshelf: talk", "\\documentclass{beamer}", "\\begin{document}",
  "\\begin{frame}{First}", "  \\begin{figure}", "    \\centering", "    \\includegraphics[width=0.8\\linewidth]{figs/a.png}", "    \\caption{A caption}", "  \\end{figure}",
  "  \\note{Say hello}", "\\end{frame}",
  "\\begin{frame}{Second}", "  \\begin{columns}", "    \\begin{column}{0.5\\textwidth}", "      Left text", "    \\end{column}",
  "    \\begin{column}{0.4\\textwidth}", "      Right text", "    \\end{column}", "  \\end{columns}", "\\end{frame}",
  "\\begin{frame}", "  \\begin{figure}", "    \\includegraphics{figs/b.png}", "  \\end{figure}", "\\end{frame}",
  "\\end{document}", "",
].join("\n");

const talk = async (): Promise<Rig> => { const rig = mount("talks/demo/main.tex", SOURCE); await flush(); return rig; };
const notesInput = (rig: Rig): HTMLTextAreaElement => rig.root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Speaker notes"]')!;
const notesMessage = (rig: Rig): string => rig.root.querySelector(".dw-notes-message")!.textContent ?? "";
const notesState = (rig: Rig): string => rig.root.querySelector(".dw-notes-state")!.textContent ?? "";
const commitNote = (rig: Rig, value: string): void => { const input = notesInput(rig); input.value = value; input.dispatchEvent(new FocusEvent("blur")); };
const panel = (rig: Rig): HTMLElement => rig.root.querySelector<HTMLElement>(".dw-props:not(.dsh-style)")!;
const openProps = (rig: Rig): void => button(rig.root, "Properties").click();
/** The row of the first element of `kind`, opened. */
function openRow(rig: Rig, kind: string): HTMLElement {
  const row = panel(rig).querySelector<HTMLElement>(`.dw-el[data-kind="${kind}"]`)!;
  const head = row.querySelector<HTMLButtonElement>("button.dw-el-head")!;
  if (head.getAttribute("aria-expanded") !== "true") head.click();
  return panel(rig).querySelector<HTMLElement>(`.dw-el[data-kind="${kind}"]`)!;
}
const fieldOf = (root: ParentNode, name: string): HTMLInputElement => root.querySelector<HTMLInputElement>(`[data-field$="${name}"]`)!;
const change = (input: HTMLInputElement | HTMLSelectElement, value: string): void => { input.value = value; input.dispatchEvent(new Event("change", { bubbles: true })); };

describe("D1n a talk's speaker notes field", () => {
  it("D1n.1 shows the selected slide's note and writes it as one undo step when the field loses the focus", async () => {
    const rig = await talk();
    expect(notesInput(rig).value).toBe("Say hello");
    expect(notesState(rig)).toBe("This slide has notes");
    commitNote(rig, "New note");
    expect(rig.applied).toEqual([SOURCE.replace("Say hello", "New note")]);
  });

  it("D1n.1 Mod+Enter commits without leaving the field", async () => {
    const rig = await talk();
    const input = notesInput(rig);
    input.value = "Typed";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
    expect(rig.applied).toEqual([SOURCE.replace("Say hello", "Typed")]);
  });

  it("D1n.1 an empty field removes the note, and a slide without one gets it added", async () => {
    const rig = await talk();
    commitNote(rig, "");
    expect(rig.applied).toEqual([SOURCE.replace("  \\note{Say hello}\n", "")]);
    slideRows(rig)[1]!.click();
    expect(notesInput(rig).value).toBe("");
    expect(notesState(rig)).toBe("No notes");
    commitNote(rig, "Second note");
    expect(rig.applied).toHaveLength(2);
    expect(rig.text()).toMatch(/\\begin\{frame\}\{Second\}[\s\S]*\\note\{Second note\}[\s\S]*\\begin\{frame\}\n/);
  });

  it("D1n.1 a text that would not stay inside the note is not written: the field keeps it and says why", async () => {
    const rig = await talk();
    commitNote(rig, "bad } text");
    expect(rig.applied).toEqual([]);
    expect(notesInput(rig).value).toBe("bad } text");
    expect(notesMessage(rig)).toMatch(/braces/);
    commitNote(rig, "Say hello");
    expect(notesMessage(rig)).toBe("");
    expect(rig.applied).toEqual([]);
  });

  it("D1n.2 follows the selection and is disabled with a hint for the preamble", async () => {
    const rig = await talk();
    slideRows(rig)[2]!.click();
    expect(notesInput(rig).value).toBe("");
    slideRows(rig)[0]!.click();
    expect(notesInput(rig).value).toBe("Say hello");
    rig.root.querySelector<HTMLElement>('[aria-label="Slides"] .dw-preamble')!.click();
    expect(notesInput(rig).disabled).toBe(true);
    expect(notesInput(rig).value).toBe("");
    expect(notesState(rig)).toBe("The preamble has no notes");
    commitNote(rig, "ignored");
    expect(rig.applied).toEqual([]);
  });

  it("D1n.2 follows the source unless the field has the focus, and keeps a hint for a section divider", () => {
    const field = createNotesField({ open: true, onToggle: () => undefined, commit: () => undefined });
    document.body.append(field.element);
    const input = field.element.querySelector("textarea")!;
    field.render({ key: ":0", note: "one" });
    field.render({ key: ":0", note: "typed in the code" });
    expect(input.value).toBe("typed in the code");
    input.focus();
    input.value = "being typed";
    field.render({ key: ":0", note: "changed under it" });
    expect(input.value).toBe("being typed");
    field.render({ hint: "A section divider has no notes" });
    expect(input.disabled).toBe(true);
    expect(input.placeholder).toBe("A section divider has no notes");
    field.element.remove();
  });

  it("D1n.2 starts closed as one row, and the host's port keeps what is open per file", async () => {
    const kept: DeckWorkspacePanels[] = [];
    const first = withPanels(undefined, kept);
    await flush();
    const head = first.host.querySelector<HTMLButtonElement>(".dw-notes-head")!;
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(first.host.querySelector<HTMLTextAreaElement>(".dw-notes-input")!.hidden).toBe(true);
    head.click();
    expect(kept).toEqual([{ notes: true, props: false }]);
    button(first.host, "Properties").click();
    expect(kept.at(-1)).toEqual({ notes: true, props: true });
    first.dispose();
    const second = withPanels(kept.at(-1), kept);
    await flush();
    expect(second.host.querySelector(".dw-notes-head")!.getAttribute("aria-expanded")).toBe("true");
    expect(second.host.querySelector<HTMLElement>(".dw")!.dataset["props"]).toBe("true");
    expect(button(second.host, "Properties").getAttribute("aria-pressed")).toBe("true");
    second.dispose();
  });
});

/** A workspace over SOURCE whose host keeps the open panels: `saved` is what it read, `kept` records each write. */
function withPanels(saved: DeckWorkspacePanels | undefined, kept: DeckWorkspacePanels[]): { host: HTMLElement; dispose(): void } {
  const host = document.createElement("div");
  document.body.append(host);
  let current = SOURCE;
  const ports: DeckWorkspacePorts = {
    path: "talks/demo/main.tex",
    editing: { text: () => current, cursor: () => 0, apply: (edit: { text: string }) => { current = edit.text; }, reveal: () => undefined, select: () => undefined } as unknown as DeckWorkspacePorts["editing"],
    editor: document.createElement("div"),
    subscribe: () => () => undefined,
    pdf: { assets: { pdfjsUrl: "pdfjs.mjs", workerUrl: "worker.mjs" }, read: async () => undefined },
    build: { run: () => undefined, onState: (listener) => { listener({ state: "none", errors: 0 }); return () => undefined; } },
    present: () => undefined, posterPreview: () => undefined, exportPdf: () => undefined, showProblems: () => undefined,
    mode: { read: () => "split", write: () => undefined },
    panels: { read: () => saved, write: (panels) => { kept.push(panels); } },
  };
  const workspace = mountDeckWorkspace(host, ports)!;
  return { host, dispose: () => { workspace.dispose(); host.remove(); } };
}

describe("D1p a talk's Properties panel", () => {
  it("D1p.1 the toggle opens the selected slide's Title, Layout and Elements, and is exclusive with Style", async () => {
    const rig = await talk();
    expect(rig.root.dataset["props"]).toBe("false");
    openProps(rig);
    expect(rig.root.dataset["props"]).toBe("true");
    expect(fieldOf(panel(rig), "title").value).toBe("First");
    expect(fieldOf(panel(rig), "layout").tagName).toBe("SELECT");
    expect([...panel(rig).querySelectorAll(".dw-props-body > .dw-el")].map((row) => (row as HTMLElement).dataset["kind"])).toContain("figure");
    button(rig.root, "Style").click();
    expect(button(rig.root, "Style").getAttribute("aria-pressed")).toBe("true");
    expect(button(rig.root, "Properties").getAttribute("aria-pressed")).toBe("false");
    expect(rig.root.dataset["props"]).toBe("false");
    openProps(rig);
    expect(button(rig.root, "Style").getAttribute("aria-pressed")).toBe("false");
    expect(rig.root.dataset["props"]).toBe("true");
    expect(panel(rig).hidden).toBe(false);
  });

  it("D1p.1 follows the selected slide; a poster has no Properties toggle", async () => {
    const rig = await talk();
    openProps(rig);
    slideRows(rig)[1]!.click();
    expect(fieldOf(panel(rig), "title").value).toBe("Second");
    expect(panel(rig).querySelector('.dw-el[data-kind="columns"]')).not.toBeNull();
    const poster = mount("posters/demo/main.tex", "% labshelf: poster\n\\documentclass{tikzposter}\n\\begin{document}\n\\maketitle\n\\end{document}\n");
    await flush();
    expect(poster.root.querySelector('button[aria-label="Properties"]')).toBeNull();
  });

  it("D1p.2 the title and a figure's source, width, caption and align are each written as one undo step", async () => {
    const rig = await talk();
    openProps(rig);
    let expected = SOURCE.replace("{First}", "{Intro}");
    change(fieldOf(panel(rig), "title"), "Intro");
    expect(rig.text()).toBe(expected);
    expected = expected.replace("figs/a.png", "figs/c.pdf");
    change(fieldOf(openRow(rig, "figure"), ".src"), "figs/c.pdf");
    expect(rig.text()).toBe(expected);
    expected = expected.replace("width=0.8", "width=0.55");
    change(fieldOf(openRow(rig, "figure"), ".width"), "55");
    expect(rig.text()).toBe(expected);
    expected = expected.replace("A caption", "Another caption");
    change(fieldOf(openRow(rig, "figure"), ".caption"), "Another caption");
    expect(rig.text()).toBe(expected);
    expected = expected.replace("\\centering", "\\raggedleft");
    fieldOf(openRow(rig, "figure"), ".align.right").click();
    expect(rig.text()).toBe(expected);
    expect(rig.applied).toHaveLength(5);
    expect(openRow(rig, "figure").querySelector('[role="radio"][aria-checked="true"]')!.textContent).toBe("Right");
  });

  it("D1p.2 a column's width is written, and Replace image writes the picked path", async () => {
    const rig = mount("talks/demo/main.tex", SOURCE, { pickImage: async () => "figs/picked.png" });
    await flush();
    openProps(rig);
    [...openRow(rig, "figure").querySelectorAll("button")].find((b) => b.textContent === "Replace image…")!.click();
    await flush();
    const picked = SOURCE.replace("figs/a.png", "figs/picked.png");
    expect(rig.text()).toBe(picked);
    slideRows(rig)[1]!.click();
    const widths = openRow(rig, "columns").querySelectorAll<HTMLInputElement>('input[type="range"]');
    expect([...widths].map((input) => input.value)).toEqual(["50", "40"]);
    change(widths[1]!, "30");
    expect(rig.text()).toBe(picked.replace("{0.4\\textwidth}", "{0.3\\textwidth}"));
    expect(rig.applied).toHaveLength(2);
  });

  it("D1p.2 a refused text is not written: the field keeps it and says why", async () => {
    const rig = await talk();
    openProps(rig);
    const title = fieldOf(panel(rig), "title");
    change(title, "Open { brace");
    expect(rig.applied).toEqual([]);
    expect(fieldOf(panel(rig), "title").value).toBe("Open { brace");
    expect(title.closest(".dw-field")!.querySelector(".dw-field-message")!.textContent).toMatch(/braces/);
  });

  it("D1p.3 a property in no known form is shown as not editable and nothing is written", async () => {
    const rig = await talk();
    openProps(rig);
    slideRows(rig)[2]!.click();
    const title = panel(rig).querySelector<HTMLInputElement>('input[aria-label="Title"]')!;
    expect(title.disabled).toBe(true);
    expect(panel(rig).textContent).toContain("This slide has no title in a form LabShelf can edit");
    const row = openRow(rig, "figure");
    expect(fieldOf(row, ".src").value).toBe("figs/b.png");
    expect(row.querySelector('input[type="range"]')).toBeNull();
    expect([...row.querySelectorAll(".dw-props-note")].map((note) => note.textContent)).toEqual(["not set in a form LabShelf can edit", "not set in a form LabShelf can edit"]);
    expect(rig.applied).toEqual([]);
  });
});
