// The Settings catalog: every category, card and item the Settings view can show, with the words it shows for them. Hosts report only which items they provide and their values; the labels live here so both apps read the same.
import type { IconName } from "../ui/icons/index.js";
import { CODE_FONTS, CODE_FONT_NAMES, CODE_THEMES, CODE_THEME_NAMES } from "../ui/tokens/index.js";
import { REQUEST_LANGUAGES, REQUEST_LANGUAGE_NAME } from "../libraryUi/index.js";
import type { SettingsTabValue } from "./settingsTab.js";

export type SettingsCategoryId = "general" | "account" | "library" | "papers" | "reader" | "writing" | "ai" | "tools" | "advanced";

export interface SettingsCategory {
  id: SettingsCategoryId;
  title: string;
  icon: IconName;
  description: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  { id: "general", title: "General", icon: "gear", description: "Where your library lives and how LabShelf looks." },
  { id: "account", title: "Account", icon: "user", description: "Your name, your Cloudflare connection and remote access to your library." },
  { id: "library", title: "Library", icon: "library", description: "The library list, new papers, deleting, and reading scanned PDFs." },
  { id: "papers", title: "Finding papers", icon: "search", description: "How LabShelf looks for PDFs and asks authors for them." },
  { id: "reader", title: "Reader", icon: "book-open", description: "How papers open, move and preview in the PDF reader." },
  { id: "writing", title: "Writing", icon: "edit", description: "Building LaTeX and Typst projects, the source editor, export and posters." },
  { id: "ai", title: "AI", icon: "sparkles", description: "Similar papers, reading images and the API keys AI features use." },
  { id: "tools", title: "Tools", icon: "package", description: "The programs LabShelf runs: Python, R, Mathematica, pix2tex, and the browser's helper." },
  { id: "advanced", title: "Advanced", icon: "wrench", description: "Diagnostics, disk use and library maintenance." },
];

/** Old category ids that hosts, links or commands may still ask for, and the category that now holds their settings. */
const LEGACY_CATEGORIES: Readonly<Record<string, SettingsCategoryId>> = { cells: "tools", scanned: "library" };


/**
 * How a setting is edited: a switch, a number, a line of text, a menu, a row of 2 to 4 buttons, a set of toggles,
 * a list of words, a path to a program or folder (with a Browse button and the host's found or not found status), a secret that is
 * written but never read back, or a row of colour swatches (each option's value is the colour).
 */
export type SettingsFieldKind = "switch" | "number" | "text" | "pick" | "segmented" | "multi" | "list" | "path" | "secret" | "swatch";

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
  /**
   * A preview of a setting that does not work yet: hidden until the view's Show upcoming settings switch is on, its control changes only the
   * view's own memory (nothing is saved or run), and the view marks it Preview in words.
   */
  mock?: boolean;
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
  /** A preview's starting value, since no host reports one. */
  default?: SettingsTabValue;
  /** A line under the control computed from the value, e.g. a cite key pattern's example. */
  example?: (value: SettingsTabValue) => string;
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

/** The sample cards the view draws itself for previews that need more than one row. */
export type SettingsMockCard = "managedTools" | "helperManager" | "caches";

/** A preview card with illustrative sample data, drawn by the view; `requiresPanel` shows it only where the host mounts that panel. */
export interface SettingsMockPanelItem extends ItemBase {
  type: "mockPanel";
  card: SettingsMockCard;
  requiresPanel?: string;
}

export type SettingsItem = SettingsFieldItem | SettingsActionItem | SettingsPanelItem | SettingsMockPanelItem;

const options = (pairs: ReadonlyArray<readonly [string, string, string?]>): SettingsOption[] =>
  pairs.map(([value, label, description]) => (description ? { value, label, description } : { value, label }));

