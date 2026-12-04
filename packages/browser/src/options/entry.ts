// Mounts the shared Settings view on the options page, over the browser's storage; the address's #category opens that category.
import { findElement, mountSettingsTabView } from "@labshelf/core/dom";
import { StorageRingLogSink, applyTheme, createBrowserLogger } from "../platform";
import { getBrowserCellPorts } from "../helper/cellPorts";
import { createBrowserSettingsPort } from "./settingsPort";
import { OPTIONS_PANEL_IDS, createOptionsPanels } from "./settingsPanels";

const ring = new StorageRingLogSink();
const logger = createBrowserLogger(ring);

applyTheme();
// The options page has no library open, so Account shows as the Sharing card with a way to the library page.
const port = createBrowserSettingsPort({ logger, panels: [...OPTIONS_PANEL_IDS, "accountLink"], helper: getBrowserCellPorts(logger).helper });
const categoryOfHash = (): string => decodeURIComponent(location.hash.slice(1));
port.focus(categoryOfHash());
mountSettingsTabView(findElement("root"), port, { panels: createOptionsPanels({ logger, ring, saveSettings: port.saveSettings }) });
window.addEventListener("hashchange", () => port.focus(categoryOfHash()));
