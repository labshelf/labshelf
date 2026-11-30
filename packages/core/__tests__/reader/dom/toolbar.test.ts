/** @jest-environment jsdom */
// Tests the reader's bars: the toolbar buttons, the roving-tabindex tab strip and the preview build banner.
import { Toolbar, type ToolbarActions } from "../../../src/reader/dom/toolbar";
import { BuildBanner } from "../../../src/reader/dom/readerUi";
import { TabList } from "../../../src/reader/dom/elements";

function setupToolbar() {
  document.body.innerHTML = `<div id="pdf-shell"><div id="toolbar"></div></div>`;
  const noop = () => undefined;
  const actions: ToolbarActions = { toggleSidebar: noop, toggleNavigation: noop, previousPage: jest.fn(), nextPage: jest.fn(), toggleDetails: jest.fn(), selectTool: jest.fn(), selectColor: jest.fn(), openFind: noop, toggleBoxTool: noop, toggleEquationTool: noop, openAppearance: noop, openCheatsheet: noop };
  const toolbar = new Toolbar(document.createElement("div"), false, true, actions);
  return { toolbar, actions, root: document.getElementById("toolbar")! };
}

describe("Toolbar", () => {
  it("groups page navigation, annotation tools and panel controls without a title (names in aria-label: the hover card replaces the native title)", () => {
    const { root } = setupToolbar();
    const titles = [...root.querySelectorAll("button")].filter((b) => !b.closest("[hidden]")).map((b) => b.getAttribute("aria-label"));
    expect(root.querySelector(".rd-toolbar-title")).toBeNull();
    expect(titles).toEqual([
      "Annotations and notes (F4)", "Outline and pages (Ctrl+Alt+O)", "Previous page", "Next page", "Highlight", "Underline", "Add note", "Text box (Ctrl+Alt+B)", "Extract equation (Ctrl+Alt+E)", "Find (Ctrl+F)", "Appearance", "Keyboard shortcuts (?)", "Toggle LabShelf Details",
    ]);
  });
  it("opens the outline and pages under the navigation button", () => {
    const { actions, root } = setupToolbar();
    const toggle = jest.spyOn(actions, "toggleNavigation");
    const button = root.querySelector<HTMLButtonElement>('[aria-label="Outline and pages (Ctrl+Alt+O)"]')!;
    button.click();
    expect(toggle).toHaveBeenCalledWith(button);
  });
  it("navigates pages and disables the arrows at document boundaries", () => {
    const { toolbar, actions, root } = setupToolbar();
    const previous = root.querySelector<HTMLButtonElement>('[aria-label="Previous page"]')!;
    const next = root.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!;
    toolbar.setPageState(1, 3);
    expect(previous.disabled).toBe(true);
    next.click();
    expect(actions.nextPage).toHaveBeenCalledTimes(1);
    toolbar.setPageState(3, 3);
    expect(next.disabled).toBe(true);
    previous.click();
    expect(actions.previousPage).toHaveBeenCalledTimes(1);
    toolbar.setPageState(1, 1);
    expect(previous.disabled && next.disabled).toBe(true);
  });

  it("dispatches annotation tools and details, and reflects their state", () => {
    const { toolbar, actions, root } = setupToolbar();
    const underline = root.querySelector<HTMLButtonElement>('[aria-label="Underline"]')!;
    underline.click();
    expect(actions.selectTool).toHaveBeenCalledWith("underline");
    toolbar.setSelectionTool("underline");
    expect(underline.getAttribute("aria-pressed")).toBe("true");
    const details = root.querySelector<HTMLButtonElement>('[aria-label="Toggle LabShelf Details"]')!;
    details.click();
    expect(actions.toggleDetails).toHaveBeenCalledTimes(1);
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    underline.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("shows the colour picker only for highlight and underline, and keeps its selected colour", () => {
    const { toolbar, actions, root } = setupToolbar();
    const picker = root.querySelector<HTMLElement>(".rd-annotation-color")!;
    expect(picker.hidden).toBe(true);
    toolbar.setSelectionTool("highlight");
    expect(picker.hidden).toBe(false);
    picker.querySelector("button")!.click();
    const blue = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find((button) => button.textContent === "blue")!;
    blue.click();
    expect(actions.selectColor).toHaveBeenCalledWith("blue");
    expect(picker.querySelector(".rd-color-blue")).not.toBeNull();
    toolbar.setSelectionTool("underline");
    expect(picker.hidden).toBe(false);
    expect(picker.querySelector(".rd-color-blue")).not.toBeNull();
    toolbar.setSelectionTool("note");
    expect(picker.hidden).toBe(true);
    toolbar.setSelectionTool(null);
    expect(picker.hidden).toBe(true);
  });

});

type Id = "a" | "b" | "c";

function setupTabs(selected?: Id) {
  document.body.innerHTML = "";
  const onSelect = jest.fn();
  const tabs = new TabList<Id>(
    [{ id: "a", label: "Alpha", controls: "panel-a" }, { id: "b", label: "Beta" }, { id: "c", label: "Gamma" }],
    { label: "Letters", onSelect, ...(selected ? { selected } : {}) },
  );
  document.body.append(tabs.el);
  const buttons = [...tabs.el.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const key = (k: string) => tabs.el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  return { tabs, onSelect, buttons, key };
}

const selectedOf = (buttons: HTMLButtonElement[]) => buttons.map((b) => b.getAttribute("aria-selected"));
const tabIndexOf = (buttons: HTMLButtonElement[]) => buttons.map((b) => b.tabIndex);

describe("TabList", () => {
  it("renders a labelled tablist of tabs, the first one selected and the only one in the tab order", () => {
    const { tabs, buttons } = setupTabs();
    expect(tabs.el.getAttribute("role")).toBe("tablist");
    expect(tabs.el.getAttribute("aria-label")).toBe("Letters");
    expect(buttons.map((b) => b.textContent)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(selectedOf(buttons)).toEqual(["true", "false", "false"]);
    expect(tabIndexOf(buttons)).toEqual([0, -1, -1]);
    expect(tabs.selected).toBe("a");
  });

  it("links a tab to the panel it controls", () => {
    const { buttons } = setupTabs();
    expect(buttons[0]?.getAttribute("aria-controls")).toBe("panel-a");
    expect(buttons[1]?.hasAttribute("aria-controls")).toBe(false);
  });

  it("starts on the given tab without reporting a selection", () => {
    const { tabs, buttons, onSelect } = setupTabs("c");
    expect(tabs.selected).toBe("c");
    expect(tabIndexOf(buttons)).toEqual([-1, -1, 0]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("selects a tab on click", () => {
    const { tabs, buttons, onSelect } = setupTabs();
    buttons[1]?.click();
    expect(tabs.selected).toBe("b");
    expect(selectedOf(buttons)).toEqual(["false", "true", "false"]);
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  it("moves the selection and focus with arrow keys, wrapping, and with Home and End", () => {
    const { tabs, buttons, key } = setupTabs();
    key("ArrowLeft");
    expect(tabs.selected).toBe("c");
    expect(document.activeElement).toBe(buttons[2]);
    key("ArrowRight");
    expect(tabs.selected).toBe("a");
    key("End");
    expect(tabs.selected).toBe("c");
    key("Home");
    expect(tabs.selected).toBe("a");
    expect(tabIndexOf(buttons)).toEqual([0, -1, -1]);
  });

  it("leaves other keys alone", () => {
    const { tabs, key, onSelect } = setupTabs();
    expect(key("Enter")).toBe(true);
    expect(tabs.selected).toBe("a");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("hands out a tab's button by id", () => {
    const { tabs, buttons } = setupTabs();
    expect(tabs.button("b")).toBe(buttons[1]);
  });
});

function setupBanner() {
  document.body.innerHTML = `<div id="build-banner" hidden></div>`;
  return { banner: new BuildBanner(), root: document.getElementById("build-banner")! };
}

describe("BuildBanner", () => {
  it("clears and reports a reload failure", () => {
    const { banner, root } = setupBanner();
    banner.showReloadError("HTTP 500");
    banner.clear();
    expect(root.hidden).toBe(true);
    expect(root.childElementCount).toBe(0);
    banner.showReloadError("HTTP 404");
    expect(root.hidden).toBe(false);
    expect(root.textContent).toBe("Could not reload the PDF: HTTP 404");
  });
});