const general: SettingsItem[] = [
  {
    type: "field", kind: "path", id: "general.libraryFolder", category: "general", group: "Library", label: "Library folder", readOnly: true,
    browseLabel: "Change…", description: "The folder where LabShelf keeps your papers, notes and projects.", keywords: "location root",
  },
  { type: "action", id: "library.move", category: "general", group: "Library", label: "Move library", button: "Move…", icon: "folder-move", description: "Move the library folder and everything in it to another place." },
  { type: "panel", id: "libraryLocation", category: "general", group: "Library", label: "Library folder", description: "The folder this browser reads your library from.", keywords: "location root" },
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
  {
    type: "field", kind: "swatch", id: "appearance.accent", category: "general", group: "Appearance", label: "Accent colour", mock: true, default: "#3b82f6", keywords: "color highlight",
    description: "The colour of buttons, switches and the selection.",
    options: options([["#3b82f6", "Blue"], ["#8b5cf6", "Violet"], ["#10b981", "Green"], ["#f59e0b", "Amber"], ["#ef4444", "Red"], ["#64748b", "Graphite"]]),
  },
  {
    type: "field", kind: "segmented", id: "appearance.density", category: "general", group: "Appearance", label: "Density", mock: true, default: "comfortable", keywords: "compact spacing",
    description: "Compact fits more rows in the library list and the sidebars.", options: options([["comfortable", "Comfortable"], ["compact", "Compact"]]),
  },
  {
    type: "field", kind: "segmented", id: "appearance.textSize", category: "general", group: "Appearance", label: "Interface text size", mock: true, default: "default", keywords: "font zoom",
    description: "The size of menus, lists and labels; papers keep their own zoom.", options: options([["small", "Small"], ["default", "Default"], ["large", "Large"]]),
  },
  { type: "action", id: "appearance.resetLayout", category: "general", group: "Appearance", label: "Reset layout", button: "Reset", icon: "undo-2", mock: true, keywords: "panes sidebar width", description: "Put panes, sidebars and column widths back where they started." },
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
  {
    type: "field", kind: "swatch", id: "reader.highlightColor", category: "reader", group: "New papers", label: "Highlight colour", mock: true, default: "#facc15", keywords: "annotation color",
    description: "The colour a highlight gets when you do not pick one.", options: options([["#facc15", "Yellow"], ["#4ade80", "Green"], ["#60a5fa", "Blue"], ["#f472b6", "Pink"], ["#c084fc", "Purple"]]),
  },
  {
    type: "field", kind: "pick", id: "reader.pageTheme", category: "reader", group: "New papers", label: "Page colours", mock: true, default: "original", keywords: "dark sepia invert",
    description: "How the pages of a paper opened for the first time look.", options: options([["original", "Original"], ["theme", "Follow the theme"], ["sepia", "Sepia"], ["dark", "Dark"]]),
  },
  { type: "field", kind: "segmented", id: "reader.scrollMode", category: "reader", group: "New papers", label: "Scrolling", mock: true, default: "vertical", description: "How the pages of a new paper follow each other.", options: options([["vertical", "Vertical"], ["horizontal", "Horizontal"], ["wrapped", "Wrapped"]]) },
  { type: "field", kind: "segmented", id: "reader.spread", category: "reader", group: "New papers", label: "Spreads", mock: true, default: "none", keywords: "two pages book", description: "Show pages one at a time or side by side, as in a book.", options: options([["none", "Single"], ["odd", "Odd"], ["even", "Even"]]) },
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
  { type: "field", kind: "number", id: "writing.compileDelayMs", category: "writing", group: "Building", label: "Compile delay while typing", mock: true, default: 800, min: 200, max: 5000, unit: "ms", keywords: "debounce", description: "How long LabShelf waits after the last keystroke before it builds a LaTeX preview." },
  { type: "field", kind: "switch", id: "writing.haltOnError", category: "writing", group: "Building", label: "Stop at the first error", description: "Stop a LaTeX build at its first error instead of building on despite errors." },
  {
    type: "field", kind: "pick", id: "writing.defaultEngine", category: "writing", group: "Building", label: "LaTeX engine", keywords: "pdflatex xelatex lualatex compiler",
    description: "The engine a LaTeX project builds with when it does not name its own.",
    options: options([["pdflatex", "pdfLaTeX"], ["xelatex", "XeLaTeX", "Needed for system fonts and most non-Latin scripts."], ["lualatex", "LuaLaTeX", "Like XeLaTeX, and scriptable in Lua."]]),
  },
  { type: "field", kind: "switch", id: "writing.mathPreview", category: "writing", group: "Editor", label: "Math preview", keywords: "equation typeset", description: "Typeset the math under the cursor or the pointer above it. Applies to editors opened afterwards." },
  { type: "field", kind: "switch", id: "writing.inlinePreview", category: "writing", group: "Editor", label: "Show the PDF beside the source", keywords: "inline preview split", description: "Open a manuscript's source with its PDF preview beside it." },
  { type: "field", kind: "switch", id: "writing.spelling", category: "writing", group: "Editor", label: "Spelling and style", keywords: "spell check grammar dictionary", description: "Check the spelling and simple style rules of your prose. English and Portuguese come with LabShelf; other languages download on request." },
  {
    type: "field", kind: "multi", id: "writing.styleRules", category: "writing", group: "Editor", label: "Style rules", mock: true, dependsOn: "writing.spelling", default: ["repeated", "doubleSpace", "spaceBefore"],
    keywords: "grammar lint", description: "What the style check marks besides spelling.",
    options: options([["repeated", "Repeated words"], ["doubleSpace", "Double spaces"], ["spaceBefore", "Space before punctuation"]]),
  },
  { type: "field", kind: "list", id: "writing.dictionary", category: "writing", group: "Editor", label: "Personal dictionary", mock: true, dependsOn: "writing.spelling", default: ["LabShelf", "pdfLaTeX", "Typst"], placeholder: "word, word", keywords: "spelling words", description: "Words the spelling check accepts, separated by commas." },
  { type: "field", kind: "path", id: "writing.texPath", category: "writing", group: "Building", label: "TeX distribution", mock: true, default: "", placeholder: "Automatic", keywords: "latexmk texlive mactex", description: "The folder with `latexmk` and the engines. Empty: PATH, then the TeX LabShelf manages." },
  { type: "field", kind: "path", id: "writing.pandocCsl", category: "writing", group: "Export with pandoc", label: "Citation style", mock: true, default: "", placeholder: "Chicago author-date", keywords: "csl citeproc word docx", description: "A CSL file that formats the citations of a Word, Markdown or HTML export." },
  { type: "field", kind: "path", id: "writing.pandocReferenceDocx", category: "writing", group: "Export with pandoc", label: "Word template", mock: true, default: "", placeholder: "pandoc's own", keywords: "reference.docx styles", description: "A `reference.docx` whose styles the Word export uses." },
  { type: "field", kind: "switch", id: "writing.pandocToc", category: "writing", group: "Export with pandoc", label: "Table of contents", mock: true, default: false, keywords: "toc", description: "Start exported documents with a table of contents." },
  { type: "action", id: "decks.resetCalibration", category: "writing", group: "Posters", label: "Ruler calibration", button: "Reset", icon: "undo-2", keywords: "poster ruler print", description: "The poster preview's ruler is calibrated once per device against a card." },
];

