// Uploads the self-hosted browser runtimes to the labshelf-assets R2 bucket, where the website Worker serves them at
// /runtimes/<name>/<version>/<path>, and writes the hash manifest into packages/browser/src/runtimes/runtimeManifest.ts (between its GENERATED markers).
//   typst   the Typst compiler wasm (@myriaddreamin/typst-ts-web-compiler) and the default fonts core pins (packages/core/src/typst/typst.ts)
//   pyodide the core files plus PYODIDE_PACKAGES and their dependencies, from the lock file
//   webr    the files of the npm package webr: webr.mjs (its dist/webr.js, the browser ESM build), webr-worker.js, R.js, R.wasm, the BLAS and LAPACK
//           libraries and the vfs/ tree the base library loads from; and repo/, the part of the WebR package repository with WEBR_PACKAGES and their dependencies
// Usage: node website/tools/uploadRuntimes.mjs [--dry-run]
// --dry-run downloads, checks and hashes everything and writes the manifest without uploading; without it the files are also put into R2 through wrangler
// (sign in first: npx wrangler login). Upgrading a runtime is a separate change: edit the versions below, rerun, commit the manifest.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { putFiles } from "./r2Files.mjs";

const VERSIONS = { typst: "0.7.0", pyodide: "314.0.7", webr: "0.6.1" };
// The Typst compiler wasm (28 MB, over the static assets' 25 MiB limit) and the checksum the runtime has always pinned for it.
const TYPST_WASM_URL = `https://cdn.jsdelivr.net/npm/@myriaddreamin/typst-ts-web-compiler@${VERSIONS.typst}/pkg/typst_ts_web_compiler_bg.wasm`;
const TYPST_WASM_SHA256 = "1fc968438a672366dfec39c96c842c26ed29caff4eb1bcaab19a6c60867de5fd";
const PYODIDE_BASE_URL = `https://cdn.jsdelivr.net/pyodide/v${VERSIONS.pyodide}/full/`;
const PYODIDE_CORE = ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
// The packages the Python runner's cells load (python.ts); their dependencies come from the lock file.
const PYODIDE_PACKAGES = ["numpy", "sympy", "matplotlib", "pandas", "scipy"];
const WEBR_TARBALL_URL = `https://registry.npmjs.org/webr/-/webr-${VERSIONS.webr}.tgz`;
const WEBR_ROOT_FILES = ["webr-worker.js", "R.js", "R.wasm", "libRblas.so", "libRlapack.so"];
// The R packages a cell can load; every dependency the repository lists comes along. The repository keeps only each package's latest build for this R.
const WEBR_REPOSITORY = "https://repo.r-wasm.org/bin/emscripten/contrib/4.6/";
const WEBR_REPOSITORY_PATH = "repo/bin/emscripten/contrib/4.6/";
const WEBR_PACKAGES = [
  "ggplot2", "dplyr", "tidyr", "readr", "tibble", "stringr", "purrr", "forcats", "lubridate", "broom", "patchwork", "data.table", "jsonlite", "knitr",
  "MASS", "Matrix", "nlme", "lme4", "survival", "mgcv", "lattice", "nnet", "rpart", "cluster", "boot",
];
// Packages inside WebR itself, which the repository does not list.
const R_BASE = new Set(["R", "base", "compiler", "datasets", "graphics", "grDevices", "grid", "methods", "parallel", "splines", "stats", "stats4", "tcltk", "tools", "utils"]);
const CONTENT_TYPES = {
  wasm: "application/wasm", js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
  otf: "font/otf", ttf: "font/ttf", pem: "text/plain; charset=utf-8", conf: "text/plain; charset=utf-8",
};

const website = join(dirname(fileURLToPath(import.meta.url)), "..");
const coreTypst = join(website, "../packages/core/src/typst/typst.ts");
const manifestPath = join(website, "../packages/browser/src/runtimes/runtimeManifest.ts");

