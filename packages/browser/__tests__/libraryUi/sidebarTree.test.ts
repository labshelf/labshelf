/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// The browser sidebar glue maps core sidebar actions to the page store and the host.
import { createShareHost, LibraryViewStore, PAPERS_DIR, type PaperRecord } from "@labshelf/core";
import type { LibraryUi } from "@labshelf/core/dom";
import type { PagePrefs } from "../../src/libraryUi/prefs";
import { createSidebarProjects } from "../../src/libraryUi/sidebar";
import { mountSidebarTree } from "../../src/libraryUi/sidebar";

const paper = (id: string, dir: string, title: string, status: PaperRecord["status"]): PaperRecord =>
  ({ id, title, path: `${dir}/${id}`, citeKey: `key-${id}`, status });

const folders = [
  { name: "A", path: "papers/A", children: [{ name: "B", path: "papers/A/B", children: [] }] },
  { name: "Z", path: "papers/Z", children: [] },
];
const papers = [
  paper("r1", "papers", "zeta root", "done"),
  paper("a1", "papers/A", "beta", "unread"),
  paper("a2", "papers/A", "Alpha", "done"),
  paper("b1", "papers/A/B", "deep", "reading"),
  paper("b2", "papers/A/B", "deeper", "reading"),
];

interface Setup { store: LibraryViewStore; slot: HTMLElement; prefs: PagePrefs; saved: string[][]; openTab: jest.Mock; exportFolder: jest.Mock }

function mount(expanded: string[] = [], sections = { library: true, projects: true }): Setup {
  const store = new LibraryViewStore({ folders, papers, loading: false });
  const saved: string[][] = [];
  const prefs = { treeExpanded: () => expanded, saveTreeExpanded: (p: string[]) => { saved.push(p); }, collapsedSections: () => [], saveCollapsedSections: jest.fn() } as unknown as PagePrefs;
  const exportFolder = jest.fn();
  const ui = { sidebar: null, store, exportFolder, folders: { create: jest.fn(), rename: jest.fn(), remove: jest.fn(), share: jest.fn() }, dropTarget: jest.fn(), dispose: jest.fn() } as unknown as LibraryUi;
  const sharing = createShareHost({ place: "this browser", logger: { log: async () => undefined, error: async () => undefined }, clipboard: { write: async () => undefined }, openLink: async () => undefined });
  const slot = document.createElement("div");
  document.body.replaceChildren(slot);
  const openTab = jest.fn();
  const projects = sections.projects ? createSidebarProjects(
    { rows: async () => [], entryOf: async () => undefined }, openTab,
    { current: () => undefined, openProject: jest.fn(), closeProject: jest.fn(), attachSidebar: jest.fn(), treeClick: jest.fn(), treeAction: jest.fn() },
    sharing, () => undefined,
  ) : null;
  mountSidebarTree(ui, slot, prefs, projects && { projects, manageRelay: jest.fn() }, openTab, sections.library, sharing);
  return { store, slot, prefs, saved, openTab, exportFolder };
}

const rows = (slot: HTMLElement): HTMLElement[] => [...slot.querySelectorAll<HTMLElement>(".tree-row")];
const rowWithText = (slot: HTMLElement, text: string): HTMLElement => {
  const found = rows(slot).find((r) => (r.querySelector(".tree-label")?.textContent ?? r.textContent ?? "").trim().startsWith(text));
  if (!found) throw new Error(`no row "${text}"`);
  return found;
};
const paperRow = (slot: HTMLElement, id: string): HTMLElement | null => slot.querySelector<HTMLElement>(`[data-id="${id}"]`);

describe("sidebar tree glue", () => {
  it("opens the library root and shows the Library tab when All papers is clicked", () => {
    const { slot, store, openTab } = mount();
    store.openFolder("papers/Z");
    rowWithText(slot, "All sources").click();
    expect(store.get().folder).toBe(PAPERS_DIR);
    expect(openTab).toHaveBeenCalledWith("library");
  });

  it("shows folders only, with no paper rows even when the store selects a paper", () => {
    const { slot, store } = mount();
    store.selectOnly("r1");
    expect(paperRow(slot, "r1")).toBeNull();
  });

  it("has a Library and a Projects section by default", () => {
    const { slot } = mount();
    expect(slot.querySelector('[data-pane="library"]')).not.toBeNull();
    expect(slot.querySelector('[data-pane="projects"]')).not.toBeNull();
  });

  it("leaves out the Projects section when it is hidden", () => {
    const { slot } = mount([], { library: true, projects: false });
    expect(slot.querySelector('[data-pane="library"]')).not.toBeNull();
    expect(slot.querySelector('[data-pane="projects"]')).toBeNull();
  });

  it("leaves out the Library section when it is hidden", () => {
    const { slot } = mount([], { library: false, projects: true });
    expect(slot.querySelector('[data-pane="library"]')).toBeNull();
    expect(slot.querySelector('[data-pane="projects"]')).not.toBeNull();
    expect(paperRow(slot, "r1")).toBeNull();
  });

  it("6.1 the folder menu's Export folder… opens the Library tab and exports that folder", () => {
    const { slot, openTab, exportFolder } = mount();
    slot.querySelector<HTMLElement>('[data-path="papers/A"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const entry = [...document.querySelectorAll<HTMLElement>(".ls-menu-item")].find((i) => i.querySelector(".ls-menu-label")?.textContent === "Export folder…");
    expect(entry).toBeDefined();
    openTab.mockClear();
    entry!.click();
    expect(exportFolder).toHaveBeenCalledTimes(1);
    expect(exportFolder).toHaveBeenCalledWith("papers/A");
    expect(openTab).toHaveBeenCalledWith("library");
    document.querySelectorAll(".ls-menu").forEach((n) => n.remove());
  });

  it("6.1 Export folder… passes the path of a nested folder", () => {
    const { slot, exportFolder } = mount(["papers/A"]);
    slot.querySelector<HTMLElement>('[data-path="papers/A/B"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const entry = [...document.querySelectorAll<HTMLElement>(".ls-menu-item")].find((i) => i.querySelector(".ls-menu-label")?.textContent === "Export folder…");
    entry!.click();
    expect(exportFolder).toHaveBeenCalledWith("papers/A/B");
    document.querySelectorAll(".ls-menu").forEach((n) => n.remove());
  });
});
