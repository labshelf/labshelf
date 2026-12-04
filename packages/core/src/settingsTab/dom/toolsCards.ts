// The Tools and Caches cards of the Settings view: one row per program LabShelf runs (the copy in use, the system and LabShelf copies, the choice
// between them, the actions with their progress, a confirm before Remove, the libraries of Python, R and TeX, and the Wolfram Engine's guided install),
// and one row per cache with Clear and Clear all. Both read a ToolsPort.
import { renderElement, renderIcon, renderSettingRow, renderSettingsSection, type IconName } from "../../ui/dom/index.js";
import { formatBytes } from "../../library/record.js";
import { isLibraryName, type ToolAction, type ToolActivity, type ToolCache, type ToolLibrariesState, type ToolPreference, type ToolsPort, type ToolsState, type ToolStatus } from "../../tools/toolsModel.js";
import { moveWithArrows } from "./settingsControls.js";
import { renderStatusLine } from "./settingsText.js";

const ACTIONS: Record<ToolAction, { label: string; icon: IconName }> = {
  install: { label: "Install", icon: "download" },
  reinstall: { label: "Reinstall", icon: "refresh" },
  remove: { label: "Remove…", icon: "trash" },
  test: { label: "Test", icon: "play" },
  reveal: { label: "Reveal", icon: "folder-open" },
  installAllPackages: { label: "Install all packages", icon: "download" },
  installTexLive: { label: "Switch to full TeX Live", icon: "download" },
  activate: { label: "Activate", icon: "play" },
  checkLicence: { label: "Check licence", icon: "refresh" },
  installLibrary: { label: "Install", icon: "download" },
  removeLibrary: { label: "Remove", icon: "trash" },
};

/** Actions the Wolfram guide shows in its own steps rather than in the row's buttons. */
const GUIDE_ACTIONS: readonly ToolAction[] = ["activate", "checkLicence"];

const WOLFRAM_ENGINE_URL = "https://www.wolfram.com/engine/";
const WOLFRAM_TERMS_URL = "https://legal.wolfram.com/terms/wolfram-engine/";
/** Wolfram's own install commands, shown to copy; LabShelf never runs them or downloads the installer. */
const WOLFRAM_COMMANDS: readonly string[] = ["brew install --cask wolfram-engine", "winget install WolframEngine"];

const CHOICES: ReadonlyArray<{ value: ToolPreference; label: string }> = [
  { value: "automatic", label: "Automatic" }, { value: "system", label: "System" }, { value: "labshelf", label: "LabShelf" },
];

/** What the two sources mean, shown under each row's "System or LabShelf?" disclosure. */
export const SOURCE_EXPLANATION: readonly string[] = [
  "System: installed by you in system folders, shared with other programs and updated by you. It takes no extra disk and has your libraries, but its version is whatever is installed and an update may break a build.",
  "LabShelf: installed by LabShelf in its tools folder, pinned and checked, kept apart from the rest of the computer; LabShelf can update, reinstall and remove it. It works without setup, but takes disk space and starts with only the basics.",
  "Automatic uses the system copy when one is found, else LabShelf's.",
];

function describeInUse(tool: ToolStatus): string {
  if (tool.inUse === "system" && tool.system) return `In use: system${tool.system.version ? ` ${tool.system.version}` : ""} at ${tool.system.path}`;
  if (tool.inUse === "labshelf") return `In use: LabShelf's${tool.labshelf.version ? ` ${tool.labshelf.version}` : ""}${tool.labshelf.path ? ` at ${tool.labshelf.path}` : ""}`;
  if (tool.preference === "system") return "System chosen, but none was found on this computer.";
  if (tool.preference === "labshelf") return "LabShelf chosen, but LabShelf's copy is not installed.";
  return "Not found on this computer.";
}

