// The browser's own cards in Settings: where the library is read from, whether LabShelf may read publisher sites, the proxy and resolver lists, LabShelf Helper with the Tools and Caches cards it serves, the recent log, and the Sharing card the options page shows in place of Account.
import { createDebouncer, formatError, type ILogger } from "@labshelf/core";
import {
  createToneLine, renderActionButton, renderElement, renderInlineCode, renderSettingRow, renderSettingsSection, type SettingsPanelMount,
} from "@labshelf/core/dom";
import { createBrowserLatexHelper, createHelperSetupSection } from "../helper";
import { readPlatformInfo } from "../platform/platformInfo";
import { readSettings, type ExtensionSettings, type StorageRingLogSink } from "../platform";
import { createProxySection, createResolverSection, type EditableListSection } from "./resolverSection";
import { canPickFolder, describeSourceReason, pickLibraryFolder, refreshLibraryLocation } from "../storage/library";
import { readLibraryLocation, type LibraryLocation } from "../storage";
import { createShareSection } from "./shareSection";
import { mountSiteAccessSection } from "./siteAccessSection";
import { createToolsPanels, helperCardPanel } from "./toolsPanels";

const SAVE_DEBOUNCE_MS = 400;

function sourceRow(source: LibraryLocation): HTMLElement {
  if (source.kind === "folder") {
    const via = source.via === "helper" ? " (through LabShelf Helper)" : "";
    return renderSettingRow({ label: "Stored in" }, renderElement("span", {}, "Folder: ", renderInlineCode(source.name), via));
  }
  if (source.kind === "mirror") return renderSettingRow({ label: "Stored in" }, renderElement("span", { text: "Your Cloudflare Mirror (until this page closes)" }));
  const where = source.kind === "trial" ? "Trial library in this browser" : "No folder chosen";
  return renderSettingRow({ label: "Stored in", description: describeSourceReason(source) }, renderElement("span", { text: where }));
}

function createLibraryLocationSection(logger: ILogger): HTMLElement {
  const status = createToneLine();
  const row = renderElement("div");
  const show = (source: LibraryLocation): void => {
    row.replaceChildren(sourceRow(source));
    // A Helper folder is changed through the Helper's own folder dialog.
    if (canPickFolder() && (source.kind !== "folder" || source.via === "picked")) row.append(renderSettingRow({}, pick(source)));
  };
  const pick = (source: LibraryLocation): HTMLElement => renderActionButton({
    label: source.kind === "folder" ? "Choose another folder" : "Choose a folder on this computer", icon: "folder",
    onClick: async () => {
      try {
        const next = await pickLibraryFolder(logger);
        if (next) show(next);
      } catch (err) {
        await logger.error("options", err, { action: "pick library folder" });
        status.set("Could not use this folder", "error", formatError(err));
      }
    },
  });
  const check = renderActionButton({
    label: "Check again", icon: "refresh",
    onClick: async () => {
      status.set("Checking…", "idle");
      try {
        show(await refreshLibraryLocation(logger));
        status.set("", "idle");
      } catch (err) {
        await logger.error("options", err);
        status.set("Could not check", "error", formatError(err));
      }
    },
  });
  status.set("Checking…", "idle");
  readLibraryLocation().then(
    (source) => { show(source); status.set("", "idle"); },
    (err: unknown) => { void logger.error("options", err); status.set("Could not check", "error", formatError(err)); },
  );
  return renderSettingsSection({ title: "Library" }, row, renderSettingRow({}, check), status.element);
}

interface LogSection {
  element: HTMLElement;
  refresh(): Promise<void>;
}

function createLogSection(ring: StorageRingLogSink): LogSection {
  const log = renderElement("pre", { class: "settings-log", text: "Loading…" });
  return {
    element: renderSettingsSection({ title: "Recent log", description: "The last background events, for troubleshooting." }, log),
    async refresh() {
      const entries = await ring.recent();
      log.textContent = entries.length === 0
        ? "No log entries yet."
        : entries.map((e) => `${e.timestamp} [${e.level.toUpperCase()}] (${e.module}) ${e.message}`).join("\n");
    },
  };
}

export interface OptionsPanelDeps {
  logger: ILogger;
  ring: StorageRingLogSink;
  /** Stores a settings patch after the writes before it. */
  saveSettings(patch: Partial<ExtensionSettings>): Promise<void>;
}

/** A proxy or resolver list, filled from storage and saved as one settings key once the user pauses editing it. */
function listPanel(deps: OptionsPanelDeps, key: "proxies" | "customResolvers", create: (onChange: () => void) => EditableListSection): SettingsPanelMount {
  return (container) => {
    const save = createDebouncer(() => {
      const list = section.read();
      void deps.saveSettings({ [key]: list }).then(
        () => deps.logger.log("INFO", "options", `${key} saved`, { count: list.length }),
        (error: unknown) => deps.logger.error("options", error, { action: `save ${key}` }),
      );
    }, SAVE_DEBOUNCE_MS);
    const section = create(() => save.call());
    container.append(section.element);
    void readSettings().then((settings) => section.fill(settings[key]));
  };
}

function logPanel(ring: StorageRingLogSink): SettingsPanelMount {
  return (container) => {
    const log = createLogSection(ring);
    container.append(log.element);
    void log.refresh();
  };
}

/** The cards every browser Settings page has; the page adds `account` or `accountLink`. */
export function createOptionsPanels(deps: OptionsPanelDeps): Record<string, SettingsPanelMount> {
  const { logger } = deps;
  // One Helper client for the page, made on first use, so the setup, Helper, Tools and Caches cards share one connection.
  let client: ReturnType<typeof createBrowserLatexHelper> | undefined;
  const helper = (): ReturnType<typeof createBrowserLatexHelper> => (client ??= createBrowserLatexHelper(logger));
  return {
    libraryLocation: (container) => { container.append(createLibraryLocationSection(logger)); },
    siteAccess: (container) => ({ dispose: mountSiteAccessSection(container) }),
    proxies: listPanel(deps, "proxies", createProxySection),
    resolvers: listPanel(deps, "customResolvers", createResolverSection),
    ...createToolsPanels(helper, logger),
    "tools.helperManager": helperCardPanel(helper, logger),
    helperSetup: (container) => {
      container.append(createHelperSetupSection(helper(), {
        logger, getPlatformInfo: () => Promise.resolve(readPlatformInfo(navigator)), openUrl: (url) => { window.open(url, "_blank", "noopener"); },
      }));
    },
    log: logPanel(deps.ring),
    accountLink: (container) => { container.append(createShareSection(logger)); },
  };
}

/** The panels of `createOptionsPanels`, for the port's state. */
export const OPTIONS_PANEL_IDS = ["libraryLocation", "siteAccess", "proxies", "resolvers", "tools.managed", "advanced.caches", "tools.helperManager", "helperSetup", "log"] as const;
