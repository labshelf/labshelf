// Copies VS Code's theme kind to <html data-theme> for the page's lifetime; every webview entry imports it right after vscodeHost.css.
import { followVscodeTheme } from "@labshelf/core/dom";

followVscodeTheme();