const tools: SettingsItem[] = [
  { type: "field", kind: "path", id: "cells.pythonPath", category: "tools", group: "Programs", label: "Python", placeholder: "Automatic", keywords: "interpreter", description: "Runs Python cells. Empty: the first `python3` or `python` on PATH, then the Python LabShelf manages." },
  { type: "field", kind: "path", id: "cells.rscriptPath", category: "tools", group: "Programs", label: "R", placeholder: "Automatic", keywords: "rscript", description: "The `Rscript` that runs R cells. Empty: PATH and the usual install places." },
  { type: "field", kind: "path", id: "cells.wolframscriptPath", category: "tools", group: "Programs", label: "Mathematica", placeholder: "Automatic", keywords: "wolframscript wolfram", description: "The `wolframscript` that runs Mathematica cells. Empty: PATH and the usual install places." },
  { type: "field", kind: "path", id: "equations.pix2texPython", category: "tools", group: "Programs", label: "pix2tex Python", placeholder: "Automatic", keywords: "equation ocr", description: "A Python with `pix2tex` installed, to read equations from images. Empty: LabShelf's own install, then a Python on PATH that has it." },
  { type: "field", kind: "number", id: "cells.timeoutSeconds", category: "tools", group: "Programs", label: "Stop a code cell after", min: 5, max: 86400, unit: "s", keywords: "timeout run cells", description: "A cell that runs longer is stopped and its session restarts, so a stuck program does not hold the note. Applies to the next run." },
  { type: "mockPanel", card: "managedTools", id: "tools.managed", category: "tools", group: "Managed tools", label: "Managed tools", mock: true, keywords: "install remove reinstall tex python pandoc chrome disk", description: "The programs LabShelf installs for you, where each one comes from and the space it takes." },
  { type: "mockPanel", card: "helperManager", requiresPanel: "helperSetup", id: "tools.helperManager", category: "tools", group: "LabShelf Helper", label: "LabShelf Helper", mock: true, keywords: "native update uninstall repair", description: "The helper's connection, updates and data folder." },
  { type: "panel", id: "helperSetup", category: "tools", group: "LabShelf Helper", label: "LabShelf Helper", keywords: "latex python install native", description: "The helper program the browser uses for LaTeX, Python and your library folder." },
  { type: "action", id: "browser.connect", category: "tools", group: "Browser", label: "Connect the browser extension", button: "Connect…", icon: "globe", keywords: "chrome firefox native host", description: "Let the LabShelf browser extension reach this library." },
  { type: "action", id: "browser.buildLatex", category: "tools", group: "Browser", label: "LaTeX for the browser", button: "Set up…", icon: "download", keywords: "tex compile", description: "Let the browser extension build LaTeX projects with this computer's TeX." },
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
  {
    type: "field", kind: "segmented", id: "library.newStatus", category: "library", group: "New papers", label: "Status of a new paper", mock: true, default: "unread", keywords: "import read",
    description: "The reading status a paper gets when it is imported.", options: options([["unread", "Unread"], ["reading", "Reading"], ["done", "Done"]]),
  },
  {
    type: "field", kind: "text", id: "library.citeKeyFormat", category: "library", group: "New papers", label: "Cite key format", mock: true, default: "[auth][year][title]", placeholder: "[auth][year][title]",
    keywords: "bibtex key pattern", description: "How a new paper's cite key is made from `[auth]`, `[Auth]`, `[year]`, `[title]` and any text.", example: citeKeyExample,
  },
  {
    type: "field", kind: "segmented", id: "library.onDuplicate", category: "library", group: "New papers", label: "When a paper is already in the library", mock: true, default: "ask", keywords: "duplicate import",
    description: "Importing a paper with the same DOI or title.", options: options([["ask", "Ask"], ["skip", "Skip"], ["import", "Import anyway"]]),
  },
  {
    type: "field", kind: "segmented", id: "library.deleteTo", category: "library", group: "Deleting", label: "Deleted papers go to", mock: true, default: "labshelf", keywords: "trash remove",
    description: "LabShelf's Trash keeps notes and highlights with the paper, so a restore brings everything back.", options: options([["labshelf", "LabShelf Trash"], ["system", "System trash"]]),
  },
  { type: "field", kind: "number", id: "library.emptyTrashDays", category: "library", group: "Deleting", label: "Empty the Trash after", mock: true, default: 30, min: 1, max: 365, unit: "days", keywords: "trash", description: "Papers older than this in LabShelf's Trash are deleted for good." },
  { type: "field", kind: "switch", id: "ocr.enabled", category: "library", group: "Scanned papers", label: "Read scanned PDFs", keywords: "ocr tesseract", description: "Read a PDF optically when its text is missing or unreadable, so scans still give their title and authors." },
  { type: "field", kind: "switch", id: "ocr.makeSearchable", category: "library", group: "Scanned papers", label: "Make scans searchable", dependsOn: "ocr.enabled", description: "After importing a scan, add an invisible text layer so you can search and select its text. The pages are not altered." },
  { type: "field", kind: "number", id: "ocr.maxPages", category: "library", group: "Scanned papers", label: "Longest scan to read", min: 1, unit: "pages", dependsOn: "ocr.enabled", description: "Longer scans are not made searchable on import, since each page takes a few seconds." },
  { type: "field", kind: "list", id: "ocr.languages", category: "library", group: "Scanned papers", label: "Languages", placeholder: "eng, por", dependsOn: "ocr.enabled", keywords: "tesseract", description: "Tesseract language codes, separated by commas. Each downloads once, on first use." },
  { type: "action", id: "library.makeSearchable", category: "library", group: "Scanned papers", label: "Make the whole library searchable", button: "Start", icon: "search", dependsOn: "ocr.enabled", description: "Add a text layer to every scanned paper in the library that has none yet." },
];

