// Copies the pinned wasm-latex release (packages/browser/src/runtimes/latex/release.ts) into the labshelf-assets R2 bucket, where the website Worker
// serves it at /runtimes/latex/<release id>/: the engines, the 5,500 TeX Live package bundles (3.5 GB) and, because the engines are GPL and AGPL
// programs we distribute, their notices and corresponding source.
// Usage: node website/tools/uploadLatex.mjs <folder> [--dry-run]
// <folder> keeps the downloaded files, so a run that stops continues where it was. --dry-run downloads and checks without uploading; without it sign in
// first (npx wrangler login, in the LabShelf account). A new release is a new folder in the bucket: change the two pins, rerun, deploy.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { PATCHED_KINDS, patchedName, patchWorker } from "./latexWorkerPatch.mjs";
import { putFiles } from "./r2Files.mjs";

// LibrePaper publishes its build of the engines here; the files are checked against the pinned release.json, so the mirror is not trusted.
const MIRROR = "https://librepaper-mirror-0001.s3.bhs.io.cloud.ovh.net/latex/";
const DOWNLOADS = 12;
// The LaTeXML engine renders HTML, which LabShelf does not use.
const SKIPPED = /^(?:latexml|LaTeXML|ltx-)/;
// CONTRACT: the same files website/src/directory/runtimeAssets.ts answers with content-encoding gzip.
const STORED_GZIPPED = /\.(?:tar|fmt|data|json)$/;
const CONTENT_TYPES = { wasm: "application/wasm", js: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8" };

const target = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const dryRun = process.argv.includes("--dry-run");
if (!target) {
  console.error("Usage: node uploadLatex.mjs <folder> [--dry-run]");
  process.exit(2);
}
const folder = resolve(target);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const typeOf = (key) => CONTENT_TYPES[key.slice(key.lastIndexOf(".") + 1)] ?? "application/octet-stream";

const pins = await readFile(join(dirname(fileURLToPath(import.meta.url)), "../../packages/browser/src/runtimes/latex/release.ts"), "utf8");
const pin = (name) => {
  const value = new RegExp(`${name} = "([0-9a-f]{64})"`).exec(pins)?.[1];
  if (!value) { throw new Error(`release.ts has no ${name}.`); }
  return value;
};
const id = pin("LATEX_RELEASE_ID");

async function readIfThere(path) {
  try { return await readFile(path); } catch (error) { if (error.code === "ENOENT") { return undefined; } throw error; }
}

/** Writes through a temporary name, so a run that stops never leaves half a file under the final one. */
async function writeWhole(path, bytes) {
  await writeFile(`${path}.part`, bytes);
  await rename(`${path}.part`, path);
}

/** Downloads `url` into the folder unless the file is already there and whole; @returns the path of the bytes to store. */
async function collect({ name, url, sha256: digest }) {
  const path = join(folder, id, name);
  let bytes = await readIfThere(path);
  if (!bytes || sha256(bytes) !== digest) {
    const response = await fetch(url);
    if (!response.ok) { throw new Error(`Download of ${url} failed: HTTP ${response.status}`); }
    bytes = Buffer.from(await response.arrayBuffer());
    if (sha256(bytes) !== digest) { throw new Error(`${name} does not match its pinned checksum.`); }
    await mkdir(dirname(path), { recursive: true });
    await writeWhole(path, bytes);
  }
  if (!STORED_GZIPPED.test(name)) { return path; }
  const packed = `${path}.stored-gz`;
  if (!await readIfThere(packed)) { await writeWhole(packed, await promisify(gzip)(bytes, { level: 9 })); }
  return packed;
}

const index = { name: "release.json", url: `${MIRROR}${id}/release.json`, sha256: pin("RELEASE_SHA256") };
await collect(index);
const release = JSON.parse(await readFile(join(folder, id, index.name), "utf8"));
const source = release.source.corresponding_source;
const wanted = [
  index,
  { name: source.url.slice(source.url.lastIndexOf("/") + 1), url: source.url, sha256: source.sha256 },
  ...Object.entries(release.files).filter(([name]) => !SKIPPED.test(name)).map(([, file]) => ({ name: file.url, url: `${MIRROR}${id}/${file.url}`, sha256: file.sha256 })),
];

const files = [];
let next = 0;
await Promise.all(Array.from({ length: DOWNLOADS }, async () => {
  while (next < wanted.length) {
    const file = wanted[next++];
    files.push({ key: `runtimes/latex/${id}/${file.name}`, file: await collect(file), contentType: typeOf(file.name) });
    if (files.length % 250 === 0) { console.log(`${files.length} of ${wanted.length} files ready`); }
  }
}));
for (const kind of PATCHED_KINDS) {
  const name = patchedName(kind);
  const text = patchWorker(await readFile(join(folder, id, `${kind}.worker.js`), "utf8"));
  if (sha256(text) !== new RegExp(`${kind}: "([0-9a-f]{64})"`).exec(pins)?.[1]) { throw new Error(`release.ts does not pin the patched ${kind} worker: ${sha256(text)}`); }
  await writeWhole(join(folder, id, name), text);
  files.push({ key: `runtimes/latex/${id}/${name}`, file: join(folder, id, name), contentType: typeOf(name) });
}
console.log(`${files.length} files ready in ${folder}`);
if (!dryRun) {
  // release.json goes last, so the app never finds a release whose files are still on their way.
  const isIndex = ({ key }) => key.endsWith(`/${index.name}`);
  await putFiles(files.filter((file) => !isIndex(file)), folder);
  await putFiles(files.filter(isIndex), folder);
}
