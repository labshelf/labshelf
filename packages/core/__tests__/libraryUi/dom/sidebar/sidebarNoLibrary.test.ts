/** @jest-environment jsdom */
// Tests the opt-in no-library state: the three sections show a message and the host's choice buttons until a library is set.
import { mountLibrarySidebar, type LibrarySidebarOptions, type SidebarSpaceActions } from "../../../../src/libraryUi/dom";
import type { SidebarLibraryChoice } from "../../../../src/libraryUi/index";
import { folders, papers, compact } from "./sidebarFixture";

const choices: SidebarLibraryChoice[] = [
  { id: "browse", label: "Choose a folder" },
  { id: "default", label: "Use the default location", detail: "In your home folder" },
  { id: "new", label: "Create a new library" },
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
  it("draws the three headings, each body with the message and one button per choice", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    expect([...slot.querySelectorAll(".tree-section-label")].map((e) => e.textContent)).toEqual(["Library", "Projects", "Spaces"]);
    for (const id of ["library", "projects", "spaces"]) {
      const body = slot.querySelector(`[data-pane="${id}"]`)!.lastElementChild!;
      expect(body.textContent).toContain("Choose where your library lives to start.");
      expect(buttons(body).map((b) => b.dataset["choice"])).toEqual(["browse", "default", "new"]);
      expect(compact(buttons(body)[0]!)).toBe("Chooseafolder");
      expect(compact(buttons(body)[1]!.querySelector(".tree-empty-detail"))).toBe("Inyourhomefolder");
      expect(buttons(body)[0]!.querySelector(".tree-empty-detail")).toBeNull();
    }
    expect(slot.querySelector('[data-tree="space-new"]')).toBeNull();
    expect(slot.querySelector('[data-tree="blank"]')).toBeNull();
    expect(slot.querySelector(".tree-group")).toBeNull();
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
    expect(chooseLibrary).toHaveBeenCalledWith("default");
  });

  it("shows only the heading of a collapsed section until it is toggled open", () => {
    const { slot, sidebar } = mount(["projects"]);
    sidebar.setNoLibrary(choices);
    expect(buttons(slot.querySelector('[data-pane="projects"]')!)).toHaveLength(0);
    expect(buttons(slot)).toHaveLength(6);
    slot.querySelector<HTMLElement>('[data-section="projects"]')!.click();
    expect(buttons(slot.querySelector('[data-pane="projects"]')!)).toHaveLength(3);
  });

  it("wins over an open project", () => {
    const { slot, sidebar } = mount();
    sidebar.setOpenProject({ id: "p", name: "P", trees: [] } as never);
    sidebar.setNoLibrary(choices);
    expect(buttons(slot.querySelector('[data-pane="projects"]')!)).toHaveLength(3);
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
