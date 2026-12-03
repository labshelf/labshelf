/**
 * Declares the colour themes: the reader's page themes and the source editor's syntax themes, with the CSS each renders.
 */
import { PLOT_INVERT_FILTER, createDesignToken, type DesignToken } from "./tokens.js";

const READER_THEME_NAMES = ["dark", "light", "sepia", "high-contrast"] as const;
export type ReaderThemeName = (typeof READER_THEME_NAMES)[number];

/** A reader theme colours the paper only: the pages, the ink on them and the marks drawn over them. The chrome around the
 * pages (toolbar, sidebar, popovers) follows the host's theme through the --ls-* tokens, whatever the paper's theme. */
export interface ReaderTheme {
  /** Page background pdf.js paints. */
  page: string;
  /** Page text pdf.js paints; never a CSS variable, pdf.js reads it from `THEME_PRESETS`. */
  ink: string;
  findHit: string;
  findCurrent: string;
  /** Fill of a region another version of the paper shows differently. */
  change: string;
  /** CSS filter over a plot image drawn on the paper (a text-box note), whose stored ink is dark on a transparent background:
   * dark pages invert it, keeping hues. */
  plotFilter: string;
}

const DARK_FIND = { findHit: "rgba(255, 213, 0, .35)", findCurrent: "rgba(255, 140, 0, .6)", change: "rgba(255, 140, 0, .2)" };

export const READER_THEMES: Record<ReaderThemeName, ReaderTheme> = {
  dark: { page: "#1e1e1e", ink: "#e8e8e8", ...DARK_FIND, plotFilter: PLOT_INVERT_FILTER },
  light: { page: "#ffffff", ink: "#000000", ...DARK_FIND, plotFilter: "none" },
  sepia: { page: "#faf6ee", ink: "#3a2a1a", ...DARK_FIND, plotFilter: "none" },
  "high-contrast": {
    page: "#000000", ink: "#ffffff",
    findHit: "rgba(0, 255, 255, .4)", findCurrent: "rgba(255, 0, 255, .6)", change: "rgba(255, 0, 255, .3)",
    plotFilter: PLOT_INVERT_FILTER,
  },
};

/**
 * The reader's chrome tokens, the same in every paper theme: they point at the host's own tokens, so the toolbar, the
 * sidebar and the popovers keep the application's look while only the paper changes colour.
 */
const READER_CHROME_TOKENS: Record<string, string> = {
  "--ls-reader-bg": "var(--ls-sidebar-bg, var(--ls-bg))",
  "--ls-reader-card": "color-mix(in srgb, var(--ls-bg) 92%, var(--ls-fg))",
  "--ls-reader-surface": "var(--ls-widget-bg)",
  "--ls-reader-border": "var(--ls-border)",
  "--ls-reader-fg": "var(--ls-fg)",
  "--ls-reader-desc": "var(--ls-desc)",
  "--ls-reader-hover": "var(--ls-toolbar-hover)",
  "--ls-reader-active": "var(--ls-toolbar-active)",
  "--ls-reader-shadow": "var(--ls-popup-shadow)",
};

/** Every CSS custom property a paper theme sets, by name, for themes applied inline (custom themes). */
export function readerThemeCssVars(theme: ReaderTheme): Record<string, string> {
  return {
    "--ls-reader-page": theme.page,
    "--ls-reader-ink": theme.ink,
    "--ls-reader-find-hit": theme.findHit,
    "--ls-reader-find-current": theme.findCurrent,
    "--ls-reader-change": theme.change,
    "--ls-reader-plot-filter": theme.plotFilter,
  };
}

function themeDeclarations(theme: ReaderTheme): string[] {
  return Object.entries(readerThemeCssVars(theme)).map(([name, value]) => `  ${name}: ${value};`);
}

