/**
 * Resolves "auto" against the OS colour scheme and writes the theme to <html data-theme>, where the design tokens read it.
 * Holds no storage; it also defines the auto → light → dark cycle and follows VS Code's theme kind in webviews.
 */

export type ThemePref = "auto" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

/** Resolves a preference against the OS colour scheme. */
export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref !== "auto") return pref;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Sets the resolved theme on <html data-theme>. */
export function applyThemeToDocument(theme: ResolvedTheme): void {
  document.documentElement.dataset["theme"] = theme;
}

/** The theme VS Code's body class names: light for `vscode-light` and `vscode-high-contrast-light`, dark otherwise. */
export function vscodeThemeOf(bodyClassName: string): ResolvedTheme {
  const classes = bodyClassName.split(/\s+/);
  return classes.includes("vscode-light") || classes.includes("vscode-high-contrast-light") ? "light" : "dark";
}

/**
 * Keeps <html data-theme> on the theme kind VS Code marks on a webview's <body>, so the light tokens apply in light themes.
 * VS Code rewrites the body class when the user switches theme; returns the function that stops following it.
 */
export function followVscodeTheme(doc: Document = document): () => void {
  const sync = (): void => {
    const theme = vscodeThemeOf(doc.body.className);
    if (doc.documentElement.dataset["theme"] !== theme) doc.documentElement.dataset["theme"] = theme;
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

/** The preference after `pref` in the auto → light → dark → auto cycle. */
export function deriveNextThemePref(pref: ThemePref): ThemePref {
  const next: Record<ThemePref, ThemePref> = { auto: "light", light: "dark", dark: "auto" };
  return next[pref];
}
