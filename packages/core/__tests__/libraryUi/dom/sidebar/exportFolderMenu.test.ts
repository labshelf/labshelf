/**
 * @jest-environment jsdom
 */
// Tests the folder menu's Export folder… entry: shown only when the host passes the action, placed after Share as Link…
// and before Rename…, and calling the action with the folder's tree path.
import { fakeHost } from "../../../collab/dom/fakeHost";
import { mountLibrarySidebar } from "../../../../src/libraryUi/dom";
import { folder, folders, papers } from "./sidebarFixture";

function mountWith(withExport: boolean, sharing = false) {
  const exportFolder = jest.fn();
  const actions = {
    openFolder: jest.fn(), createFolder: jest.fn(), renameFolder: jest.fn(), removeFolder: jest.fn(), searchTag: jest.fn(),
    ...(withExport ? { exportFolder } : {}),
  };
  const slot = document.createElement("div");
  document.body.replaceChildren(slot);
  const sidebar = mountLibrarySidebar(slot, {
    actions, expanded: ["papers/A"], saveExpanded: jest.fn(), collapsed: [], saveCollapsed: jest.fn(),
    ...(sharing ? { sharing: fakeHost() } : {}),
  });
  sidebar.setLibrary(folders, papers);
  return { slot, actions, exportFolder };
}

const openMenu = (slot: HTMLElement, path: string): void => {
  folder(slot, path).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
};
const labels = (): string[] =>
  [...document.querySelectorAll(".ls-menu-item .ls-menu-label")].map((e) => e.textContent ?? "");
const item = (label: string): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>(".ls-menu-item")].find((i) => i.querySelector(".ls-menu-label")?.textContent === label)!;

afterEach(() => {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  document.querySelectorAll(".ls-menu").forEach((n) => n.remove());
});

describe("the folder menu's Export folder…", () => {
  it("4.1a lists Export folder… when the host passes exportFolder", () => {
    const { slot } = mountWith(true);
    openMenu(slot, "papers/A");
    expect(labels()).toContain("Export folder…");
  });

  it("4.1a shows no Export folder… when the host passes no exportFolder", () => {
    const { slot } = mountWith(false);
    openMenu(slot, "papers/A");
    expect(labels().some((l) => l.startsWith("Export folder"))).toBe(false);
    expect(labels()).toContain("Rename…");
  });

  it("4.1a places Export folder… directly before Rename… when there is no Share as Link…", () => {
    const { slot } = mountWith(true);
    openMenu(slot, "papers/A");
    const l = labels();
    expect(l.indexOf("Export folder…")).toBe(l.indexOf("Rename…") - 1);
    expect(l).not.toContain("Share as Link…");
  });

  it("4.1a places Export folder… after Share as Link… and before Rename…", () => {
    const { slot } = mountWith(true, true);
    openMenu(slot, "papers/A");
    const l = labels();
    expect(l.indexOf("Share as Link…")).toBeGreaterThanOrEqual(0);
    expect(l.indexOf("Export folder…")).toBeGreaterThan(l.indexOf("Share as Link…"));
    expect(l.indexOf("Export folder…")).toBeLessThan(l.indexOf("Rename…"));
  });

  it("4.1a keeps the other folder entries when Export folder… is added", () => {
    const { slot } = mountWith(true);
    openMenu(slot, "papers/A");
    expect(labels()).toEqual(expect.arrayContaining(["Open", "New Subfolder…", "Rename…", "Delete Folder…"]));
  });

  it("4.1a Export folder… calls exportFolder with the folder's tree path", () => {
    const { slot, exportFolder } = mountWith(true);
    openMenu(slot, "papers/A");
    item("Export folder…").click();
    expect(exportFolder).toHaveBeenCalledTimes(1);
    expect(exportFolder).toHaveBeenCalledWith("papers/A");
  });

  it("4.1a Export folder… passes the path of a nested folder", () => {
    const { slot, exportFolder } = mountWith(true);
    openMenu(slot, "papers/A/B");
    item("Export folder…").click();
    expect(exportFolder).toHaveBeenCalledWith("papers/A/B");
  });

  it("4.1a choosing Export folder… does not rename or delete the folder", () => {
    const { slot, actions } = mountWith(true);
    openMenu(slot, "papers/Z");
    item("Export folder…").click();
    expect(actions.renameFolder).not.toHaveBeenCalled();
    expect(actions.removeFolder).not.toHaveBeenCalled();
  });
});