function describeCopies(tool: ToolStatus): string[] {
  const lines = [tool.system ? `System: ${tool.system.version ?? "version unknown"} at ${tool.system.path}` : "System: not found"];
  const { labshelf } = tool;
  if (labshelf.installed) lines.push(`LabShelf: ${labshelf.version ?? "installed"}${labshelf.bytes === undefined ? "" : ` · ${formatBytes(labshelf.bytes)}`}`);
  else if (labshelf.installable) lines.push(`LabShelf: not installed${labshelf.downloadBytes ? ` · about ${formatBytes(labshelf.downloadBytes)} to download` : ""}`);
  else lines.push("LabShelf cannot install it.");
  if (tool.detail) lines.push(tool.detail);
  // The TeX order changed: under Automatic a found system TeX now wins over LabShelf's.
  if (tool.id === "tex" && tool.preference === "automatic" && tool.inUse === "system" && labshelf.installed) {
    lines.push("A system TeX was found, so builds use it. Choose LabShelf to build with LabShelf's TeX.");
  }
  return lines;
}

function renderChoice(tool: ToolStatus, port: ToolsPort): HTMLElement {
  const group = renderElement("div", { class: "st-segmented", role: "radiogroup", "aria-label": `Which ${tool.name} to use` });
  for (const choice of CHOICES) {
    const on = tool.preference === choice.value;
    const button = renderElement("button", { type: "button", role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1", "data-value": choice.value, text: choice.label });
    button.addEventListener("click", () => { if (!on) void port.setPreference(tool.id, choice.value); });
    group.append(button);
  }
  group.addEventListener("keydown", (event) => moveWithArrows(group, event));
  return group;
}

function actionButton(action: ToolAction, disabled: boolean, onClick: () => void, title?: string): HTMLButtonElement {
  const spec = ACTIONS[action];
  const button = renderElement("button", { class: `ls-btn${action === "remove" ? " st-btn-danger" : ""}`, type: "button", html: renderIcon(spec.icon), "data-action": action });
  button.append(renderElement("span", { text: spec.label }));
  button.disabled = disabled;
  if (title) button.title = title;
  button.addEventListener("click", onClick);
  return button;
}

/** The confirm Remove asks for, with the space it frees; LabShelf's Python warns that pix2tex's environment is built on it. */
function renderConfirm(tool: ToolStatus, state: ToolsState, onYes: () => void, onNo: () => void): HTMLElement {
  const pix2tex = tool.id === "python" && state.tools.some((other) => other.id === "pix2tex" && other.labshelf.installed)
    ? " pix2tex's environment depends on it and stops working until Python is installed again." : "";
  const freed = `${tool.labshelf.bytes === undefined ? "" : ` This frees ${formatBytes(tool.labshelf.bytes)}.`}${pix2tex}`;
  const yes = renderElement("button", { class: "ls-btn st-btn-danger", type: "button", text: "Remove", "data-confirm": "yes" });
  const no = renderElement("button", { class: "ls-btn", type: "button", text: "Cancel", "data-confirm": "no" });
  yes.addEventListener("click", onYes);
  no.addEventListener("click", onNo);
  return renderElement("div", { class: "st-tool-confirm", role: "alertdialog", "aria-label": `Remove ${tool.name}` },
    renderElement("span", { text: `Remove LabShelf's ${tool.name}?${freed}` }), yes, no);
}

function renderProgress(activity: ToolActivity | undefined): HTMLElement | null {
  if (activity?.state !== "running") return null;
  const bar = renderElement("progress", { class: "st-tool-progress", max: "1", "aria-label": activity.message ?? "Working" });
  if (activity.fraction !== undefined) bar.value = activity.fraction;
  return renderElement("div", { class: "st-tool-running" }, bar, renderElement("span", { text: activity.message ?? "Working…" }));
}

/** What the libraries section keeps across redraws: which are open, the filter typed, and the library whose removal waits for a confirm. */
interface LibraryView { open: Set<string>; filter: Map<string, string>; confirming: Map<string, string> }

function renderLibraryList(tool: ToolStatus, list: ToolLibrariesState | undefined, port: ToolsPort, view: LibraryView, busy: boolean, redraw: () => void): HTMLElement[] {
  if (!list) return [renderElement("p", { class: "st-tool-line", text: "Reading…" })];
  if ("error" in list) return [renderElement("p", { class: "st-tool-line", "data-tone": "error", text: list.error })];
  const parts: HTMLElement[] = [];
  if (list.note) parts.push(renderElement("p", { class: "st-tool-line", "data-note": "libraries", text: list.note }));
  if (list.count !== undefined) parts.push(renderElement("p", { class: "st-tool-line", text: `${list.count} packages installed.` }));
  if (list.canChange) {
    const field = renderElement("input", { class: "ls-input", type: "text", placeholder: "Package name", "aria-label": `Install a ${tool.name} package`, "data-library-install": "" });
    const install = renderElement("button", { class: "ls-btn", type: "button", html: renderIcon("download"), "data-library-action": "install" });
    install.append(renderElement("span", { text: "Install" }));
    install.disabled = busy;
    const error = renderElement("span", { class: "st-tool-line", "data-tone": "error" });
    install.addEventListener("click", () => {
      const name = field.value.trim();
      if (!isLibraryName(name)) { error.textContent = "Letters, digits, dots, dashes and underscores only."; return; }
      void port.changeLibrary(tool.id, "install", name);
    });
    parts.push(renderElement("div", { class: "settings-actions st-library-install" }, field, install, error));
  }
  if (list.libraries.length === 0) return parts;
  const filterText = view.filter.get(tool.id) ?? "";
  const filter = renderElement("input", { class: "ls-input", type: "search", placeholder: "Filter", "aria-label": `Filter ${tool.name} packages`, value: filterText, "data-library-filter": "" });
  const items = renderElement("ul", { class: "st-library-list" });
  const fill = (): void => {
    const needle = (view.filter.get(tool.id) ?? "").toLowerCase();
    items.replaceChildren(...list.libraries.filter((library) => library.name.toLowerCase().includes(needle)).map((library) => {
      const item = renderElement("li", { "data-library": library.name },
        renderElement("span", { text: `${library.name} ${library.version}${library.origin === "R" ? " (built by R)" : ""}` }));
      if (!list.canChange) return item;
      if (view.confirming.get(tool.id) === library.name) {
        const yes = renderElement("button", { class: "ls-btn st-btn-danger", type: "button", text: "Remove", "data-confirm": "yes" });
        const no = renderElement("button", { class: "ls-btn", type: "button", text: "Cancel", "data-confirm": "no" });
        yes.addEventListener("click", () => { view.confirming.delete(tool.id); void port.changeLibrary(tool.id, "remove", library.name); redraw(); });
        no.addEventListener("click", () => { view.confirming.delete(tool.id); redraw(); });
        item.append(renderElement("span", { role: "alertdialog", "aria-label": `Remove ${library.name}` }, renderElement("span", { text: `Remove ${library.name}?` }), yes, no));
        return item;
      }
      const remove = renderElement("button", { class: "ls-btn st-btn-danger", type: "button", html: renderIcon("trash"), "aria-label": `Remove ${library.name}`, "data-library-action": "remove" });
      remove.disabled = busy;
      remove.addEventListener("click", () => { view.confirming.set(tool.id, library.name); redraw(); });
      item.append(remove);
      return item;
    }));
  };
  filter.addEventListener("input", () => { view.filter.set(tool.id, filter.value); fill(); });
  fill();
  parts.push(filter, items);
  return parts;
}

/** The row's libraries under a disclosure; opening it asks the port for the list of the copy in use. */
function renderLibraries(tool: ToolStatus, state: ToolsState, port: ToolsPort, view: LibraryView, redraw: () => void): HTMLElement | null {
  if (!tool.capabilities?.libraries || !tool.inUse) return null;
  const open = view.open.has(tool.id);
  const details = renderElement("details", { class: "st-tool-libraries", "data-libraries": tool.id }, renderElement("summary", { text: tool.id === "tex" ? "Packages" : "Libraries" }));
  details.open = open;
  details.addEventListener("toggle", () => {
    if (details.open === view.open.has(tool.id)) return;
    if (details.open) { view.open.add(tool.id); void port.listLibraries(tool.id); } else { view.open.delete(tool.id); }
  });
  if (open) details.append(...renderLibraryList(tool, state.libraries?.[tool.id], port, view, state.activity[tool.id]?.state === "running", redraw));
  return details;
}

/** The Wolfram Engine's guided install: Wolfram's page and commands, detect, activate in a terminal, check the licence, and the licence terms. */
function renderWolframGuide(tool: ToolStatus, port: ToolsPort, running: boolean): HTMLElement | null {
  if (tool.capabilities?.guide !== "wolframEngine") return null;
  const step = (...children: Array<Node | string | null>): HTMLElement => renderElement("li", {}, ...children);
  const commands = renderElement("span", {}, " Wolfram also lists ", ...WOLFRAM_COMMANDS.flatMap((command, index) => [index > 0 ? " or " : "", renderElement("code", { text: command })]), ".");
  const detect = renderElement("button", { class: "ls-btn", type: "button", text: "Detect", "data-guide": "detect" });
  detect.disabled = running;
  detect.addEventListener("click", () => { void port.refresh(); });
  const guideButton = (action: ToolAction): HTMLElement | null =>
    tool.actions.includes(action) ? actionButton(action, running, () => { void port.run(tool.id, action); }) : null;
  return renderElement("div", { class: "st-tool-guide", "data-guide": "wolframEngine" },
    renderElement("p", { class: "st-tool-line", text: "The free Wolfram Engine runs Mathematica cells. LabShelf cannot install it for you:" }),
    renderElement("ol", {},
      step(renderElement("a", { href: WOLFRAM_ENGINE_URL, target: "_blank", rel: "noreferrer", text: "Open the Wolfram Engine download page" }), " and install it.", commands),
      step("Detect it: ", detect),
      step("Activate it by signing in with your Wolfram ID in a terminal: ", guideButton("activate") ?? "available once it is detected."),
      step("Check the licence: ", guideButton("checkLicence") ?? "available once it is detected.")),
    renderElement("p", { class: "st-tool-line" }, "The Wolfram Engine has its own licence: free for personal and development use, not for production or for output used commercially or by an organisation. ",
      renderElement("a", { href: WOLFRAM_TERMS_URL, target: "_blank", rel: "noreferrer", text: "Read the terms" }), "."));
}

function renderToolRow(tool: ToolStatus, state: ToolsState, port: ToolsPort, confirming: Set<string>, view: LibraryView, redraw: () => void): HTMLElement {
  const activity = state.activity[tool.id];
  const running = activity?.state === "running";
  const tag = tool.inUse === "system" ? "System" : tool.inUse === "labshelf" ? "LabShelf" : "Not found";
  const head = [renderElement("span", { class: "st-tag", "data-tag": tag.toLowerCase().replace(" ", "-"), text: tag }),
    tool.locked ? renderElement("span", { class: "st-tag", "data-tag": "in-use", text: "In use" }) : null];
  const explain = renderElement("details", { class: "st-tool-explain" }, renderElement("summary", { text: "System or LabShelf?" }),
    ...SOURCE_EXPLANATION.map((text) => renderElement("p", { text })));
  const status = renderStatusLine();
  if (activity?.state === "done" && activity.text) status.show({ text: activity.text, tone: !activity.ok ? "error" : activity.warning ? "warning" : "ok" });
  const missing = !tool.inUse && !tool.labshelf.installable && tool.downloadUrl
    ? renderElement("p", { class: "st-tool-line" },
      renderElement("a", { href: tool.downloadUrl, target: "_blank", rel: "noreferrer", text: `Download ${tool.name} from its official site` }),
      tool.pathSetting ? " or set its path under Programs." : ".")
    : null;
  const guided = tool.capabilities?.guide !== undefined;
  const buttons = tool.actions.filter((action) => !(guided && GUIDE_ACTIONS.includes(action))).map((action) => {
    if (action === "remove") {
      return actionButton(action, running || tool.locked, () => { confirming.add(tool.id); redraw(); }, tool.locked ? "In use" : undefined);
    }
    return actionButton(action, running, () => { void port.run(tool.id, action); });
  });
  const confirm = confirming.has(tool.id) && !tool.locked
    ? renderConfirm(tool, state, () => { confirming.delete(tool.id); void port.run(tool.id, "remove"); redraw(); }, () => { confirming.delete(tool.id); redraw(); })
    : null;
  const controls = renderElement("div", { class: "st-tool-controls" },
    tool.preference ? renderChoice(tool, port) : null, renderElement("div", { class: "settings-actions" }, ...buttons));
  const row = renderSettingRow({
    label: tool.name, description: describeInUse(tool), stacked: true, head,
    after: [...describeCopies(tool).map((text) => renderElement("p", { class: "st-tool-line", text })), missing, renderWolframGuide(tool, port, running), explain,
      renderLibraries(tool, state, port, view, redraw), renderProgress(activity), confirm, status.element],
  }, controls);
  row.dataset["tool"] = tool.id;
  return row;
}

/** Mounts the Tools card: the shared tools folder, then one row per tool; returns what stops it. */
export function mountToolsCard(container: HTMLElement, port: ToolsPort): { dispose(): void } {
  const body = renderElement("div", { class: "st-tools" });
  const aside = renderElement("span", { class: "st-size st-heading-aside" });
  const section = renderSettingsSection({ title: "Programs LabShelf runs", description: "Which copy of each program is in use, where it is and the space LabShelf's copies take. Choose a copy, install, test or remove it." }, body);
  section.querySelector("h2")?.append(aside);
  container.append(section);
  const confirming = new Set<string>();
  const view: LibraryView = { open: new Set(), filter: new Map(), confirming: new Map() };
  let last: ToolsState | undefined;
  const draw = (): void => {
    if (!last) return;
    const state = last;
    const total = state.tools.reduce((sum, tool) => sum + (tool.labshelf.bytes ?? 0), 0);
    aside.textContent = `${formatBytes(total)} in ${state.toolsDir}`;
    body.replaceChildren(...state.tools.map((tool) => renderToolRow(tool, state, port, confirming, view, draw)));
  };
  const stop = port.watch((state) => { last = state; draw(); });
  return { dispose: () => { stop(); section.remove(); } };
}

function renderCacheRow(cache: ToolCache, port: ToolsPort, busy: boolean): HTMLElement {
  const clear = renderElement("button", { class: "ls-btn", type: "button", html: renderIcon("trash"), "aria-label": `Clear ${cache.label}` });
  clear.append(renderElement("span", { text: "Clear" }));
  clear.disabled = busy || cache.bytes === 0;
  clear.addEventListener("click", () => { void port.clearCache(cache.id); });
  const row = renderSettingRow({ label: cache.label, description: cache.description },
    renderElement("div", { class: "settings-actions" }, renderElement("span", { class: "st-size", text: formatBytes(cache.bytes) }), clear));
  row.dataset["cache"] = cache.id;
  return row;
}

/** Mounts the Caches card: one row per cache with its size and Clear, and Clear all with the total; returns what stops it. */
export function mountCachesCard(container: HTMLElement, port: ToolsPort): { dispose(): void } {
  const body = renderElement("div", { class: "st-caches" });
  const aside = renderElement("span", { class: "st-size st-heading-aside" });
  const status = renderStatusLine();
  const all = renderElement("button", { class: "ls-btn", type: "button", html: renderIcon("trash"), "data-cache": "all" });
  all.append(renderElement("span", { text: "Clear all" }));
  all.addEventListener("click", () => { void port.clearCache("all"); });
  const section = renderSettingsSection({ title: "Caches and disk use", description: "Files LabShelf keeps to work faster. None holds your data; each is downloaded or rebuilt when needed. Your own dictionary words are never cleared." },
    body, renderElement("div", { class: "settings-actions st-caches-all" }, all), status.element);
  section.querySelector("h2")?.append(aside);
  container.append(section);
  const stop = port.watch((state) => {
    const busy = state.activity.cache?.state === "running";
    const total = state.caches.reduce((sum, cache) => sum + cache.bytes, 0);
    aside.textContent = `${formatBytes(total)} in total`;
    all.disabled = busy || total === 0;
    body.replaceChildren(...state.caches.map((cache) => renderCacheRow(cache, port, busy)));
    const activity = state.activity.cache;
    status.show(activity?.state === "done" ? { text: activity.text, tone: activity.ok ? "ok" : "error" } : busy ? { text: "Clearing…", tone: "idle" } : undefined);
  });
  return { dispose: () => { stop(); section.remove(); } };
}
