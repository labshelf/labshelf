// The Settings catalog: every category, card and item the Settings view can show, with the words it shows for them. Hosts report only which items they provide and their values; the labels live here so both apps read the same.
import type { IconName } from "../ui/icons/index.js";
import { CODE_FONTS, CODE_FONT_NAMES, CODE_THEMES, CODE_THEME_NAMES } from "../ui/tokens/index.js";
import { REQUEST_LANGUAGES, REQUEST_LANGUAGE_NAME } from "../libraryUi/index.js";

export type SettingsCategoryId = "general" | "reader" | "writing" | "cells" | "library" | "papers" | "account" | "ai" | "scanned" | "advanced";

export interface SettingsCategory {
  id: SettingsCategoryId;
  title: string;
  icon: IconName;
  description: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: "general", title: "General", icon: "gear", description: "Where your library lives and how LabShelf looks." },
  { id: "reader", title: "Reader", icon: "book-open", description: "How papers open, move and preview in the PDF reader." },
  { id: "writing", title: "Writing", icon: "edit", description: "Building LaTeX and Typst projects and the source editor." },
  { id: "cells", title: "Code cells", icon: "code", description: "The programs that run the code cells of your notes." },
  { id: "library", title: "Library", icon: "library", description: "How the library list is sorted and what it shows." },
  { id: "papers", title: "Finding papers", icon: "search", description: "How LabShelf looks for PDFs and asks authors for them." },
  { id: "account", title: "Account", icon: "user", description: "Your name, your Cloudflare connection and remote access to your library." },
  { id: "ai", title: "AI", icon: "sparkles", description: "Similar papers and the API keys AI features use." },
  { id: "scanned", title: "Scanned papers", icon: "scan-text", description: "Reading scanned PDFs and making them searchable." },
  { id: "advanced", title: "Advanced", icon: "wrench", description: "Helper programs, the browser connection and diagnostics." },
];

/**
 * How a setting is edited: a switch, a number, a line of text, a menu, a row of 2 to 4 buttons, a set of toggles,
 * a list of words, a path to a program or folder (with a Browse button and the host's found or not found status), or a secret that is
 * written but never read back.
 */
export type SettingsFieldKind = "switch" | "number" | "text" | "pick" | "segmented" | "multi" | "list" | "path" | "secret";

export interface SettingsOption {
  value: string;
  label: string;
  /** Shown under the control while this option is chosen. */
  description?: string;
}

interface ItemBase {
  /** Host-neutral id, e.g. `reader.vimKeys`; VS Code stores a configuration item at `labshelf.<id>`. */
  id: string;
  category: SettingsCategoryId;
  /** The card the item sits in, by its title. */
  group: string;
  label: string;
  /** Plain text where `code` spans read as inline code. */
  description: string;
  /** More words the search matches. */
  keywords?: string;
}

export interface SettingsFieldItem extends ItemBase {
  type: "field";
  kind: SettingsFieldKind;
  options?: readonly SettingsOption[];
  min?: number;
  max?: number;
  /** Written after a number, e.g. `ms`. */
  unit?: string;
  placeholder?: string;
  /** The id of a switch that must be on for this setting to act; the row is indented and dimmed while it is off. */
  dependsOn?: string;
  /** A path the user changes only through Browse, e.g. the library folder. */
  readOnly?: boolean;
  /** The Browse button's label; Browse… by default. */
  browseLabel?: string;
}

export interface SettingsActionItem extends ItemBase {
  type: "action";
  button: string;
  icon: IconName;
  dependsOn?: string;
}

/** A card a host mounts itself, such as the Account sections or the browser's proxy list. */
export interface SettingsPanelItem extends ItemBase {
  type: "panel";
}

export type SettingsItem = SettingsFieldItem | SettingsActionItem | SettingsPanelItem;

const options = (pairs: ReadonlyArray<readonly [string, string, string?]>): SettingsOption[] =>
  pairs.map(([value, label, description]) => (description ? { value, label, description } : { value, label }));

