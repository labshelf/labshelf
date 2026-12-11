// The shell's header: mode tabs, title and badge, the saved indicator, the Build button with the build state, Export and the show button.
import { renderElement, renderIcon, showMenu, type IconName } from "../../../ui/dom/index.js";
import { shellButton } from "./insertBar.js";
import type { DeckShellMode, ShellHeader, ShellHeaderSpec } from "./types.js";

const MODES: Record<DeckShellMode, { label: string; icon: IconName }> = {
  visual: { label: "Visual", icon: "eye" }, split: { label: "Split", icon: "panel-right" }, code: { label: "Code", icon: "code" },
  grid: { label: "Grid", icon: "grid" },
};

/** What the build state reads beside the Build button; nothing before any build. */
const BUILD_STATE = {
  none: undefined,
  building: ["loader", "Compiling…", "The build is running"],
  succeeded: ["check", "Updated", "The last build succeeded"],
  failed: ["warning", "Build failed", "Show the build's problems"],
} as const;

function exportControl(exports: NonNullable<ShellHeaderSpec["exports"]>): HTMLElement[] {
  if (exports.length === 0) return [];
  if (exports.length === 1) {
    const [only] = exports;
    return [shellButton(only!.icon, `Export ${only!.label}`, "dw-header-button", () => only!.run())];
  }
  return [shellButton("download", "Export", "dw-header-button", (button) => showMenu(button, exports.map((entry) => ({ label: entry.label, icon: entry.icon, onSelect: () => entry.run() }))))];
}

/**
 * The Build button and the build state beside it, wired to the hooks; undefined when the shell has no build step. Build runs a build in
 * every state but building, so a failed build can be run again; the state is text, and after a failure a button that shows the problems.
 */
function buildControls(hooks: ShellHeaderSpec["build"]): { build: HTMLButtonElement; state: HTMLElement; set: ShellHeader["setBuild"] } | undefined {
  if (!hooks) return undefined;
  const build = renderElement("button", { type: "button", class: "dw-build", "data-state": "none", title: "Save and build the PDF" });
  build.innerHTML = renderIcon("refresh");
  build.append(renderElement("span", { text: "Build" }));
  build.addEventListener("mousedown", (event) => event.preventDefault());
  build.addEventListener("click", () => { if (!build.disabled) hooks.run(); });
  const state = renderElement("span", { class: "dw-build-state", role: "status", "data-state": "none", hidden: true });
  const set: ShellHeader["setBuild"] = ({ state: next, errors }) => {
    build.dataset["state"] = next;
    build.disabled = next === "building";
    state.dataset["state"] = next;
    const shown = BUILD_STATE[next];
    state.hidden = !shown;
    if (!shown) { state.replaceChildren(); return; }
    const [icon, text, title] = shown;
    const holder = next === "failed" ? renderElement("button", { type: "button", class: "dw-build-problems", title }) : renderElement("span", { class: "dw-build-text", title });
    holder.innerHTML = renderIcon(icon);
    holder.append(renderElement("span", { text: next === "failed" && errors > 0 ? `Errors (${errors})` : text }));
    if (next === "failed") {
      holder.addEventListener("mousedown", (event) => event.preventDefault());
      holder.addEventListener("click", () => hooks.showProblems());
    }
    state.replaceChildren(holder);
  };
  return { build, state, set };
}

export function createShellHeader(spec: ShellHeaderSpec): ShellHeader {
  const modes = spec.modes ?? [];
  const tabButtons = modes.length >= 2
    ? modes.map((mode) => {
      const button = shellButton(MODES[mode].icon, MODES[mode].label, "dw-mode", () => spec.onMode?.(mode));
      button.setAttribute("role", "tab");
      button.dataset["mode"] = mode;
      const title = spec.modeTitles?.[mode];
      if (title) button.title = title;
      return button;
    })
    : [];
  const tabs = tabButtons.length > 0 ? [renderElement("div", { class: "dw-modes", role: "tablist", "aria-label": "Mode" }, ...tabButtons)] : [];
  const saved = spec.saved === undefined ? undefined : renderElement("span", { class: "dw-check dw-saved" });
  const build = buildControls(spec.build);
  const setSaved = (next: boolean): void => {
    if (!saved) return;
    saved.dataset["saved"] = String(next);
    saved.textContent = next ? "Saved" : "Unsaved changes";
  };
  const setBuild: ShellHeader["setBuild"] = (state) => build?.set(state);
  const element = renderElement("header", { class: "dw-header" },
    ...tabs,
    renderElement("span", { class: "dw-title", text: spec.title }),
    renderElement("span", { class: "dw-badge", text: spec.badge }),
    renderElement("span", { class: "dw-spacer" }),
    ...(saved ? [saved] : []),
    ...(build ? [build.build, build.state] : []),
    ...exportControl(spec.exports ?? []),
    ...(spec.show ? [shellButton(spec.show.icon, spec.show.label, "dw-header-button dw-primary", () => spec.show!.run())] : []));
  if (spec.saved !== undefined) setSaved(spec.saved);
  setBuild({ state: "none", errors: 0 });
  return {
    element,
    setMode(mode) { for (const button of tabButtons) button.setAttribute("aria-selected", String(button.dataset["mode"] === mode)); },
    setBuild,
    setSaved,
  };
}
