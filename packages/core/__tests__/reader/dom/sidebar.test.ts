/** @jest-environment jsdom */
// Checks that the reader sidebar opens notes without creating a separate paper-details panel.
import { AnnotationsTab, Sidebar } from "../../../src/reader/dom/sidebar";

it("keeps reader notes in the left sidebar and leaves Details to the host", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const panel = () => ({ el: document.createElement("div"), onShow: jest.fn(), onHide: jest.fn() });
  const panels = { annotations: panel(), notes: panel(), glossary: panel() };
  const sidebar = new Sidebar(panels);
  sidebar.select("notes");
  expect(sidebar.state).toMatchObject({ open: true, tab: "notes" });
  expect(panels.notes.onShow).toHaveBeenCalledTimes(1);
  expect(document.querySelector("#sidebar")?.contains(panels.notes.el)).toBe(true);
  expect(document.querySelector(".rd-details")).toBeNull();
  sidebar.toggle();
  expect(panels.notes.onHide).toHaveBeenCalledTimes(1);
});

it("holds the annotations, the notes and the glossary; the outline and the pages are not sidebar tabs", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const panel = () => ({ el: document.createElement("div"), onShow: jest.fn(), onHide: jest.fn() });
  const sidebar = new Sidebar({ annotations: panel(), notes: panel(), glossary: panel() });
  const labels = [...document.querySelectorAll<HTMLButtonElement>('#sidebar [role="tab"]')].map((b) => b.getAttribute("aria-label"));
  expect(labels).toEqual(["Highlights", "Notes", "Glossary"]);
  sidebar.toggle();
  expect(sidebar.state.tab).toBe("annotations");
});

it("draws one header row with the tabs, the shown tab's actions and the paper button", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const button = (label: string) => Object.assign(document.createElement("button"), { ariaLabel: label });
  const exportButton = button("Export");
  const addButton = button("New note");
  const panel = (actions: HTMLElement[]) => ({ el: document.createElement("div"), actions, onShow: jest.fn(), onHide: jest.fn() });
  const sidebar = new Sidebar({ annotations: panel([exportButton]), notes: panel([addButton]), glossary: panel([]) });
  const head = document.querySelector<HTMLElement>("#sidebar .rd-sidebar-head")!;
  expect(document.querySelectorAll("#sidebar .rd-sidebar-head")).toHaveLength(1);
  expect(head.contains(exportButton) && head.contains(addButton)).toBe(true);
  expect(head.querySelector('[aria-label="Hide paper"]')).not.toBeNull();
  sidebar.select("annotations");
  expect(exportButton.closest<HTMLElement>("[hidden]")).toBeNull();
  expect(addButton.closest<HTMLElement>("[hidden]")).not.toBeNull();
  sidebar.select("notes");
  expect(exportButton.closest<HTMLElement>("[hidden]")).not.toBeNull();
  expect(addButton.closest<HTMLElement>("[hidden]")).toBeNull();
});

it("lets an open note's bar stand in for the header on the Notes tab, with the paper button at its end", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const panel = () => ({ el: document.createElement("div"), onShow: jest.fn(), onHide: jest.fn() });
  const sidebar = new Sidebar({ annotations: panel(), notes: panel(), glossary: panel() });
  sidebar.select("notes");
  const head = document.querySelector<HTMLElement>("#sidebar .rd-sidebar-head")!;
  const paper = head.querySelector<HTMLElement>('[aria-label="Hide paper"]')!;
  const bar = { el: document.createElement("div"), end: document.createElement("div") };
  bar.el.append(bar.end);
  sidebar.lendHeader(bar);
  expect(head.hidden).toBe(true);
  expect(bar.end.contains(paper)).toBe(true);
  sidebar.select("annotations");
  expect(head.hidden).toBe(false);
  expect(head.contains(paper)).toBe(true);
  sidebar.select("notes");
  sidebar.lendHeader(null);
  expect(head.hidden).toBe(false);
  expect(head.contains(paper)).toBe(true);
});

// QA 0.0.4 G09 H3: a highlight's trash asks before deleting, as a note's does, since a deleted highlight cannot be got back.
it("deletes a highlight from the Highlights tab only on a second click of its trash", () => {
  const post = jest.fn();
  const tab = new AnnotationsTab({ post } as never, jest.fn());
  document.body.replaceChildren(tab.el);
  tab.setAnnotations([{ id: "a1", type: "highlight", pageNumber: 1, color: "yellow", content: "Subsequent research broadened" } as never]);
  const trash = tab.el.querySelector<HTMLButtonElement>('button[aria-label="Delete annotation"]')!;
  trash.click();
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ command: "deleteAnnotation" }));
  trash.click();
  expect(post).toHaveBeenCalledWith({ command: "deleteAnnotation", id: "a1" });
  expect(post).toHaveBeenCalledTimes(1);
});


// QA 0.0.4 G54 H2: a highlight's row opens the same menu as the highlight on the page, to recolour it.
it("recolours a highlight from its row's colour dot", () => {
  const post = jest.fn();
  const tab = new AnnotationsTab({ post } as never, jest.fn());
  document.body.replaceChildren(tab.el);
  tab.setAnnotations([{ id: "a1", type: "highlight", pageNumber: 5, color: "yellow", content: "Shelves bend." } as never]);
  tab.el.querySelector<HTMLButtonElement>('button[aria-label="Highlight colour and actions"]')!.click();
  [...document.querySelectorAll<HTMLButtonElement>(".ls-menu-item")].find((b) => b.textContent?.trim() === "Pink")!.click();
  expect(post).toHaveBeenCalledWith({ command: "updateAnnotation", id: "a1", color: "pink" });
});

it("shows the Glossary tab's panel when its tab is chosen", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const panel = () => ({ el: document.createElement("div"), onShow: jest.fn(), onHide: jest.fn() });
  const panels = { annotations: panel(), notes: panel(), glossary: panel() };
  const sidebar = new Sidebar(panels);
  document.querySelector<HTMLButtonElement>('#sidebar [role="tab"][aria-label="Glossary"]')!.click();
  expect(sidebar.state).toMatchObject({ open: true, tab: "glossary" });
  expect(panels.glossary.onShow).toHaveBeenCalledTimes(1);
  expect(panels.glossary.el.hidden).toBe(false);
  expect(panels.notes.el.hidden).toBe(true);
});
