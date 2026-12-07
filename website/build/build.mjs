/** Bundles the website demo entries, the share page, the /open/ forwarder and the pdf.js assets the reader demo loads into website/dist/, and builds the app (packages/browser, target site) into website/app/ with its manifest and service worker. */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { writeDemoData } from "./demoData.mjs";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(pkgRoot, "dist");
const appDir = join(pkgRoot, "app");
const browserRoot = resolve(pkgRoot, "../packages/browser");

/** The app under /app/: the browser package's site build (library, reader and options pages), copied whole into website/app/. */
async function buildApp() {
  const run = spawnSync("pnpm", ["--filter", "@labshelf/browser", "run", "build:site"], { cwd: pkgRoot, stdio: "inherit" });
  if (run.status !== 0) throw new Error(`the browser site build failed (exit ${run.status ?? run.signal})`);
  await rm(appDir, { recursive: true, force: true });
  await cp(join(browserRoot, "dist/site"), appDir, { recursive: true });
  await addPwa();
}

// Folders whose files the worker fetches on first use instead of at install: the lazily loaded chunks and the spell-check dictionaries.
const LAZY_APP_DIRS = new Set(["chunks", "dictionaries"]);
// An external script, built from website/src/app/registerWorker.ts: the CSP of /app/* (website/_headers) refuses inline scripts.
const REGISTER_SW = `<script src="registerWorker.js"></script>`;

/** Every file under website/app/ as a sorted list of paths relative to it, with forward slashes. */
async function listAppFiles() {
  const entries = await readdir(appDir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => relative(appDir, join(e.parentPath, e.name)).split(sep).join("/")).sort();
}

/**
 * Makes /app/ installable: links the manifest and the worker's registration script (app/registerWorker.js) from the library page, then bundles website/src/app/serviceWorker.ts
 * to app/sw.js with the build hash (over every file of the app and website/_headers, so any change gives the browser a new worker: the worker's cache
 * keeps each response with the headers it was served with, so a CSP change alone must replace it too) and the shell to precache
 * (everything but source maps and the lazy folders). The manifest and sw.js are written last, so neither is in the hash or the list.
 */
async function addPwa() {
  const index = join(appDir, "index.html");
  const html = await readFile(index, "utf8");
  if (!html.includes("</head>")) throw new Error("app/index.html has no </head> to add the manifest link to");
  await writeFile(index, html.replace("</head>", `<link rel="manifest" href="manifest.webmanifest">\n${REGISTER_SW}\n</head>`));
  await build({
    entryPoints: [join(pkgRoot, "src/app/registerWorker.ts")],
    outfile: join(appDir, "registerWorker.js"),
    bundle: true,
    format: "iife",
    target: "es2022",
    platform: "browser",
    minify: true,
    logLevel: "info",
  });
  const files = await listAppFiles();
  const hash = createHash("sha256");
  for (const file of files) hash.update(`${file}\0`).update(await readFile(join(appDir, file))).update("\0");
  hash.update("_headers\0").update(await readFile(join(pkgRoot, "_headers")));
  const precache = files.filter((file) => !file.endsWith(".map") && !LAZY_APP_DIRS.has(file.split("/")[0]));
  await cp(join(pkgRoot, "src/app/manifest.webmanifest"), join(appDir, "manifest.webmanifest"));
  await build({
    entryPoints: [join(pkgRoot, "src/app/serviceWorker.ts")],
    outfile: join(appDir, "sw.js"),
    bundle: true,
    format: "iife",
    target: "es2022",
    platform: "browser",
    minify: true,
    define: { __APP_BUILD__: JSON.stringify({ hash: hash.digest("hex").slice(0, 16), precache }) },
    logLevel: "info",
  });
}

// pdf.sandbox.mjs is the only user of the QuickJS engine; the reader never loads it.
const SKIP_WASM = new Set(["quickjs-eval.js", "quickjs-eval.wasm"]);

async function copyPdfjs() {
  const require = createRequire(join(pkgRoot, "package.json"));
  const root = join(dirname(require.resolve("pdfjs-dist/package.json")));
  const dest = join(outDir, "pdfjs");
  const copy = (from, to, skip = new Set()) =>
    cp(join(root, from), join(dest, to), { recursive: true, filter: (p) => !skip.has(basename(p)) });
  await mkdir(dest, { recursive: true });
  await copy("legacy/build/pdf.min.mjs", "build/pdf.min.mjs");
  await copy("legacy/build/pdf.worker.min.mjs", "build/pdf.worker.min.mjs");
  await copy("legacy/web/pdf_viewer.mjs", "web/pdf_viewer.mjs");
  await copy("legacy/web/pdf_viewer.css", "web/pdf_viewer.css");
  await copy("legacy/web/images", "web/images");
  for (const dir of ["cmaps", "standard_fonts", "iccs"]) await copy(dir, dir);
  await copy("wasm", "wasm", SKIP_WASM);
}

// TRAP: a text import keeps a sheet's @import rules, which the page cannot follow, so each sheet is bundled with its imports first.
const cssText = {
  name: "css-text",
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, async ({ path }) => {
      const out = await build({ entryPoints: [path], bundle: true, write: false, logLevel: "silent" });
      return { contents: out.outputFiles[0].text, loader: "text" };
    });
  },
};

await rm(outDir, { recursive: true, force: true });
await build({
  entryPoints: { "demos/library": join(pkgRoot, "src/demos/library.ts"), "demos/reader": join(pkgRoot, "src/demos/reader.ts"), share: join(pkgRoot, "src/share.ts"), open: join(pkgRoot, "src/open.ts") },
  outdir: outDir,
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "browser",
  sourcemap: true,
  // The deck view loads as a chunk, only when a deck link is opened.
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  // A stylesheet or icon imported from TS is its text, as in the extension builds.
  loader: { ".svg": "text" },
  // typst.ts is imported lazily by the demos; /open/ only forwards.
  external: ["@myriaddreamin/typst-ts-renderer"],
  plugins: [cssText],
  logLevel: "info",
});
await copyPdfjs();
await writeDemoData(pkgRoot, outDir);
await cp(join(pkgRoot, "demo-library/papers/Language models/Reasoning/wei2022chainofthought/paper.pdf"), join(outDir, "demos/paper.pdf"));
await buildApp();
