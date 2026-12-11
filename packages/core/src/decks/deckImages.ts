// Which picked files a deck takes as images (the <img> of an HTML deck, the figure of a LaTeX or Typst deck) and how a file copied into a
// deck's assets/ or a project's figures/ is named. Pure: the hosts read and write the files.
import { IMAGE_EXTENSIONS } from "../writing/snippets.js";

/** The image types an HTML deck shows and its export inlines as images, each extension with its MIME type; the one place they are listed. */
export const DECK_IMAGE_MIME: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp", avif: "image/avif" };

export const DECK_IMAGE_EXTENSIONS: readonly string[] = Object.keys(DECK_IMAGE_MIME);

const baseName = (path: string): string => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/** The lower case extension of a file name; "" without one or for a hidden file such as `.png`. */
function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * Whether an HTML deck takes the file as an image: by its extension, and by its MIME type when the host has one (an empty type is
 * unknown), which must be the extension's own.
 */
export function isDeckImageFile(name: string, mime?: string): boolean {
  const own = Object.hasOwn(DECK_IMAGE_MIME, extensionOf(name)) ? DECK_IMAGE_MIME[extensionOf(name)] : undefined;
  if (own === undefined) return false;
  const type = mime?.split(";")[0]!.trim().toLowerCase();
  return !type || type === own;
}

/** What a host tells the user about a file an HTML deck refuses. */
export const notAnImageMessage = (name: string): string => `Not an image: ${baseName(name)}`;

/** Whether LaTeX can include the file with \includegraphics. */
export const isLatexGraphicsFile = (name: string): boolean => IMAGE_EXTENSIONS.latex.includes(extensionOf(name));

/** Whether Typst can show the file with image(). */
export const isTypstImageFile = (name: string): boolean => IMAGE_EXTENSIONS.typst.includes(extensionOf(name));

/** The figures a LaTeX or Typst deck takes: the extensions for a file dialog, the check, and what to tell the user about a refused file. */
export interface SourceDeckGraphics { extensions: readonly string[]; accepts(name: string): boolean; refusal(name: string): string }

/** The figure rule of the deck file at `deckPath`: Typst's for a `.typ` file, LaTeX's otherwise. */
export function sourceDeckGraphics(deckPath: string): SourceDeckGraphics {
  const typst = extensionOf(deckPath) === "typ";
  const extensions = typst ? IMAGE_EXTENSIONS.typst : IMAGE_EXTENSIONS.latex;
  const listed = extensions.map((extension) => extension.toUpperCase());
  const use = `${listed.slice(0, -1).join(", ")} or ${listed[listed.length - 1]}`;
  return {
    extensions,
    accepts: typst ? isTypstImageFile : isLatexGraphicsFile,
    refusal: (name) => `${typst ? "Typst" : "LaTeX"} cannot include ${baseName(name)}: use ${use}.`,
  };
}

const safePart = (text: string): string => text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * The name a copied file gets, safe in a TeX path and a URL: its own name without folders, accents dropped, every run of other characters
 * (spaces, extra dots, `#`, `%`, `&`, `~`, braces…) as one dash and the extension in lower case; `image` when nothing of the stem is left.
 */
export function safeCopyName(name: string): string {
  const base = baseName(name);
  const dot = base.lastIndexOf(".");
  const extension = dot > 0 ? safePart(base.slice(dot + 1)).toLowerCase() : "";
  const stem = safePart(dot > 0 ? base.slice(0, dot) : base) || "image";
  return extension ? `${stem}.${extension}` : stem;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((value, index) => value === b[index]);

/**
 * Where the copy of a file goes in a folder: under its safe name, or the first of `stem-2.ext`, `stem-3.ext`… when a different file holds
 * the name; `write` is false when the folder already holds these bytes under it. `read` gives a file of the folder by name, undefined
 * when there is none.
 */
export async function planFolderCopy(name: string, bytes: Uint8Array, read: (name: string) => Promise<Uint8Array | undefined>): Promise<{ name: string; write: boolean }> {
  const safe = safeCopyName(name);
  const dot = safe.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ""];
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? safe : `${stem}-${n}${extension}`;
    const existing = await read(candidate);
    if (existing === undefined) return { name: candidate, write: true };
    if (sameBytes(existing, bytes)) return { name: candidate, write: false };
  }
}