const papers: SettingsItem[] = [
  { type: "field", kind: "switch", id: "papers.lookupOnImport", category: "papers", group: "Looking up papers", label: "Look up details online on import", mock: true, default: true, keywords: "metadata crossref openalex", description: "Fill in missing authors, venue and year from CrossRef and OpenAlex when a paper is imported." },
  { type: "field", kind: "number", id: "papers.pdfTimeout", category: "papers", group: "Looking up papers", label: "Give up finding a PDF after", mock: true, default: 30, min: 5, max: 300, unit: "s", keywords: "timeout", description: "Stop trying sources for a paper's PDF after this long." },
  { type: "field", kind: "number", id: "papers.maxPdfMb", category: "papers", group: "Looking up papers", label: "Largest PDF to download", mock: true, default: 100, min: 1, max: 2000, unit: "MB", keywords: "size", description: "A larger PDF is offered as a link instead of being downloaded." },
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
  { type: "field", kind: "number", id: "ai.similarCount", category: "ai", group: "Similar papers", label: "Similar papers to list", mock: true, default: 10, min: 1, max: 50, dependsOn: "ai.enabled", keywords: "related", description: "How many papers the Related tab lists." },
  {
    type: "field", kind: "segmented", id: "ai.visionProvider", category: "ai", group: "Reading images", label: "Read images with", mock: true, default: "auto", keywords: "equation ocr vision",
    description: "The service that reads equations and tables from images.",
    options: options([["auto", "Automatic", "The first service with a saved key; pix2tex on this device when there is none."], ["anthropic", "Anthropic"], ["openai", "OpenAI"]]),
  },
  { type: "field", kind: "pick", id: "ai.anthropicModel", category: "ai", group: "Reading images", label: "Anthropic model", mock: true, default: "claude-sonnet", options: options([["claude-sonnet", "Claude Sonnet"], ["claude-haiku", "Claude Haiku"], ["claude-opus", "Claude Opus"]]), description: "Faster models cost less; larger ones read hard images better." },
  { type: "field", kind: "pick", id: "ai.openaiModel", category: "ai", group: "Reading images", label: "OpenAI model", mock: true, default: "gpt-mini", options: options([["gpt-mini", "GPT mini"], ["gpt", "GPT"]]), description: "Faster models cost less; larger ones read hard images better." },
  { type: "field", kind: "switch", id: "ai.localOnly", category: "ai", group: "Reading images", label: "Never send images to the cloud", mock: true, default: false, keywords: "privacy offline local", description: "Read images only on this device, with pix2tex." },
  { type: "field", kind: "secret", id: "ai.anthropicKey", category: "ai", group: "API keys", label: "Anthropic", keywords: "claude api key", description: "Used to read equations from images. Stored on this device only." },
  { type: "field", kind: "secret", id: "ai.openaiKey", category: "ai", group: "API keys", label: "OpenAI", keywords: "gpt api key", description: "Used to read equations from images. Stored on this device only." },
];

