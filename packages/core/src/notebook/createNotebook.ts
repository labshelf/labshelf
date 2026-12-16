// Makes the files of a notebook project: an empty one, one from a Jupyter notebook and one from a note of a paper or a project.
import { extensionOf, stemOf } from "../path/index.js";
import { addItem, newItemId, parseItemFile, scanQmdHeadings, serializeItemFile, type ItemFile, type ItemSegment } from "../qmd/item/index.js";
import { noteRelativePath, paperPageLink } from "../qmd/index.js";
import type { ProjectTemplate, TemplateFile } from "../templates/index.js";
import { NOTEBOOK_MAIN } from "../writing/project/index.js";
import type { ImportedNotebook } from "./fromJupyter.js";

/** What createProjectFromTemplate installs. */
export interface NotebookFiles { template: ProjectTemplate; files: TemplateFile[] }

const EMPTY: ItemFile = { segments: [] };

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const oneLine = (title: string): string => title.replace(/\s+/g, " ").trim();

function installable(id: string, text: string, assets: readonly TemplateFile[] = []): NotebookFiles {
  return { template: { id, kind: "notebook", format: "latex", main: NOTEBOOK_MAIN }, files: [{ path: NOTEBOOK_MAIN, bytes: encode(text) }, ...assets] };
}

/** The text of a new notebook: its title and one empty Python cell. */
export function createNotebookText(title: string): string {
  const body = `# ${oneLine(title)}\n\n\`\`\`{python}\n#| label: cell-1\n\n\`\`\`\n`;
  return serializeItemFile(addItem(EMPTY, { id: newItemId(), created: new Date().toISOString(), body }));
}

export function createBlankNotebook(title: string): NotebookFiles {
  return installable("blank-notebook", createNotebookText(title));
}

/** A converted Jupyter notebook as a project; a notebook without a top heading gets `title` as one. */
export function createImportedNotebook(imported: ImportedNotebook, title: string): NotebookFiles {
  const body = imported.title === undefined ? `# ${oneLine(title)}\n\n${imported.body}` : imported.body;
  const text = serializeItemFile(addItem(EMPTY, { id: newItemId(), created: new Date().toISOString(), body }));
  return installable("jupyter-import", text, imported.assets);
}

// --- From a note ---

export interface NotebookSourceNote {
  /** The note file's text. */
  text: string;
  title: string;
  /** The cite key of the paper the note belongs to. */
  paperKey?: string | undefined;
  /** Reads a file by its path relative to the note (`assets/x.png`, `../figures/y.png`); null when it is missing. */
  read(path: string): Promise<Uint8Array | null>;
}

export interface NotebookFromNote extends NotebookFiles {
  /** Files the note shows that could not be read, as the note names them. */
  missing: string[];
}

