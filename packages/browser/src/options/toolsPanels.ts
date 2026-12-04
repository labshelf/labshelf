// The browser's Tools, Caches and LabShelf Helper cards: the core Tools and Caches cards over a ToolsPort that LabShelf Helper serves, a notice that
// points to the Helper's setup card when no Helper can serve them, and the Helper's own card with its version and connection.
import { createToolsClient, formatError, type HostToTools, type ILogger, type ToolsPort, type ToolsToHost } from "@labshelf/core";
import { helperCanManageTools, type HelperState, type IHelperTools, type ILatexHelper } from "@labshelf/core/helper";
import {
  mountCachesCard, mountToolsCard, renderElement, renderSettingRow, renderSettingsSection, type SettingsPanelMount,
} from "@labshelf/core/dom";

/** The helper client the Tools cards use: connect for the state, the tools tunnel for everything else. */
export type ToolsHelper = Pick<ILatexHelper, "connect"> & IHelperTools;

const HOST_NAMES = { helper: "LabShelf Helper", vscode: "the VS Code extension", terminal: "the terminal app" } as const;

/**
 * The ToolsPort over the Helper's tools tunnel. Calls resolve once sent; the state the Helper posts back updates the cards.
 * A send that fails (the Helper closed) is logged, and the cards keep the last state.
 */
export function createHelperToolsPort(helper: IHelperTools, logger: ILogger): ToolsPort {
  return createToolsClient({
    post: (message: ToolsToHost) => { helper.postTools(message).catch((error: unknown) => logger.error("options.tools", error, { type: message.type })); },
    subscribe: (listener: (message: HostToTools) => void) => helper.onTools(listener),
  });
}

/** Why the cards cannot run, as a sentence, or undefined when the Helper serves them. */
export function describeToolsUnavailable(state: HelperState | undefined): string | undefined {
  if (helperCanManageTools(state)) return undefined;
  if (state?.state === "ready") return `Update ${HOST_NAMES[state.host]} to manage tools from the browser.`;
  if (state?.state === "update-helper") return `Update ${state.host ? HOST_NAMES[state.host] : "LabShelf Helper"} to manage tools from the browser.`;
  if (state?.state === "update-extension") return "Update the LabShelf browser extension to manage tools.";
  return "Install LabShelf Helper to manage tools";
}

/** The notice shown in place of a card, with the way to the Helper's setup card in the Tools category. */
function renderUnavailable(title: string, reason: string): HTMLElement {
  const link = renderElement("a", { class: "ls-btn", href: "#tools", text: "Set up LabShelf Helper", "data-helper-setup": "" });
  return renderSettingsSection({ title, description: "The browser runs and installs programs through LabShelf Helper on this computer." },
    renderSettingRow({ label: reason }, link));
}

async function connectQuietly(helper: Pick<ILatexHelper, "connect">, logger: ILogger): Promise<HelperState | undefined> {
  try { return await helper.connect(); }
  catch (error) { await logger.log("INFO", "options.tools", "LabShelf Helper is not reachable", { reason: formatError(error) }); return undefined; }
}

/** A panel that mounts `mount` over the Helper's tools port when the Helper serves it, else the notice. */
export function helperToolsPanel(
  title: string, helper: () => ToolsHelper, port: () => ToolsPort, logger: ILogger, mount: (container: HTMLElement, port: ToolsPort) => unknown,
): SettingsPanelMount {
  return (container) => {
    const placeholder = renderSettingsSection({ title }, renderElement("p", { class: "settings-desc", text: "Connecting to LabShelf Helper…" }));
    container.append(placeholder);
    void connectQuietly(helper(), logger).then((state) => {
      placeholder.remove();
      const reason = describeToolsUnavailable(state);
      if (reason) { container.append(renderUnavailable(title, reason)); return; }
      mount(container, port());
    });
  };
}

/** The Tools and Caches cards of the browser, sharing one Helper client and one tools port. */
export function createToolsPanels(helper: () => ToolsHelper, logger: ILogger): Record<"tools.managed" | "advanced.caches", SettingsPanelMount> {
  let port: ToolsPort | undefined;
  const sharedPort = (): ToolsPort => (port ??= createHelperToolsPort(helper(), logger));
  return {
    "tools.managed": helperToolsPanel("Programs LabShelf runs", helper, sharedPort, logger, mountToolsCard),
    "advanced.caches": helperToolsPanel("Caches and disk use", helper, sharedPort, logger, mountCachesCard),
  };
}

/** The connection line of the Helper card. */
export function describeHelperConnection(state: HelperState | undefined): string {
  if (!state || state.state === "not-installed") return "Not connected. Install LabShelf Helper, or start it from the setup card.";
  if (state.state === "update-extension") return "Connected, but the browser extension is older than the Helper. Update the extension.";
  if (state.state === "update-helper") return `Connected, but ${state.host ? HOST_NAMES[state.host] : "LabShelf Helper"} is older than this extension. Update it.`;
  const via = state.host === "helper" ? "standalone" : `through ${HOST_NAMES[state.host]}`;
  return `Connected · version ${state.helperVersion} · ${via}${helperCanManageTools(state) ? "" : " · cannot manage tools yet"}`;
}

/** The Helper's card: whether it is connected, its version and the program that answers, with a way to check again and to the setup card. */
export function helperCardPanel(helper: () => Pick<ILatexHelper, "connect">, logger: ILogger): SettingsPanelMount {
  return (container) => {
    const line = renderElement("span", { class: "settings-desc", text: "Connecting…" });
    const check = renderElement("button", { class: "ls-btn", type: "button", text: "Check again" });
    const setup = renderElement("a", { class: "ls-btn", href: "#tools", text: "Setup", "data-helper-setup": "" });
    const refresh = async (): Promise<void> => {
      check.disabled = true;
      line.textContent = describeHelperConnection(await connectQuietly(helper(), logger));
      check.disabled = false;
    };
    check.addEventListener("click", () => void refresh());
    container.append(renderSettingsSection({ title: "LabShelf Helper", description: "The program the browser uses for LaTeX, code cells and the tools on this computer." },
      renderSettingRow({ label: "Connection" }, renderElement("div", { class: "settings-actions" }, line, check, setup))));
    void refresh();
  };
}
