/** @jest-environment jsdom */
// Checks that the reader sidebar opens notes without creating a separate paper-details panel.
import { Sidebar } from "../../../src/reader/dom/sidebar";

it("keeps reader notes in the left sidebar and leaves Details to the host", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const panel = () => ({ el: document.createElement("div"), onShow: jest.fn(), onHide: jest.fn() });
  const panels = { annotations: panel(), notes: panel() };
  const sidebar = new Sidebar(panels);
  sidebar.select("notes");
  expect(sidebar.state).toMatchObject({ open: true, tab: "notes" });
  expect(panels.notes.onShow).toHaveBeenCalledTimes(1);
  expect(document.querySelector("#sidebar")?.contains(panels.notes.el)).toBe(true);
  expect(document.querySelector(".rd-details")).toBeNull();
  sidebar.toggle();
  expect(panels.notes.onHide).toHaveBeenCalledTimes(1);
});

it("holds only the annotations and the notes; the outline and the pages are not sidebar tabs", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const panel = () => ({ el: document.createElement("div"), onShow: jest.fn(), onHide: jest.fn() });
  const sidebar = new Sidebar({ annotations: panel(), notes: panel() });
  const labels = [...document.querySelectorAll<HTMLButtonElement>('#sidebar [role="tab"]')].map((b) => b.getAttribute("aria-label"));
  expect(labels).toEqual(["Highlights", "Notes"]);
  sidebar.toggle();
  expect(sidebar.state.tab).toBe("annotations");
});

it("draws one header row with the tabs, the shown tab's actions and the paper button", () => {
  document.body.innerHTML = '<div id="app"><aside id="sidebar"></aside><div id="sidebar-resizer"></div><main id="pdf-shell"></main></div>';
  const button = (label: string) => Object.assign(document.createElement("button"), { ariaLabel: label });
  const exportButton = button("Export");
  const addButton = button("New note");
  const panel = (actions: HTMLElement[]) => ({ el: document.createElement("div"), actions, onShow: jest.fn(), onHide: jest.fn() });
  const sidebar = new Sidebar({ annotations: panel([exportButton]), notes: panel([addButton]) });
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
  const sidebar = new Sidebar({ annotations: panel(), notes: panel() });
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