/** @returns the channels of a #rrggbb colour. */
export function parseHex(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** @returns the channels as #rrggbb. */
export function toHex(rgb: readonly number[]): string {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG 2 relative luminance (0..1) of a #rrggbb colour. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** True when a #rrggbb colour reads as light (WCAG relative luminance of at least 0.5). */
export function isLightColour(hex: string): boolean {
  return relativeLuminance(hex) >= 0.5;
}

/**
 * Builds a paper theme from a custom theme's page and ink (#rrggbb): the find colours and plot filter come from the light
 * or dark preset the page colour is closest to.
 */
export function deriveReaderTheme(page: string, ink: string): ReaderTheme {
  return { ...READER_THEMES[isLightColour(page) ? "light" : "dark"], page, ink };
}

// The reader marks its paper theme on <html data-pdf-theme>; dark is also the default before
// the attribute is set. A theme block declares only what differs from dark, which it inherits from :root.
// The chrome tokens sit in :root alone: they follow the host, never the paper.
// The swatches of the theme picker show every theme at once.
export function renderReaderThemesCss(): string {
  const swatches = READER_THEME_NAMES.flatMap((name) => [
    `  --ls-reader-swatch-${name}: ${READER_THEMES[name].page};`,
    `  --ls-reader-swatch-${name}-ink: ${READER_THEMES[name].ink};`,
  ]);
  const darkDeclarations = themeDeclarations(READER_THEMES.dark);
  const blocks = READER_THEME_NAMES.filter((name) => name !== "dark").flatMap((name) => [
    `[data-pdf-theme="${name}"] {`,
    ...themeDeclarations(READER_THEMES[name]).filter((line) => !darkDeclarations.includes(line)),
    "}",
    "",
  ]);
  const chrome = Object.entries(READER_CHROME_TOKENS).map(([name, value]) => `  ${name}: ${value};`);
  return [":root {", "  --ls-reader-toolbar-h: 38px;", ...chrome, ...darkDeclarations, ...swatches, "}", "", ...blocks].join("\n");
}

const CODE_ROLES = ["keyword", "command", "argument", "string", "number", "math", "comment", "heading", "reference", "bracket"] as const;
type SyntaxRole = (typeof CODE_ROLES)[number];

export const CODE_THEME_NAMES = ["labshelf", "one", "github", "catppuccin", "solarized"] as const;
export type SyntaxThemeId = (typeof CODE_THEME_NAMES)[number];

export interface CodeTheme {
  label: string;
  colors: Record<SyntaxRole, DesignToken>;
}

const defineCodeTheme = (label: string, dark: string[], light: string[]): CodeTheme => ({
  label,
  colors: Object.fromEntries(CODE_ROLES.map((role, i) => [role, createDesignToken(dark[i]!, light[i]!)])) as Record<SyntaxRole, DesignToken>,
});

// Colours follow each theme's published palette, in CODE_ROLES order; a few are darkened or lightened just enough
// to reach 4.5:1 on the app background, which every theme keeps.
export const CODE_THEMES: Record<SyntaxThemeId, CodeTheme> = {
  labshelf: defineCodeTheme("LabShelf",
    ["#c586c0", "#569cd6", "#4ec9b0", "#ce9178", "#b5cea8", "#dcdcaa", "#6a9955", "#569cd6", "#9cdcfe", "#ffd700"],
    ["#af00db", "#0000ff", "#267e97", "#a31515", "#098658", "#795e26", "#008000", "#800000", "#001080", "#0431fa"]),
  one: defineCodeTheme("One",
    ["#c678dd", "#61afef", "#d19a66", "#98c379", "#d19a66", "#56b6c2", "#838891", "#e06c75", "#e5c07b", "#abb2bf"],
    ["#a626a4", "#3b6edf", "#986801", "#418240", "#986801", "#017cb1", "#696c77", "#c64b40", "#9c6b01", "#383a42"]),
  github: defineCodeTheme("GitHub",
    ["#ff7b72", "#d2a8ff", "#79c0ff", "#a5d6ff", "#79c0ff", "#ffa657", "#8b949e", "#58a6ff", "#7ee787", "#c9d1d9"],
    ["#cf222e", "#8250df", "#0550ae", "#0a3069", "#0550ae", "#953800", "#6d7680", "#0550ae", "#116329", "#24292f"]),
  catppuccin: defineCodeTheme("Catppuccin",
    ["#cba6f7", "#89b4fa", "#fab387", "#a6e3a1", "#fab387", "#94e2d5", "#9399b2", "#f38ba8", "#f9e2af", "#bac2de"],
    ["#8839ef", "#1e66f5", "#c64e09", "#358524", "#c64e09", "#148087", "#717486", "#d20f39", "#a36815", "#5c5f77"]),
  solarized: defineCodeTheme("Solarized",
    ["#859900", "#2d8ed3", "#2aa198", "#2aa198", "#db5a99", "#7e82cb", "#839496", "#d46a3e", "#b58900", "#93a1a1"],
    ["#6c7c00", "#217ab9", "#22827b", "#22827b", "#d13581", "#686cbc", "#62777f", "#cb4b16", "#936f00", "#586e75"]),
};

/** The default theme as `code-<role>` tokens, rendered into the main dark and light blocks. */
export const CODE_THEME_TOKENS: Record<string, DesignToken> = Object.fromEntries(
  CODE_ROLES.map((role) => [`code-${role}`, CODE_THEMES.labshelf.colors[role]]),
);

// The library page marks the pick on <html data-code-theme>.
// TRAP: `:root[data-code-theme]` ties `:root[data-theme="light"]` in specificity and wins only by coming after it.
export function renderCodeThemesCss(): string {
  return CODE_THEME_NAMES.filter((name) => name !== "labshelf").flatMap((name) => {
    const { colors } = CODE_THEMES[name];
    return [
      `:root[data-code-theme="${name}"] {`, ...CODE_ROLES.map((role) => `  --ls-code-${role}: ${colors[role].value};`), "}", "",
      `:root[data-theme="light"][data-code-theme="${name}"] {`, ...CODE_ROLES.map((role) => `  --ls-code-${role}: ${colors[role].light};`), "}", "",
    ];
  }).join("\n");
}
