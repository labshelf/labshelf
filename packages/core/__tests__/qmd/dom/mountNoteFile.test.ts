/** @jest-environment jsdom */
/** Tests mountNoteFile: one editor per item in file order, each in its own card with its date, saves through the host, updates from outside, and the first item of an empty file. */
import { mountNoteFile } from "../../../src/qmd/dom/mountNoteFile";

const ID_A = "n-01JABCDEFGHJKMNPQRSTVWXYZ0";
const ID_B = "n-01JABCDEFGHJKMNPQRSTVWXYZ1";
const item = (id: string, body: string, created?: string): string =>
  `::: {#${id} .labshelf-item${created ? ` created="${created}"` : ""}}\n${body}\n:::\n`;
const FILE = `---\ntitle: x\n---\n\n${item(ID_A, "First item", "2026-03-04T10:00:00Z")}\nloose\n\n${item(ID_B, "Second item")}`;

function mount(text: string, extra: Partial<Parameters<typeof mountNoteFile>[1]> = {}) {
  const host = document.body.appendChild(document.createElement("div"));
  const saves: [string, string][] = [];
  const handle = mountNoteFile(host, { text, noteKey: "paper:p1", save: (id, body) => saves.push([id, body]), ...extra });
  return { host, saves, handle };
}

afterEach(() => { document.body.replaceChildren(); jest.useRealTimers(); });