if (process.argv.slice(2).some((arg) => arg !== "--dry-run")) {
  console.error("Usage: node uploadRuntimes.mjs [--dry-run]");
  process.exit(2);
}
const dryRun = process.argv.includes("--dry-run");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const contentType = (path) => CONTENT_TYPES[path.slice(path.lastIndexOf(".") + 1)] ?? "application/octet-stream";

async function download(url, path) {
  console.log(`Downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) { throw new Error(`Download of ${url} failed: HTTP ${response.status}`); }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { yield* walk(path); } else { yield path; }
  }
}

/** Each entry: {key: "<name>/<version>/<path>", file: local path}. */
async function collectTypst(work) {
  const entries = [];
  const wasm = join(work, "typst/typst_ts_web_compiler_bg.wasm");
  await download(TYPST_WASM_URL, wasm);
  if (sha256(await readFile(wasm)) !== TYPST_WASM_SHA256) { throw new Error("The Typst wasm does not match its pinned checksum."); }
  entries.push({ key: `typst/${VERSIONS.typst}/typst_ts_web_compiler_bg.wasm`, file: wasm });
  const source = await readFile(coreTypst, "utf8");
  const version = /TYPST_VERSION = "([^"]+)"/.exec(source)?.[1];
  const fonts = [...source.matchAll(/\{ file: "([^"]+)", sha256: "([0-9a-f]{64})" \}/g)].map(([, file, digest]) => ({ file, digest }));
  if (!version || fonts.length === 0) { throw new Error("Could not read the Typst fonts from packages/core/src/typst/typst.ts."); }
  for (const { file, digest } of fonts) {
    const path = join(work, "typst/fonts", file);
    await download(`https://raw.githubusercontent.com/typst/typst-assets/v${version}/files/fonts/${file}`, path);
    if (sha256(await readFile(path)) !== digest) { throw new Error(`The Typst font ${file} does not match the checksum core pins.`); }
    entries.push({ key: `typst/${VERSIONS.typst}/fonts/${file}`, file: path });
  }
  return entries;
}

async function collectPyodide(work) {
  const entries = [];
  const base = join(work, "pyodide");
  for (const file of PYODIDE_CORE) {
    await download(PYODIDE_BASE_URL + file, join(base, file));
    entries.push({ key: `pyodide/${VERSIONS.pyodide}/${file}`, file: join(base, file) });
  }
  const lock = JSON.parse(await readFile(join(base, "pyodide-lock.json"), "utf8"));
  const wanted = new Set();
  const want = (name) => {
    const entry = lock.packages[name];
    if (!entry) { throw new Error(`The Pyodide lock file has no package ${name}.`); }
    if (wanted.has(name)) { return; }
    wanted.add(name);
    entry.depends.forEach(want);
  };
  PYODIDE_PACKAGES.forEach(want);
  for (const name of wanted) {
    const { file_name: file, sha256: digest } = lock.packages[name];
    if (/^[a-z]+:/.test(file) || file.includes("/")) { throw new Error(`The package ${name} is not a file next to the lock file: ${file}`); }
    await download(PYODIDE_BASE_URL + file, join(base, file));
    if (sha256(await readFile(join(base, file))) !== digest) { throw new Error(`The package file ${file} does not match the lock file.`); }
    entries.push({ key: `pyodide/${VERSIONS.pyodide}/${file}`, file: join(base, file) });
  }
  return entries;
}

