// Mounts the shared Settings view (entry of dist/settings/settings.js) over the VS Code messaging transport.
import "@labshelf/core/styles/tokens.css";
import "@labshelf/core/styles/code-themes.css";
import "@labshelf/core/styles/vscodeHost.css";
import "@labshelf/core/styles/base.css";
import "@labshelf/core/styles/settings.css";
import "@labshelf/core/styles/settings-tab.css";
import { createSettingsTabClient, type HostToSettingsTab, type SettingsTabToHost } from "@labshelf/core";
import { findElement, mountSettingsTabView } from "@labshelf/core/dom";
import { createWebviewTransport } from "../../webview/index.js";

const end = createWebviewTransport<SettingsTabToHost, HostToSettingsTab>(acquireVsCodeApi());
mountSettingsTabView(findElement("root"), createSettingsTabClient(end));