const advanced: SettingsItem[] = [
  { type: "action", id: "advanced.copyDiagnostics", category: "advanced", group: "Diagnostics", label: "Copy diagnostics", button: "Copy", icon: "copy", mock: true, keywords: "bug report versions", description: "Versions, tools found and recent errors, ready to paste in a bug report. Paths in your library are left out." },
  {
    type: "field", kind: "segmented", id: "advanced.logLevel", category: "advanced", group: "Diagnostics", label: "Log level", mock: true, default: "info", keywords: "debug verbose",
    description: "How much LabShelf writes to its log.", options: options([["error", "Errors"], ["warn", "Warnings"], ["info", "Info"], ["debug", "Debug"]]),
  },
  { type: "action", id: "editor.openSettings", category: "advanced", group: "Diagnostics", label: "VS Code settings", button: "Open", icon: "external", keywords: "json", description: "See these settings in VS Code's own settings page, e.g. to set them per workspace." },
  { type: "panel", id: "log", category: "advanced", group: "Recent log", label: "Recent log", keywords: "debug errors diagnostics", description: "The last messages LabShelf logged, to attach to a bug report." },
  { type: "mockPanel", card: "caches", id: "advanced.caches", category: "advanced", group: "Caches and disk use", label: "Caches and disk use", mock: true, keywords: "clear space index openalex build ocr typst", description: "What LabShelf keeps to work faster, and the space each part takes." },
  { type: "action", id: "library.resolveMissingMetadata", category: "advanced", group: "Library maintenance", label: "Resolve missing details", button: "Resolve…", icon: "search", keywords: "metadata doi authors", description: "Look up the authors, venue and year of papers that lack them." },
  { type: "action", id: "library.resolveConflicts", category: "advanced", group: "Library maintenance", label: "Resolve conflicting copies", button: "Resolve…", icon: "git-compare", keywords: "sync conflict", description: "Choose between two copies of a file that changed on two devices." },
  { type: "action", id: "library.export", category: "advanced", group: "Library maintenance", label: "Export the library", button: "Export…", icon: "download", keywords: "backup bibtex", description: "Write the papers, their notes and highlights to a folder." },
  { type: "action", id: "advanced.resetAll", category: "advanced", group: "Start over", label: "Reset all settings", button: "Reset all…", icon: "undo-2", mock: true, keywords: "defaults", description: "Put every setting back to its default. Your library, keys and account stay as they are." },
];

