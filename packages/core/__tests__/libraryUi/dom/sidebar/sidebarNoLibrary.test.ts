/** @jest-environment jsdom */
// Tests the opt-in no-library state: Library shows a welcome view with the host's choices, Projects and Spaces a one-line note, until a library is set.
import { mountLibrarySidebar, type LibrarySidebarOptions, type SidebarSpaceActions } from "../../../../src/libraryUi/dom";
import type { SidebarLibraryChoice } from "../../../../src/libraryUi/index";
import { folders, papers, compact } from "./sidebarFixture";

const choices: SidebarLibraryChoice[] = [
  { id: "sync", label: "Dropbox", detail: "~/Dropbox/LabShelf", role: "place" },
  { id: "drive", label: "Google Drive", detail: "~/Google Drive/LabShelf", role: "place" },
  { id: "browse", label: "Or choose a folder…", role: "browse" },
  { id: "local", label: "Keep it local", detail: "~/LabShelf", role: "local" },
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
  it("draws the three headings; Library holds the welcome view, Projects and Spaces only the note", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    expect([...slot.querySelectorAll(".tree-section-label")].map((e) => e.textContent)).toEqual(["Library", "Projects", "Spaces"]);
    expect(slot.classList.contains("no-library")).toBe(true);
    const library = slot.querySelector('[data-pane="library"]')!.lastElementChild!;
    expect(library.textContent).toContain("Pick a folder for your LabShelf.");
    expect(library.textContent).toContain("These cloud folders are on this computer. Keep LabShelf in one to sync it between your computers and never lose it:");
    expect(library.querySelector(".tree-welcome-tip")).toBeNull();
    expect(buttons(library).map((b) => b.dataset["choice"])).toEqual(["sync", "drive", "local", "browse", "new"]);
    for (const id of ["projects", "spaces"]) {
      const body = slot.querySelector(`[data-pane="${id}"]`)!.lastElementChild!;
      expect(compact(body)).toBe("Choosealibraryfolderabovetostart.");
      expect(buttons(body)).toHaveLength(0);
    }
    expect(slot.querySelector('[data-tree="space-new"]')).toBeNull();
    expect(slot.querySelector('[data-tree="blank"]')).toBeNull();
    expect(slot.querySelector(".tree-group")).toBeNull();
  });

  it("draws places with their path under them, then the local folder and the browse link, and the rest as links after them", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    expect(slot.querySelector(".ls-btn")).toBeNull();
    const browse = slot.querySelector<HTMLElement>('.tree-welcome-places > [data-choice="browse"]')!;
    expect(browse.textContent).toBe("Or choose a folder…");
    expect(browse.previousElementSibling!.querySelector("button")!.textContent).toBe("Keep it local");
    const places = [...slot.querySelectorAll(".tree-welcome-place")];
    expect(places.map((p) => [p.querySelector("button")!.textContent, p.querySelector(".tree-welcome-detail")!.textContent])).toEqual([
      ["Dropbox", "~/Dropbox/LabShelf"], ["Google Drive", "~/Google Drive/LabShelf"], ["Keep it local", "~/LabShelf"],
    ]);
    expect([...slot.querySelectorAll(".tree-welcome-links button")].map((b) => b.textContent)).toEqual(["Create a new library"]);
  });

  it("shows the cloud tip instead of places when no cloud folder was found, and no links when there are none", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary([{ id: "a", label: "A", role: "browse" }]);
    expect(buttons(slot)).toHaveLength(1);
    expect(slot.querySelector(".tree-welcome-place")).toBeNull();
    expect(slot.querySelector(".tree-welcome-tip")!.textContent).toBe("No cloud folder found. Install iCloud, Google Drive or Dropbox and keep it there to sync between computers and never lose it.");
    expect(slot.querySelector(".tree-welcome-links")).toBeNull();
  });

  it("calls chooseLibrary with the id and activates no row", () => {
    const { slot, sidebar, chooseLibrary, actions, openHome } = mount();
    sidebar.setNoLibrary(choices);
    buttons(slot)[1]!.click();
    expect(chooseLibrary).toHaveBeenCalledTimes(1);
    expect(chooseLibrary).toHaveBeenCalledWith("drive");
    expect(actions.openFolder).not.toHaveBeenCalled();
    expect(openHome).not.toHaveBeenCalled();
  });

  it("calls chooseLibrary from the browse link and from a place", () => {
    const { slot, sidebar, chooseLibrary } = mount();
    sidebar.setNoLibrary(choices);
    slot.querySelector<HTMLElement>('[data-choice="browse"]')!.click();
    slot.querySelector<HTMLElement>(".tree-welcome-place button")!.click();
    expect(chooseLibrary.mock.calls).toEqual([["browse"], ["sync"]]);
  });

  it("shows only the heading of a collapsed section until it is toggled open", () => {
    const { slot, sidebar } = mount(["library"]);
    sidebar.setNoLibrary(choices);
    expect(buttons(slot)).toHaveLength(0);
    slot.querySelector<HTMLElement>('[data-section="library"]')!.click();
    expect(buttons(slot.querySelector('[data-pane="library"]')!)).toHaveLength(5);
  });

  it("wins over an open project", () => {
    const { slot, sidebar } = mount();
    sidebar.setOpenProject({ id: "p", name: "P", trees: [] } as never);
    sidebar.setNoLibrary(choices);
    expect(compact(slot.querySelector('[data-pane="projects"]')!.lastElementChild)).toBe("Choosealibraryfolderabovetostart.");
  });

  it("setLibrary restores the normal content", () => {
    const { slot, sidebar } = mount();
    sidebar.setNoLibrary(choices);
    sidebar.setLibrary(folders, papers);
    expect(buttons(slot)).toHaveLength(0);
    expect(slot.classList.contains("no-library")).toBe(false);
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