// The target of a Markdown link or image, and the `src` of a chart.
const FILE_REFERENCE = /(\]\(\s*)(<[^>\n]+>|[^\s)]+)|(\bsrc=")([^"\n]+)(?=")/g;

/** The path a note's file gets in the new project: its own below the note, and without the leading `..` when it sat above it. */
function projectPathOf(path: string, source: string, placed: ReadonlyMap<string, string>): string {
  const base = path.replace(/^(?:\.\.\/)+/, "");
  const taken = new Set([...placed].filter(([from]) => from !== source).map(([, to]) => to.toLowerCase()));
  const extension = extensionOf(base);
  const start = extension === "" ? base : base.slice(0, -extension.length);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${start}-${n}${extension}`;
    if (!taken.has(candidate.toLowerCase()) && candidate !== NOTEBOOK_MAIN) { return candidate; }
  }
}

interface CarriedFiles { files: TemplateFile[]; moved: ReadonlyMap<string, string>; missing: string[] }

/** Reads every file the note shows. A link to another note or a page is left as it is, since copying it would fork it. */
async function carryFiles(note: NotebookSourceNote): Promise<CarriedFiles> {
  const moved = new Map<string, string>();
  const files: TemplateFile[] = [];
  const missing = new Set<string>();
  for (const match of note.text.matchAll(FILE_REFERENCE)) {
    const path = noteRelativePath((match[2] ?? match[4])!.replace(/[?#].*$/, ""));
    if (path === null || moved.has(path) || missing.has(path) || extensionOf(path) === "" || extensionOf(path) === ".qmd") { continue; }
    const bytes = await note.read(path).catch(() => null);
    if (bytes === null) { missing.add(path); continue; }
    const target = projectPathOf(path, path, moved);
    moved.set(path, target);
    files.push({ path: target, bytes });
  }
  return { files, moved, missing: [...missing] };
}

function withMovedFiles(text: string, moved: ReadonlyMap<string, string>): string {
  return text.replace(FILE_REFERENCE, (whole, open: string | undefined, link: string | undefined, attribute: string | undefined, src: string | undefined) => {
    const raw = (link ?? src)!;
    const path = noteRelativePath(raw.replace(/[?#].*$/, ""));
    const target = path === null ? undefined : moved.get(path);
    if (target === undefined || target === path) { return whole; }
    return open !== undefined ? `${open}${/[\s()]/.test(target) ? `<${target}>` : target}` : `${attribute}${target}`;
  });
}

/** An item of a paper's note says where it is anchored in the PDF; outside the paper that place becomes a link at its top. */
function itemBody(item: ItemSegment, paperKey: string | undefined): string {
  const page = "page" in item.anchor && typeof item.anchor.page === "number" ? item.anchor.page : undefined;
  return paperKey === undefined || page === undefined ? item.body : `${paperPageLink(paperKey, page)}\n\n${item.body}`;
}

/** The text of the note's first top-level heading, the title offered for its notebook. */
export function deriveNoteHeading(text: string): string | undefined {
  const heading = scanQmdHeadings(text).find(({ level }) => level === 1);
  return heading && (oneLine(heading.title) || undefined);
}

/** Copies a note into a notebook of its own. The note stays where it is; items get new ids, so a link to the note never opens the copy. */
export async function createNotebookFromNote(note: NotebookSourceNote): Promise<NotebookFromNote> {
  const { files, moved, missing } = await carryFiles(note);
  const source = parseItemFile(withMovedFiles(note.text, moved));
  // A note that already opens with this title keeps its own heading; a paper's notes get one that says where they came from.
  const titled = note.paperKey === undefined && deriveNoteHeading(note.text) === oneLine(note.title);
  const origin = note.paperKey === undefined ? "" : `\nFrom my notes on ${paperPageLink(note.paperKey)}.\n`;
  const heading: ItemFile = addItem(EMPTY, { id: newItemId(), created: new Date().toISOString(), body: `# ${oneLine(note.title)}\n${origin}` });
  const parts = titled ? [] : [serializeItemFile(heading).trimEnd()];
  for (const [index, segment] of source.segments.entries()) {
    if (segment.kind === "loose") {
      const text = segment.text.trim();
      if (text === "") { continue; }
      // Pandoc reads a YAML header only at the very top of the file.
      if (index === 0 && /^---[ \t]*\r?\n/.test(text)) { parts.unshift(text); } else { parts.push(text); }
      continue;
    }
    const copy = addItem(EMPTY, {
      id: newItemId(), body: itemBody(segment, note.paperKey),
      ...(segment.author === undefined ? {} : { author: segment.author }), ...(segment.created === undefined ? {} : { created: segment.created }),
    });
    parts.push(serializeItemFile(copy).trimEnd());
  }
  return { ...installable("note-copy", `${parts.join("\n\n")}\n`, files), missing };
}

/** The title offered for a notebook made from the file `name`. */
export function deriveNotebookTitle(name: string): string {
  return oneLine(stemOf(name).replace(/[_-]+/g, " ")) || "Notebook";
}