describe("mountNoteFile", () => {
  it("mounts one editor per item, in file order, each in its own card after the note bar", () => {
    const { host, handle } = mount(FILE);
    const cards = [...host.querySelectorAll<HTMLElement>(".qmd-note-file-items > .qmd-note-file-item")];
    expect(cards.map((card) => card.dataset["itemId"])).toEqual([ID_A, ID_B]);
    expect(handle.editors.map((editor) => editor.itemId)).toEqual([ID_A, ID_B]);
    expect(cards[0]!.textContent).toContain("First item");
    expect(cards[1]!.textContent).toContain("Second item");
    expect(cards.every((card) => card.querySelectorAll(".ProseMirror").length === 1)).toBe(true);
    const root = host.querySelector(".qmd-note-file")!;
    expect(root.querySelector(".qmd-note-bar")?.compareDocumentPosition(root.querySelector(".qmd-note-file-items")!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(host.textContent).not.toContain("loose");
  });

  it("shows the item's date in its card header", () => {
    const { host } = mount(FILE);
    expect(host.querySelector(`[data-item-id="${ID_A}"] .qmd-editor-meta`)?.textContent).toBe("2026-03-04");
    expect(host.querySelector(`[data-item-id="${ID_B}"] .qmd-editor-meta`)).toBeNull();
  });

  it("replaces a body changed outside and keeps the editors when the items stay the same", () => {
    const { host, handle } = mount(FILE);
    const before = host.querySelector(`[data-item-id="${ID_B}"]`);
    handle.update(FILE.replace("Second item", "Changed outside"));
    expect(host.querySelector(`[data-item-id="${ID_B}"]`)).toBe(before);
    expect(before!.textContent).toContain("Changed outside");
  });

  it("mounts the items again when their ids change", () => {
    const { host, handle } = mount(FILE);
    handle.update(item(ID_B, "Only B"));
    expect([...host.querySelectorAll<HTMLElement>(".qmd-note-file-item")].map((card) => card.dataset["itemId"])).toEqual([ID_B]);
  });

  it("says the note is empty when the host cannot add items", () => {
    const { host } = mount("");
    expect(host.querySelector(".qmd-note-file-item")).toBeNull();
    expect(host.textContent).toContain("is empty");
  });

  it("offers an editor on an empty file when the host can add items", () => {
    const { host } = mount("", { create: () => undefined });
    expect(host.querySelectorAll(".qmd-note-file-item.is-new .ProseMirror")).toHaveLength(1);
  });

  it("destroy removes everything it mounted", () => {
    const { host, handle } = mount(FILE);
    handle.destroy();
    expect(host.children).toHaveLength(0);
  });
});

describe("the Advanced switch of a notes file", () => {
  const advancedButton = (host: HTMLElement): HTMLButtonElement => host.querySelector<HTMLButtonElement>(".qmd-note-advanced")!;
  const advancedRoots = (host: HTMLElement): boolean[] => [...host.querySelectorAll(".qmd-note-file-editor")].map((root) => root.classList.contains("is-advanced"));

  it("sets every item editor and saves the flag under each item's key", () => {
    jest.useFakeTimers();
    const store = new Map<string, unknown>();
    const { host } = mount(FILE, { viewState: { load: (key) => store.get(key), save: (key, state) => { store.set(key, state); } } });
    advancedButton(host).click();
    expect(advancedRoots(host)).toEqual([true, true]);
    jest.runOnlyPendingTimers();
    expect([...store.entries()].map(([key, state]) => [key, (state as { advanced: boolean }).advanced])).toEqual([[`paper:p1\n${ID_A}`, true], [`paper:p1\n${ID_B}`, true]]);
  });

  it("opens in the saved mode and hands it to an item saved without it", () => {
    const store = new Map<string, unknown>([[`paper:p1\n${ID_A}`, { cells: [], sections: [], advanced: true, outline: false }]]);
    const { host } = mount(FILE, { viewState: { load: (key) => store.get(key), save: () => undefined } });
    expect(advancedButton(host).getAttribute("aria-pressed")).toBe("true");
    expect(advancedRoots(host)).toEqual([true, true]);
  });

  it("is in the bar of an empty file too, and reaches its editor", () => {
    const { host } = mount("", { create: () => undefined });
    advancedButton(host).click();
    expect(advancedRoots(host)).toEqual([true]);
  });
});


describe("the Tools column of a notes file", () => {
  const barButtons = (host: HTMLElement): string[] => [...host.querySelectorAll(".qmd-note-bar > button")].map((button) => button.textContent || button.getAttribute("aria-label")!);
  const toolsButton = (host: HTMLElement): HTMLButtonElement => host.querySelector<HTMLButtonElement>(".qmd-note-tools-toggle")!;
  const column = (host: HTMLElement): HTMLElement => host.querySelector<HTMLElement>(".qmd-note-file-body > .qmd-note-tools-column")!;

  it("has a bar of Run all, Advanced, Tools and ⋯ in the note's card over its items, and the column beside the card", () => {
    const { host } = mount(FILE);
    expect(barButtons(host)).toEqual(["Run all", "Advanced", "Tools", "Note actions"]);
    expect(host.querySelector(".qmd-note-file-body > .qmd-note-file-main > .qmd-note-file-bar .qmd-note-bar.is-compact")).not.toBeNull();
    expect(host.querySelector(".qmd-note-file-body > .qmd-note-file-main > .qmd-note-file-scroll > .qmd-note-file-items")).not.toBeNull();
    expect(column(host).hidden).toBe(true);
  });

  it("closes the column from its head's close button, and the bar's Tools toggle follows", () => {
    const { host } = mount(FILE);
    toolsButton(host).click();
    column(host).querySelector<HTMLButtonElement>(".qmd-note-tools-head .qmd-note-tools-close")!.click();
    expect(column(host).hidden).toBe(true);
    expect(toolsButton(host).getAttribute("aria-pressed")).toBe("false");
  });

  it("opens the column from Tools with Advanced off and on", () => {
    const { host } = mount(FILE);
    toolsButton(host).click();
    expect(column(host).hidden).toBe(false);
    expect(toolsButton(host).getAttribute("aria-pressed")).toBe("true");
    host.querySelector<HTMLButtonElement>(".qmd-note-advanced")!.click();
    expect(column(host).hidden).toBe(false);
    toolsButton(host).click();
    expect(column(host).hidden).toBe(true);
    toolsButton(host).click();
    expect(column(host).hidden).toBe(false);
  });

  it("saves the open column and its tab under the first item's key and reopens it so", () => {
    jest.useFakeTimers();
    const store = new Map<string, unknown>();
    const viewState = { load: (key: string) => store.get(key), save: (key: string, state: unknown) => { store.set(key, state); } };
    const first = mount(FILE, { viewState });
    first.host.querySelector<HTMLButtonElement>(".qmd-note-more")!.click();
    [...document.querySelectorAll<HTMLButtonElement>(".ls-menu-item")].find((entry) => entry.textContent!.includes("Outline"))!.click();
    jest.runOnlyPendingTimers();
    expect(store.get(`paper:p1\n${ID_A}`)).toMatchObject({ tools: true, toolsTab: "outline", toolsWidth: 0 });
    first.handle.destroy();
    const again = mount(FILE, { viewState });
    expect(column(again.host).hidden).toBe(false);
    expect(column(again.host).querySelector('[role="tab"][aria-selected="true"]')!.textContent).toBe("Outline");
  });

  it("removes the column with the rest on destroy", () => {
    const { host, handle } = mount(FILE);
    handle.destroy();
    expect(host.querySelector(".qmd-note-tools-column")).toBeNull();
  });
});