const general: SettingsItem[] = [
  {
    type: "field", kind: "path", id: "general.libraryFolder", category: "general", group: "Library", label: "Library folder", readOnly: true,
    browseLabel: "Change…", description: "The folder where LabShelf keeps your papers, notes and projects.", keywords: "location root",
  },
  { type: "panel", id: "libraryLocation", category: "general", group: "Library", label: "Library folder", description: "The folder this browser reads your library from.", keywords: "location root" },
  { type: "action", id: "library.move", category: "general", group: "Library", label: "Move library", button: "Move…", icon: "folder-move", description: "Move the library folder and everything in it to another place." },
  {
    type: "field", kind: "segmented", id: "appearance.theme", category: "general", group: "Appearance", label: "Theme", keywords: "dark light mode colour color",
    description: "The library, popup and this page follow the system by default.", options: options([["auto", "System"], ["light", "Light"], ["dark", "Dark"]]),
  },
  {
    type: "field", kind: "pick", id: "appearance.codeFont", category: "general", group: "Appearance", label: "Code font", keywords: "monospace typeface editor",
    description: "The font of source files and code cells.", options: CODE_FONT_NAMES.map((name) => ({ value: name, label: CODE_FONTS[name].label })),
  },
  {
    type: "field", kind: "pick", id: "appearance.codeTheme", category: "general", group: "Appearance", label: "Code colours", keywords: "syntax highlighting theme color",
    description: "The colours of LaTeX, Typst and code in the editor.", options: CODE_THEME_NAMES.map((name) => ({ value: name, label: CODE_THEMES[name].label })),
  },
];

const reader: SettingsItem[] = [
  {
    type: "field", kind: "pick", id: "reader.defaultZoom", category: "reader", group: "Opening papers", label: "Default zoom",
    description: "Zoom for a paper opened for the first time, and for Reset Zoom.",
    options: options([["page-width", "Fit width"], ["page-fit", "Fit page"], ["page-actual", "Actual size"], ["auto", "Automatic"]]),
  },
  { type: "field", kind: "switch", id: "reader.restorePosition", category: "reader", group: "Opening papers", label: "Reopen where I left off", description: "Reopen each paper at the page, zoom and sidebar state where you last read it." },
  { type: "field", kind: "switch", id: "reader.openBeside", category: "reader", group: "Opening papers", label: "Open beside the editor", keywords: "split", description: "Open papers in a split beside the current editor instead of in its place." },
  { type: "field", kind: "switch", id: "reader.toolbarAutoHide", category: "reader", group: "Opening papers", label: "Hide the toolbar while scrolling", description: "The toolbar comes back when you scroll up, point near the top or move the focus to it." },
  {
    type: "field", kind: "switch", id: "reader.vimKeys", category: "reader", group: "Keyboard", label: "Vim keys", keywords: "shortcuts navigation",
    description: "Single-key navigation: `j`/`k`, `d`/`u`, `gg`/`G`, `/`, `n`/`N`, `H`/`L`, `w`, `t`. The usual shortcuts keep working.",
  },
  { type: "field", kind: "switch", id: "reader.hoverPreviews", category: "reader", group: "Previews", label: "Hover previews", description: "Preview a citation, figure, equation, table or section when you point at its link." },
  { type: "field", kind: "number", id: "reader.hoverDelayMs", category: "reader", group: "Previews", label: "Delay before a preview opens", min: 0, max: 2000, unit: "ms", dependsOn: "reader.hoverPreviews", description: "How long the pointer rests on a link before its preview opens." },
  {
    type: "field", kind: "pick", id: "reader.citationStyle", category: "reader", group: "Copying", label: "Citation format", keywords: "copy with citation quote",
    description: "How Copy with citation writes the quote and its source.",
    options: options([
      ["pandoc", "Pandoc / Markdown", "> quote, then [@key, p. 12]"], ["latex", "LaTeX", "``quote'' \\cite[p.~12]{key}"],
      ["author-year", "Author and year", "\"quote\" (Silva et al., 2021, p. 12)"], ["citekey", "Cite key only", "quote @key"],
    ]),
  },
];

const writing: SettingsItem[] = [
  {
    type: "field", kind: "pick", id: "writing.autoCompile", category: "writing", group: "Building", label: "Compile the preview", keywords: "build auto latex typst",
    description: "When the PDF preview builds on its own.",
    options: options([
      ["typing", "While typing", "LaTeX sources are saved and built a moment after you stop typing; Typst follows every keystroke."],
      ["save", "When a file is saved", "The preview builds each time a source of the project is saved."], ["off", "Only when I ask", "The preview builds only with Build Project or Recompile."],
    ]),
  },
  { type: "field", kind: "switch", id: "writing.haltOnError", category: "writing", group: "Building", label: "Stop at the first error", description: "Stop a LaTeX build at its first error instead of building on despite errors." },
  {
    type: "field", kind: "pick", id: "writing.defaultEngine", category: "writing", group: "Building", label: "LaTeX engine", keywords: "pdflatex xelatex lualatex compiler",
    description: "The engine a LaTeX project builds with when it does not name its own.",
    options: options([["pdflatex", "pdfLaTeX"], ["xelatex", "XeLaTeX", "Needed for system fonts and most non-Latin scripts."], ["lualatex", "LuaLaTeX", "Like XeLaTeX, and scriptable in Lua."]]),
  },
  { type: "field", kind: "switch", id: "writing.mathPreview", category: "writing", group: "Editor", label: "Math preview", keywords: "equation typeset", description: "Typeset the math under the cursor or the pointer above it. Applies to editors opened afterwards." },
  { type: "field", kind: "switch", id: "writing.spelling", category: "writing", group: "Editor", label: "Spelling and style", keywords: "spell check grammar dictionary", description: "Check the spelling and simple style rules of your prose. English and Portuguese come with LabShelf; other languages download on request." },
  { type: "field", kind: "switch", id: "writing.inlinePreview", category: "writing", group: "Editor", label: "Show the PDF beside the source", keywords: "inline preview split", description: "Open a manuscript's source with its PDF preview beside it." },
];

