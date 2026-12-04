// The small equation image pix2tex's Test reads, "x+1=2" set by real TeX, and the loose check of what pix2tex read from it.

/** The LaTeX the sample shows. */
export const SAMPLE_LATEX = "x+1=2";

/**
 * "$x+1=2$" rendered by TeX Live: `latex` on an article with \pagestyle{empty} and only that formula, then
 * `dvipng -D 300 -T tight -bg White -fg Black -z 9`; 168x32 pixels, 605 bytes. pix2tex read an earlier hand-drawn glyph font as
 * \scriptstyle x\times1^{n}\,2, and a 200 dpi rendering is too small for it to read at all.
 */
const SAMPLE_PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAKgAAAAgBAMAAAB0hi4yAAAAMFBMVEX///8AAADc3NxUVFQQEBAyMjK6urp2dnYiIiJERESIiIju7u6YmJjMzMxmZmaqqqrAD1wGAAAACXBIWXMAAA7EAAAOxAGVKw4bAAAB00lEQVRIx2NgIBZwCRFWw/tCsC+BgXjANJEIQwttfjWKKhBr5LbjgYKEDWVtYmDgExQj1tBEzyJHwoau2AAkHgridCp7ALoIYUOZwG7cKDgBlwJOAdIN5XMDk7jDiRxDWQUbgCSPoAw1DWURlAeSbILi1DSUExzxvIJy1DSUt7EASPILSoEizUQ0gYG9ZRrFhkJzHti9KauZZRhiGAoTqGMoh6ADMGCdGLgFNy9gCjSgjqEXBQ8wMGy5wMAQOBWYHgKIN5RdEBmgJvaJkkDCHMSQAbp6AfGGshkjgwPIyvgFu4HRJA1kNQow8L6iTkRtkQAWADzAZMAtGECNJAXxfTfcyUg+KEQOLklSDWUHORQMmAU3IISTweFkIgymbEg19GA0jMUoykAl77MhvPZRilqGXgQl9k1gpiFI/SoGytMpkx+IrGLgecbAAMpYDLIMlKfTHQ9A5HyGhYLAyAemKC4DKng/DkwKMQRKMLAGAg1VUSBkqCxBMznnKikp3U0XYDAMYji6RZqBu59QRBFR9T6EhHEDQ+IDnm42yQ1HPuA1lC3tqKDE+rQNBEpSWMSxTXHewKDsYos/STGKuACB4wcCdRQEFBBfnVABDB1DeQwo0AwAF1xfXalNmmYAAAAASUVORK5CYII=";

export function samplePng(): Buffer {
  return Buffer.from(SAMPLE_PNG_BASE64, "base64");
}

/** `latex` without whitespace, braces, spacing commands or style switches, which change nothing a reader sees. */
function normalizeLatex(latex: string): string {
  return latex.replace(/\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|mathrm|mathit|q?quad)(?![A-Za-z])/g, "")
    .replace(/\\[,;:! ]/g, "").replace(/[\s{}]/g, "");
}

/** Whether pix2tex read the sample as "x+1=2", up to spacing and braces. */
export function readsAsSample(latex: string): boolean {
  return normalizeLatex(latex).includes(SAMPLE_LATEX);
}
