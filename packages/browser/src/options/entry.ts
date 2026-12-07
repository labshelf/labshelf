// Mounts the shared Settings view on the options page, over the browser's storage; the address's #category opens that category.
import { findElement, mountSettingsTabView } from "@labshelf/core/dom";
import { StorageRingLogSink, applyTheme, createBrowserLogger } from "../platform";
import { getBrowserCellPorts } from "../helper/cellPorts";
import { runsOnSite } from "../platform/extensionPort";
import { createBrowserSettingsPort } from "./settingsPort";
import { OPTIONS_PANEL_IDS, createOptionsPanels } from "./settingsPanels";

const ring = new StorageRingLogSink();
const logger = createBrowserLogger(ring);

applyTheme();
// The options page has no library open, so Account shows as the Sharing card with a way to the library page.
// The all-sites grant belongs to the extension: the site's page does not list its card.
const panels = [...OPTIONS_PANEL_IDS.filter((id) => !(runsOnSite() && id === "siteAccess")), "accountLink"];
const port = createBrowserSettingsPort({ logger, panels, helper: getBrowserCellPorts(logger).helper });
const categoryOfHash = (): string => decodeURIComponent(location.hash.slice(1));
port.focus(categoryOfHash());
mountSettingsTabView(findElement("root"), port, { panels: createOptionsPanels({ logger, ring, saveSettings: port.saveSettings }) });
window.addEventListener("hashchange", () => port.focus(categoryOfHash()));