const cells: SettingsItem[] = [
  { type: "field", kind: "path", id: "cells.pythonPath", category: "cells", group: "Programs", label: "Python", placeholder: "Automatic", keywords: "interpreter", description: "Runs Python cells. Empty: the first `python3` or `python` on PATH, then the Python LabShelf manages." },
  { type: "field", kind: "path", id: "cells.rscriptPath", category: "cells", group: "Programs", label: "R", placeholder: "Automatic", keywords: "rscript", description: "The `Rscript` that runs R cells. Empty: PATH and the usual install places." },
  { type: "field", kind: "path", id: "cells.wolframscriptPath", category: "cells", group: "Programs", label: "Mathematica", placeholder: "Automatic", keywords: "wolframscript wolfram", description: "The `wolframscript` that runs Mathematica cells. Empty: PATH and the usual install places." },
];

const library: SettingsItem[] = [
  {
    type: "field", kind: "pick", id: "library.defaultSort", category: "library", group: "Library list", label: "Sort by", keywords: "order",
    description: "The order of the library list. Sorting by a column you hide sorts by title instead.",
    options: options([["title", "Title"], ["creator", "Authors"], ["venue", "Venue"], ["year", "Year"], ["lastRead", "Last read"], ["status", "Status"]]),
  },
  { type: "field", kind: "segmented", id: "library.sortDirection", category: "library", group: "Library list", label: "Direction", description: "Ascending sorts A to Z and oldest first.", options: options([["asc", "Ascending"], ["desc", "Descending"]]) },
  {
    type: "field", kind: "multi", id: "library.columns", category: "library", group: "Library list", label: "Columns", keywords: "show hide fields",
    description: "The columns beside the title, which always shows.",
    options: options([["creator", "Authors"], ["venue", "Venue"], ["year", "Year"], ["lastRead", "Last read"], ["status", "Status"]]),
  },
  {
    type: "field", kind: "multi", id: "library.sidebarSections", category: "library", group: "Sidebar", label: "Sections", keywords: "projects",
    description: "What the library page sidebar shows. A hidden section loads nothing; one always stays on. Reload the library page to apply.",
    options: options([["library", "Library"], ["projects", "Projects"]]),
  },
];

const papers: SettingsItem[] = [
  { type: "field", kind: "text", id: "papers.contactEmail", category: "papers", group: "Open access", label: "Contact email", placeholder: "you@example.com", keywords: "unpaywall crossref", description: "Sent to Unpaywall and in the CrossRef User-Agent, as both services ask." },
  { type: "panel", id: "proxies", category: "papers", group: "Library proxies", label: "Library proxies", keywords: "institution ezproxy", description: "Your institution's proxy addresses for papers behind a paywall." },
  { type: "panel", id: "resolvers", category: "papers", group: "Custom resolvers", label: "Custom resolvers", keywords: "doi link", description: "Extra places to look for a paper's PDF by its DOI." },
  { type: "field", kind: "text", id: "papers.requesterName", category: "papers", group: "Asking authors", label: "Your name", placeholder: "Ada Lovelace", keywords: "request email", description: "Signs the email LabShelf drafts to an author when no PDF can be found. It never sends anything itself." },
  { type: "field", kind: "text", id: "papers.requesterAffiliation", category: "papers", group: "Asking authors", label: "Your affiliation", placeholder: "University of London", description: "Written under your name." },
  { type: "field", kind: "pick", id: "papers.requestLanguage", category: "papers", group: "Asking authors", label: "Email language", description: "The language of the drafted email.", options: REQUEST_LANGUAGES.map((value) => ({ value, label: REQUEST_LANGUAGE_NAME[value] })) },
];

const account: SettingsItem[] = [
  { type: "panel", id: "account", category: "account", group: "Account", label: "Account", keywords: "user name cloudflare relay remote access invitations email sign in", description: "Your name, Cloudflare, invitations and remote access." },
  { type: "panel", id: "accountLink", category: "account", group: "Account", label: "Account", keywords: "user name cloudflare relay remote access sharing", description: "Open the library page to manage your account." },
];

