// The change LabShelf makes to wasm-latex's TeX workers (their JavaScript is MIT): the texmf.cnf each writes has no font_max, so TeX falls back to 500
// fonts, which one document with microtype font expansion exceeds; TeX Live sets 9000.
export const PATCHED_KINDS = ["pdftex", "xetex", "luatex"];

/** The name a patched worker is published under, beside the original. */
export const patchedName = (kind) => `${kind}.labshelf.worker.js`;

export function patchWorker(source) {
  const patched = source.replace(/(["'])font_mem_size = 8000000\1,/, (line, quote) => `${line} ${quote}font_max = 9000${quote},`);
  if (patched === source) { throw new Error("The worker's texmf.cnf changed; check whether it still lacks font_max."); }
  return patched;
}