/** The example under the cite key format: the pattern applied to a sample paper (Silva, 2021, Deep learning for cell segmentation). */
function citeKeyExample(value: SettingsTabValue): string {
  const pattern = typeof value === "string" && value.trim() !== "" ? value : "[auth][year][title]";
  const key = pattern.replaceAll("[auth]", "silva").replaceAll("[Auth]", "Silva").replaceAll("[year]", "2021").replaceAll("[title]", "deep");
  return `Example: ${key.replace(/\s+/g, "")}`;
}

export const SETTINGS_ITEMS: readonly SettingsItem[] = [...general, ...account, ...library, ...papers, ...reader, ...writing, ...ai, ...tools, ...advanced];

const ITEMS_BY_ID = new Map(SETTINGS_ITEMS.map((item) => [item.id, item]));

export function findSettingsItem(id: string): SettingsItem | undefined {
  return ITEMS_BY_ID.get(id);
}

export function isSettingsCategory(value: unknown): value is SettingsCategoryId {
  return SETTINGS_CATEGORIES.some((category) => category.id === value);
}

/** The category a host or an old link asks for: a current id as it is, an old one (`cells`, `scanned`) as the category that holds its settings now. */
export function resolveSettingsCategory(value: unknown): SettingsCategoryId | undefined {
  if (isSettingsCategory(value)) return value;
  return typeof value === "string" ? LEGACY_CATEGORIES[value] : undefined;
}
