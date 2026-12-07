// Spike 1.2: an in-memory LibraryFileSystem (core port), standing in for the paired Helper's folder ("fake Helper FS").
// Runs in the browser test page and under Node (move-node.mjs). Throwaway code.
const enc = new TextEncoder();
const dec = new TextDecoder();
const norm = (p) => p.split("/").filter(Boolean).join("/");
const parent = (p) => { const i = norm(p).lastIndexOf("/"); return i < 0 ? "" : norm(p).slice(0, i); };

export class MemoryFs {
  constructor() { this.files = new Map(); this.dirs = new Set([""]); this.failWriteOn = undefined; this.trashed = []; }
  async ensureDir(path) { let p = norm(path); while (p && !this.dirs.has(p)) { this.dirs.add(p); p = parent(p); } }
  async mkdir(path) { return this.ensureDir(path); }
  async writeText(path, content) { return this.writeFile(path, enc.encode(content)); }
  async readText(path) { return dec.decode(await this.readFile(path)); }
  async exists(path) { const p = norm(path); return this.files.has(p) || this.dirs.has(p); }
  async listDir(dir) {
    const d = norm(dir); const out = new Set();
    for (const key of [...this.files.keys(), ...this.dirs]) {
      if (!key || key === d) continue;
      if (d && !key.startsWith(`${d}/`)) continue;
      out.add(key.slice(d ? d.length + 1 : 0).split("/")[0]);
    }
    return [...out];
  }
  async readFile(path) { const b = this.files.get(norm(path)); if (!b) throw new Error(`ENOENT ${path}`); return b.slice(); }
  async writeFile(path, content) {
    if (this.failWriteOn && norm(path).includes(this.failWriteOn)) throw new Error(`injected write failure on ${path}`);
    await this.ensureDir(parent(path)); this.files.set(norm(path), content.slice());
  }
  async deleteFile(path) { this.files.delete(norm(path)); }
  async stat(path) {
    const p = norm(path);
    if (this.files.has(p)) return { isFile: true, isDirectory: false, mtimeMs: 0, size: this.files.get(p).length };
    if (this.dirs.has(p)) return { isFile: false, isDirectory: true, mtimeMs: 0, size: 0 };
    return undefined;
  }
  async rename(from, to) { const b = await this.readFile(from); this.files.set(norm(to), b); this.files.delete(norm(from)); }
  async removeTree(target) {
    const t = norm(target);
    for (const k of [...this.files.keys()]) if (k === t || k.startsWith(`${t}/`)) this.files.delete(k);
    for (const k of [...this.dirs]) if (k === t || k.startsWith(`${t}/`)) this.dirs.delete(k);
  }
  async trash(target) { this.trashed.push(target); return this.removeTree(target); }
}

/** A trial library as the site would hold it: papers/<id>/metadata.yaml + paper.pdf, sidecars, one writing project file. */
export async function seedTrial(fs, { papers = 4, pdfBytes = 256 * 1024 } = {}) {
  for (let i = 1; i <= papers; i++) {
    const id = `trial-${i}`;
    await fs.writeText(`papers/${id}/metadata.yaml`, `id: ${id}\ntitle: Trial paper ${i}\ndoi: 10.1234/trial.${i}\n`);
    const pdf = new Uint8Array(pdfBytes); for (let j = 0; j < pdf.length; j += 4096) pdf[j] = (i + j) & 255;
    await fs.writeFile(`papers/${id}/paper.pdf`, pdf);
    await fs.writeText(`.research/papers/${id}/notes.md`, `notes for ${id}\n`);
  }
  await fs.writeText("writing/draft-1/main.typ", "= Draft\n");
}
