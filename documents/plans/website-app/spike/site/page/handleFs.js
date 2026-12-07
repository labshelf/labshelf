// Spike 1.2: core's LibraryFileSystem port over a FileSystemDirectoryHandle. The same adapter serves the OPFS trial
// store (navigator.storage.getDirectory()) and a picked folder (showDirectoryPicker / a dropped folder). Throwaway.
const enc = new TextEncoder();
const dec = new TextDecoder();
const parts = (p) => p.split("/").filter(Boolean);

export class HandleFs {
  constructor(root) { this.root = root; }
  async dir(path, create = false) {
    let d = this.root;
    for (const name of parts(path)) d = await d.getDirectoryHandle(name, { create });
    return d;
  }
  async fileHandle(path, create = false) {
    const p = parts(path);
    const d = await this.dir(p.slice(0, -1).join("/"), create);
    return d.getFileHandle(p.at(-1), { create });
  }
  async ensureDir(path) { await this.dir(path, true); }
  async mkdir(path) { await this.dir(path, true); }
  async writeText(path, content) { return this.writeFile(path, enc.encode(content)); }
  async readText(path) { return dec.decode(await this.readFile(path)); }
  async exists(path) { return (await this.stat(path)) !== undefined; }
  async listDir(path) {
    try { const out = []; for await (const name of (await this.dir(path)).keys()) out.push(name); return out; } catch { return []; }
  }
  async readFile(path) { return new Uint8Array(await (await (await this.fileHandle(path)).getFile()).arrayBuffer()); }
  /** createWritable writes to a swap file and swaps it in on close(): readers see old or new bytes, never half. */
  async writeFile(path, content) {
    const w = await (await this.fileHandle(path, true)).createWritable();
    await w.write(content);
    await w.close();
  }
  async deleteFile(path) { const p = parts(path); await (await this.dir(p.slice(0, -1).join("/"))).removeEntry(p.at(-1)); }
  async stat(path) {
    if (!parts(path).length) return { isFile: false, isDirectory: true, mtimeMs: 0, size: 0 };
    const p = parts(path);
    let d;
    try { d = await this.dir(p.slice(0, -1).join("/")); } catch { return undefined; }
    try { const f = await (await d.getFileHandle(p.at(-1))).getFile(); return { isFile: true, isDirectory: false, mtimeMs: f.lastModified, size: f.size }; } catch {}
    try { await d.getDirectoryHandle(p.at(-1)); return { isFile: false, isDirectory: true, mtimeMs: 0, size: 0 }; } catch {}
    return undefined;
  }
  async rename(from, to) { await this.writeFile(to, await this.readFile(from)); await this.deleteFile(from); }
  async removeTree(target) {
    const p = parts(target);
    try { await (await this.dir(p.slice(0, -1).join("/"))).removeEntry(p.at(-1), { recursive: true }); } catch (err) { if (err.name !== "NotFoundError") throw err; }
  }
  async trash(target) { return this.removeTree(target); }
}
