/** @jest-environment jsdom */
// Tests the opt-in no-library state: the three sections show a message and the host's choice buttons until a library is set.
import { mountLibrarySidebar, type LibrarySidebarOptions, type SidebarSpaceActions } from "../../../../src/libraryUi/dom";
import type { SidebarLibraryChoice } from "../../../../src/libraryUi/index";
import { folders, papers, compact } from "./sidebarFixture";

const choices: SidebarLibraryChoice[] = [
  { id: "sync", label: "Dropbox", detail: "~/Dropbox/LabShelf", group: "Synced across your computers" },
  { id: "default", label: "Home folder", detail: "~/LabShelf", group: "This computer only" },
  { id: "browse", label: "Choose another folder…", group: "Other" },
  { id: "new", label: "Create a new library", group: "Other" },
];

function mount(collapsed: string[] = []) {
  const actions = { openFolder: jest.fn(), createFolder: jest.fn(), renameFolder: jest.fn(), removeFolder: jest.fn(), searchTag: jest.fn() };
  const chooseLibrary = jest.fn();
  const openHome = jest.fn();
  const spaces = { openHome, openCatalog: jest.fn(), openSpace: jest.fn(), openPaper: jest.fn(), newSpace: jest.fn() } as unknown as SidebarSpaceActions;
  const projects = { open: jest.fn(), menu: jest.fn(), browseTemplates: jest.fn(), allProjects: jest.fn(), newBlank: jest.fn(), addExisting: jest.fn() } as unknown as NonNullable<LibrarySidebarOptions["projects"]>;
  const slot = document.createElement("div");
  document.body.replaceChildren(slot);
  const sidebar = mountLibrarySidebar(slot, { actions, expanded: [], saveExpanded: jest.fn(), collapsed, saveCollapsed: jest.fn(), projects, spaces, chooseLibrary });
  return { slot, sidebar, chooseLibrary, actions, openHome, spaces };
}

const buttons = (el: ParentNode): HTMLElement[] => [...el.querySelectorAll<HTMLElement>("button[data-choice]")];

describe("no-library state", () => {
  it("draws the three headings, each body with the title, the message and one button per choice", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    expect([...slot.querySelectorAll(".tree-section-label")].map((e) => e.textContent)).toEqual(["Library", "Projects", "Spaces"]);
    for (const id of ["library", "projects", "spaces"]) {
      const body = slot.querySelector(`[data-pane="${id}"]`)!.lastElementChild!;
      expect(body.querySelector(".tree-empty-title")!.textContent).toBe("Choose where to keep your papers");
      expect(body.textContent).toContain("Your PDFs and notes go in this folder. You can move it later.");
      expect(buttons(body).map((b) => b.dataset["choice"])).toEqual(["sync", "default", "browse", "new"]);
      expect(compact(buttons(body)[0]!)).toBe("Dropbox~/Dropbox/LabShelf");
      expect(compact(buttons(body)[0]!.querySelector(".tree-empty-detail"))).toBe("~/Dropbox/LabShelf");
      expect(compact(buttons(body)[1]!)).toBe("Homefolder~/LabShelf");
      expect(compact(buttons(body)[1]!.querySelector(".tree-empty-detail"))).toBe("~/LabShelf");
      expect(buttons(body)[2]!.querySelector(".tree-empty-detail")).toBeNull();
    }
    expect(slot.querySelector('[data-tree="space-new"]')).toBeNull();
    expect(slot.querySelector('[data-tree="blank"]')).toBeNull();
    expect(slot.querySelector(".tree-group")).toBeNull();
  });

  it("draws a group heading once per change of group, before the first choice of that group", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    for (const id of ["library", "projects", "spaces"]) {
      const actions = slot.querySelector(`[data-pane="${id}"]`)!.querySelector(".tree-empty-actions")!;
      const drawn = [...actions.children].map((e) => (e.classList.contains("tree-empty-group") ? `# ${e.textContent}` : (e as HTMLElement).dataset["choice"]));
      expect(drawn).toEqual(["# Synced across your computers", "sync", "# This computer only", "default", "# Other", "browse", "new"]);
    }
  });

  it("draws no heading for choices without a group", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary([{ id: "a", label: "A" }, { id: "b", label: "B" }]);
    expect(slot.querySelector(".tree-empty-group")).toBeNull();
    expect(buttons(slot)).toHaveLength(6);
  });

  it("calls chooseLibrary with the id and activates no row", () => {
    const { slot, sidebar, chooseLibrary, actions, openHome } = mount();
    sidebar.setNoLibrary(choices);
    buttons(slot)[1]!.click();
    expect(chooseLibrary).toHaveBeenCalledTimes(1);
    expect(chooseLibrary).toHaveBeenCalledWith("default");
    expect(actions.openFolder).not.toHaveBeenCalled();
    expect(openHome).not.toHaveBeenCalled();
  });

  it("clicking the detail text counts as clicking its button", () => {
    const { slot, sidebar, chooseLibrary } = mount();
    sidebar.setNoLibrary(choices);
    slot.querySelector<HTMLElement>(".tree-empty-detail")!.click();
    expect(chooseLibrary).toHaveBeenCalledWith("sync");
  });

  it("shows only the heading of a collapsed section until it is toggled open", () => {
    const { slot, sidebar } = mount(["projects"]);
    sidebar.setNoLibrary(choices);
    expect(buttons(slot.querySelector('[data-pane="projects"]')!)).toHaveLength(0);
    expect(buttons(slot)).toHaveLength(8);
    slot.querySelector<HTMLElement>('[data-section="projects"]')!.click();
    expect(buttons(slot.querySelector('[data-pane="projects"]')!)).toHaveLength(4);
  });

  it("wins over an open project", () => {
    const { slot, sidebar } = mount();
    sidebar.setOpenProject({ id: "p", name: "P", trees: [] } as never);
    sidebar.setNoLibrary(choices);
    expect(buttons(slot.querySelector('[data-pane="projects"]')!)).toHaveLength(4);
  });

  it("setLibrary restores the normal content", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    sidebar.setLibrary(folders, papers);
    expect(buttons(slot)).toHaveLength(0);
    expect(slot.querySelector("[data-all-papers]")).not.toBeNull();
    expect(slot.querySelector('[data-tree="space-new"]')).not.toBeNull();
  });

  it("setNoLibrary(null) restores the normal content", () => {
    const { slot, sidebar } = mount();
    sidebar.setLibrary(folders, papers);
    sidebar.setNoLibrary(choices);
    expect(slot.querySelector("[data-all-papers]")).toBeNull();
    sidebar.setNoLibrary(null);
    expect(buttons(slot)).toHaveLength(0);
    expect(slot.querySelector("[data-all-papers]")).not.toBeNull();
  });

  it("leaves the sidebar without a Library section until set", () => {
    const { slot } = mount();
    expect(slot.querySelector('[data-section="library"]')).toBeNull();
  });
});