const ai: SettingsItem[] = [
  { type: "field", kind: "switch", id: "ai.enabled", category: "ai", group: "Similar papers", label: "Index paper text", keywords: "related embeddings", description: "Index the text of your papers so the Related tab can list similar ones." },
  { type: "action", id: "ai.rebuildIndex", category: "ai", group: "Similar papers", label: "Rebuild the index", button: "Rebuild", icon: "refresh", dependsOn: "ai.enabled", description: "Index every paper again, e.g. after importing many at once." },
  { type: "field", kind: "secret", id: "ai.anthropicKey", category: "ai", group: "API keys", label: "Anthropic", keywords: "claude api key", description: "Used to read equations from images. Stored on this device only." },
  { type: "field", kind: "secret", id: "ai.openaiKey", category: "ai", group: "API keys", label: "OpenAI", keywords: "gpt api key", description: "Used to read equations from images. Stored on this device only." },
];

const scanned: SettingsItem[] = [
  { type: "field", kind: "switch", id: "ocr.enabled", category: "scanned", group: "Text recognition", label: "Read scanned PDFs", keywords: "ocr tesseract", description: "Read a PDF optically when its text is missing or unreadable, so scans still give their title and authors." },
  { type: "field", kind: "switch", id: "ocr.makeSearchable", category: "scanned", group: "Text recognition", label: "Make scans searchable", dependsOn: "ocr.enabled", description: "After importing a scan, add an invisible text layer so you can search and select its text. The pages are not altered." },
  { type: "field", kind: "number", id: "ocr.maxPages", category: "scanned", group: "Text recognition", label: "Longest scan to read", min: 1, unit: "pages", dependsOn: "ocr.enabled", description: "Longer scans are not made searchable on import, since each page takes a few seconds." },
  { type: "field", kind: "list", id: "ocr.languages", category: "scanned", group: "Text recognition", label: "Languages", placeholder: "eng, por", dependsOn: "ocr.enabled", keywords: "tesseract", description: "Tesseract language codes, separated by commas. Each downloads once, on first use." },
  { type: "action", id: "library.makeSearchable", category: "scanned", group: "Text recognition", label: "Make the whole library searchable", button: "Start", icon: "search", dependsOn: "ocr.enabled", description: "Add a text layer to every scanned paper in the library that has none yet." },
];

const advanced: SettingsItem[] = [
  { type: "field", kind: "path", id: "equations.pix2texPython", category: "advanced", group: "Equations", label: "pix2tex Python", placeholder: "Automatic", keywords: "equation ocr", description: "A Python with `pix2tex` installed, to read equations from images. Empty: LabShelf's own install, then a Python on PATH that has it." },
  { type: "action", id: "decks.resetCalibration", category: "advanced", group: "Posters", label: "Ruler calibration", button: "Reset", icon: "undo-2", keywords: "poster ruler print", description: "The poster preview's ruler is calibrated once per device against a card." },
  { type: "action", id: "browser.connect", category: "advanced", group: "Browser", label: "Connect the browser extension", button: "Connect…", icon: "globe", keywords: "chrome firefox native host", description: "Let the LabShelf browser extension reach this library." },
  { type: "action", id: "browser.buildLatex", category: "advanced", group: "Browser", label: "LaTeX for the browser", button: "Set up…", icon: "download", keywords: "tex compile", description: "Let the browser extension build LaTeX projects with this computer's TeX." },
  { type: "panel", id: "helperSetup", category: "advanced", group: "LabShelf Helper", label: "LabShelf Helper", keywords: "latex python install native", description: "The helper program the browser uses for LaTeX, Python and your library folder." },
  { type: "panel", id: "log", category: "advanced", group: "Diagnostics", label: "Recent log", keywords: "debug errors", description: "The last messages LabShelf logged, to attach to a bug report." },
  { type: "action", id: "editor.openSettings", category: "advanced", group: "Diagnostics", label: "VS Code settings", button: "Open", icon: "external", keywords: "json", description: "See these settings in VS Code's own settings page, e.g. to set them per workspace." },
];

export const SETTINGS_ITEMS: readonly SettingsItem[] = [...general, ...reader, ...writing, ...cells, ...library, ...papers, ...account, ...ai, ...scanned, ...advanced];

const ITEMS_BY_ID = new Map(SETTINGS_ITEMS.map((item) => [item.id, item]));

export function findSettingsItem(id: string): SettingsItem | undefined {
  return ITEMS_BY_ID.get(id);
}

export function isSettingsCategory(value: unknown): value is SettingsCategoryId {
  return SETTINGS_CATEGORIES.some((category) => category.id === value);
}
