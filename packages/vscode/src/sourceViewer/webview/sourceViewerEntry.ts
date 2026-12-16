// Mounts the shared source viewer page over the webview messaging API (entry of dist/sourceViewer/sourceViewer.js); the extension host answers in sourceViewer/panel.ts.
import "@labshelf/core/styles/tokens.css";
import "@labshelf/core/styles/code-themes.css";
import "@labshelf/core/styles/vscodeHost.css";
import "@labshelf/core/styles/toast.css";
import "../../webview/theme.js";
import "@labshelf/core/styles/base.css";
import "@labshelf/core/styles/source-viewer.css";
import { findElement } from "@labshelf/core/dom";
import { mountSourceViewer } from "@labshelf/core/sourceViewer";
import type { HostToViewer, ViewerToHost } from "@labshelf/core";
import { createWebviewTransport } from "../../webview/index.js";

const transport = createWebviewTransport<ViewerToHost, HostToViewer>(acquireVsCodeApi());
mountSourceViewer(findElement("root"), { post: transport.post, onMessage: transport.subscribe });