async function collectWebr(work) {
  const tarball = join(work, "webr.tgz");
  await download(WEBR_TARBALL_URL, tarball);
  const extracted = join(work, "webr");
  await mkdir(extracted, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", extracted, "package/dist/webr.js", ...WEBR_ROOT_FILES.map((file) => `package/dist/${file}`), "package/dist/vfs"], { stdio: "inherit" });
  const dist = join(extracted, "package/dist");
  const entries = [{ key: `webr/${VERSIONS.webr}/webr.mjs`, file: join(dist, "webr.js") }];
  for (const file of WEBR_ROOT_FILES) { entries.push({ key: `webr/${VERSIONS.webr}/${file}`, file: join(dist, file) }); }
  for await (const path of walk(join(dist, "vfs"))) { entries.push({ key: `webr/${VERSIONS.webr}/${relative(dist, path).split(sep).join("/")}`, file: path }); }
  return entries;
}

/** The records of a PACKAGES index by package: each its text and its fields. */
function readPackageIndex(text) {
  return new Map(text.split(/\n\s*\n/).filter((record) => record.trim()).map((record) => {
    const lines = record.trim().replace(/\n\s+/g, " ").split("\n");
    const fields = Object.fromEntries(lines.map((line) => /^([^:]+):\s*(.*)$/.exec(line)).filter(Boolean).map(([, name, value]) => [name, value]));
    return [fields.Package, { record: record.trim(), fields }];
  }));
}

async function collectRPackages(work) {
  const folder = join(work, "r-packages");
  await download(`${WEBR_REPOSITORY}PACKAGES`, join(folder, "ALL"));
  const index = readPackageIndex(await readFile(join(folder, "ALL"), "utf8"));
  const wanted = new Map();
  const want = (name) => {
    if (R_BASE.has(name) || wanted.has(name)) { return; }
    const found = index.get(name);
    if (!found) { throw new Error(`The WebR repository has no package ${name}.`); }
    wanted.set(name, found);
    for (const item of [found.fields.Depends, found.fields.Imports].join(",").split(",")) {
      const dependency = /^[A-Za-z][A-Za-z0-9.]*/.exec(item.trim())?.[0];
      if (dependency) { want(dependency); }
    }
  };
  WEBR_PACKAGES.forEach(want);
  const base = `webr/${VERSIONS.webr}/${WEBR_REPOSITORY_PATH}`;
  const entries = [{ key: `${base}PACKAGES`, file: join(folder, "PACKAGES") }];
  await writeFile(join(folder, "PACKAGES"), `${[...wanted.values()].map(({ record }) => record).join("\n\n")}\n`);
  for (const { fields } of wanted.values()) {
    const name = `${fields.Package}_${fields.Version}.tgz`;
    await download(WEBR_REPOSITORY + name, join(folder, name));
    if (createHash("md5").update(await readFile(join(folder, name))).digest("hex") !== fields.MD5sum) { throw new Error(`${name} does not match the repository's index.`); }
    entries.push({ key: base + name, file: join(folder, name) });
  }
  return entries;
}

function generatedBlock(entries) {
  const lines = entries.map(({ key, sha256: digest, bytes }) => `  "${key}": { sha256: "${digest}", bytes: ${bytes} },`);
  return [
    "// BEGIN GENERATED by website/tools/uploadRuntimes.mjs; do not edit.",
    `export const RUNTIME_VERSIONS = { typst: "${VERSIONS.typst}", pyodide: "${VERSIONS.pyodide}", webr: "${VERSIONS.webr}" } as const;`,
    "",
    "/** @public */",
    "export const RUNTIME_FILES: Readonly<Record<string, { sha256: string; bytes: number }>> = {",
    ...lines,
    "};",
    "// END GENERATED",
  ].join("\n");
}

const work = await mkdtemp(join(tmpdir(), "runtimes-"));
try {
  const collected = [...await collectTypst(work), ...await collectPyodide(work), ...await collectWebr(work), ...await collectRPackages(work)];
  const entries = [];
  for (const { key, file } of collected) {
    entries.push({ key, file, sha256: sha256(await readFile(file)), bytes: (await stat(file)).size });
  }
  entries.sort((a, b) => (a.key < b.key ? -1 : 1));
  if (!dryRun) { await putFiles(entries.map(({ key, file }) => ({ key: `runtimes/${key}`, file, contentType: contentType(key) })), work); }
  const source = await readFile(manifestPath, "utf8");
  const next = source.replace(/\/\/ BEGIN GENERATED[\s\S]*?\/\/ END GENERATED/, () => generatedBlock(entries));
  if (next === source && !source.includes("// BEGIN GENERATED")) { throw new Error("runtimeManifest.ts has no GENERATED block."); }
  await writeFile(manifestPath, next);
  console.log(`Wrote ${manifestPath} (${entries.length} files)`);
} finally {
  await rm(work, { recursive: true, force: true });
}
