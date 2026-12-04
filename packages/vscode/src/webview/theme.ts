// What every webview entry imports right after vscodeHost.css: copies VS Code's theme kind to <html data-theme> for the page's
// lifetime, and keeps Ctrl/Cmd+A in a text field from reaching VS Code, whose late select-all would eat the next typed character.
import { followVscodeTheme, keepSelectAllInPage } from "@labshelf/core/dom";

followVscodeTheme();
keepSelectAllInPage();
