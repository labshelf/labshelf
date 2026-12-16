// Shows and hides the two side panes of the viewer: both show beside the file when there is room, and open over it one at a time when there is not.
import { renderElement, renderIcon, type IconName } from "../../ui/dom/index.js";

interface SidePane {
  button: HTMLButtonElement;
  open(): void;
  /** Puts away a pane that covers the file; one beside it stays. */
  tuckAway(): void;
}

export interface SidePanes { left: SidePane; right: SidePane; destroy(): void }

/** Below this width source-viewer.css lays the panes over the file. */
const NARROW_PX = 760;

export function createSidePanes(root: HTMLElement, panes: { left: HTMLElement; right: HTMLElement }): SidePanes {
  const isNarrow = (): boolean => root.clientWidth > 0 && root.clientWidth < NARROW_PX;
  const isOpen = { left: true, right: true };
  let narrow = false;
  const buttons = new Map<string, HTMLButtonElement>();
  const draw = (): void => {
    for (const side of ["left", "right"] as const) {
      panes[side].hidden = !isOpen[side];
      buttons.get(side)?.setAttribute("aria-pressed", String(isOpen[side]));
    }
  };
  const create = (side: "left" | "right", label: string, short: string, icon: IconName): SidePane => {
    // The short name shows while the panes lie over the file, where nothing else tells that they exist.
    const button = renderElement("button", { type: "button", class: `ls-icon-btn sv-pane-btn sv-pane-btn-${side}`, "aria-label": label, title: label },
      renderElement("span", { class: "sv-pane-icon", html: renderIcon(icon) }), renderElement("span", { class: "sv-pane-label", text: short }));
    const set = (open: boolean): void => {
      if (open && isNarrow()) isOpen[side === "left" ? "right" : "left"] = false;
      isOpen[side] = open;
      draw();
    };
    button.addEventListener("click", () => {
      set(!isOpen[side]);
      if (isOpen[side] && isNarrow()) panes[side].querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.focus();
    });
    panes[side].addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || !isNarrow()) return;
      set(false);
      button.focus();
    });
    buttons.set(side, button);
    return { button, open: () => set(true), tuckAway: () => { if (isNarrow()) set(false); } };
  };
  const left = create("left", "Files and outline", "Files", "folder");
  const right = create("right", "Notes", "Notes", "note");
  const adapt = (): void => {
    if (isNarrow() === narrow) return;
    narrow = !narrow;
    isOpen.left = !narrow;
    isOpen.right = !narrow;
    draw();
  };
  const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(adapt);
  observer?.observe(root);
  draw();
  adapt();
  return { left, right, destroy: () => observer?.disconnect() };
}
