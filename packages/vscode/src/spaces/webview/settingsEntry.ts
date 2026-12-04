// Mounts the shared Settings view (entry of dist/settings/settings.js), with its Account category and the Tools and Caches cards, over the VS Code messaging transport.
import "@labshelf/core/styles/tokens.css";
import "@labshelf/core/styles/code-themes.css";
import "@labshelf/core/styles/vscodeHost.css";
import "@labshelf/core/styles/toast.css";
import "../../webview/theme.js";
import "@labshelf/core/styles/base.css";
import "@labshelf/core/styles/settings.css";
import "@labshelf/core/styles/account.css";
import "@labshelf/core/styles/settings-tab.css";
import {
  createAccountClient, createSettingsTabClient, createToolsClient, type AccountToHost, type HostToAccount, type HostToSettingsTab, type HostToTools,
  type SettingsTabToHost, type ToolsToHost,
} from "@labshelf/core";
import { findElement, mountAccountSections, mountCachesCard, mountSettingsTabView, mountToolsCard } from "@labshelf/core/dom";
import { createWebviewTransport } from "../../webview/index.js";

// One webview API, two transports: each client reads only its own messages from the shared channel.
const api = acquireVsCodeApi();
const account = createAccountClient(createWebviewTransport<AccountToHost, HostToAccount>(api));
// The Tools and Caches cards share one client; the host lists their panels only where it serves the tools messages.
const tools = createToolsClient(createWebviewTransport<ToolsToHost, HostToTools>(api));
mountSettingsTabView(findElement("root"), createSettingsTabClient(createWebviewTransport<SettingsTabToHost, HostToSettingsTab>(api)), {
  panels: {
    account: (container) => mountAccountSections(container, account),
    "tools.managed": (container) => mountToolsCard(container, tools),
    "advanced.caches": (container) => mountCachesCard(container, tools),
  },
});
