/** Bundles the @labshelf/browser MV3 extension for chrome and firefox targets (capture only: popup, background, content scripts), and the website app (target site, served under /app/) with the library, reader and options pages. */
import { build as esbuild } from "esbuild";
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleRelayWorker, bundleShareWorker } from "../../core/tools/relayWorker/bundleRelayWorker.mjs";
import { copyAssets } from "./copyAssets.mjs";
import { vendorDictionaries } from "./vendorDictionaries.mjs";
import { vendorFonts } from "./vendorFonts.mjs";
import { vendorReader } from "./vendorReader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, "..");
const srcRoot = resolve(pkgRoot, "src");
const outRoot = resolve(pkgRoot, "dist");

const ENTRIES = [
  // TRAP: every ESM entry is code-split. Unsplit, a dynamic import anywhere in @labshelf/core makes esbuild wrap the modules it
  // reaches in lazy initialisers that an import through the core barrel never runs, so a top-level read of one (COLOR_TOKENS) is undefined.
  { entry: "background/entry.ts", out: "background/index.js", format: "esm", splitting: true },
  { entry: "popup/entry.ts", out: "popup/index.js", format: "esm", splitting: true },
  // The library, reader and options pages are the site's (/app/); the extension ships none of them.
  { entry: "options/entry.ts", out: "options/index.js", format: "esm", splitting: true, siteOnly: true },
  // Code-split: each workspace tab kind is a dynamic import, emitted as its own chunk under libraryPage/chunks.
  // Only the library page deploys the relay, so only it carries the Worker script.
  { entry: "libraryUi/libraryPage.ts", out: "libraryPage/pageEntry.js", format: "esm", splitting: true, relayWorker: true, siteOnly: true },
  // The PDF reader page: the shared reader UI from @labshelf/core/dom over an in-page host. It hosts notes, so the math chunk loads lazily
  // here too, emitted under reader/chunks.
  { entry: "libraryUi/reader/readerPage.ts", out: "reader/index.js", format: "esm", splitting: true, siteOnly: true },
  // The Typst compiler's worker; the PDF preview of a Typst project starts it.
  { entry: "runtimes/typstWorker.ts", out: "runtimes/typstWorker.js", format: "esm", splitting: true, siteOnly: true },
  // Chrome's offscreen document, where pdf.js reads page 1 of a PDF the background matches to a paper.
  { entry: "capture/offscreen.ts", out: "import/offscreen.js", format: "esm", chromeOnly: true },
  // Classic script: runs in <head> before the stylesheets so the theme is set pre-paint.
  { entry: "platform/themeStartup.ts", out: "ui/themeStartup.js", format: "iife" },
  // Content scripts are classic scripts too: no module loading in page worlds.
  { entry: "content/entry.ts", out: "content/searchResults.js", format: "iife" },
  // The bridge between the app on labshelf.org/app/ and the background (spec 8.2 adds its source; skipped until it exists).
  { entry: "content/siteBridgeEntry.ts", out: "content/siteBridge.js", format: "iife" },
];

// The extension's targets, built by default; `site` (the website's /app/) is only built when asked for.
const EXTENSION_TARGETS = ["chrome", "firefox"];
const TARGETS = [...EXTENSION_TARGETS, "site"];

// The site has the library, reader and options pages and the Typst worker only: no background, popup, content script or offscreen document.
// The theme script is classic and the pages load it in <head>, so it stays. The shared chunks land in one chunks/ folder.
const SITE_ENTRIES = new Set(["libraryUi/libraryPage.ts", "libraryUi/reader/readerPage.ts", "options/entry.ts", "runtimes/typstWorker.ts", "platform/themeStartup.ts"]);

/** On the site platform/bx.ts (the WebExtension API) is replaced by platform/bx.web.ts (the page's own APIs). */
const siteBxPlugin = {
  name: "site-bx",
  setup(build) {
    const bx = resolve(srcRoot, "platform/bx");
    build.onResolve({ filter: /(^|\/)bx$/ }, (args) =>
      args.resolveDir && resolve(args.resolveDir, args.path) === bx ? { path: resolve(srcRoot, "platform/bx.web.ts") } : undefined);
  },
};

function parseTargetFlag() {
  const arg = process.argv.find((a) => a.startsWith("--target="));
  if (!arg) return null;
  const value = arg.slice("--target=".length);
  if (!TARGETS.includes(value)) {
    throw new Error(`Unknown --target=${value}. Expected one of: ${TARGETS.join(", ")}`);
  }
  return value;
}

async function buildOne(target, workerScripts) {
  const outDir = resolve(outRoot, target);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const site = target === "site";
  await Promise.all(
    ENTRIES.filter((e) => (site ? SITE_ENTRIES.has(e.entry) : !e.siteOnly && (!e.chromeOnly || target === "chrome")))
      .map((e) =>
      esbuild({
        ...(e.splitting
          ? {
              entryPoints: [{ in: resolve(srcRoot, e.entry), out: basename(e.out, ".js") }],
              // The site shares one chunks/ folder at its root; the extension keeps each page's chunks beside it.
              outdir: resolve(outDir, site ? "." : dirname(e.out)),
              entryNames: site ? `${dirname(e.out)}/[name]` : "[name]",
              chunkNames: "chunks/[name]-[hash]",
              splitting: true,
            }
          : { entryPoints: [resolve(srcRoot, e.entry)], outfile: resolve(outDir, e.out) }),
        bundle: true,
        format: e.format,
        // pdf.js 6.3 (the reader) needs Chrome 125 / Firefox 128; the manifests declare the same minimums.
        target: ["chrome125", "firefox128"],
        platform: "browser",
        // typst.ts names its optional renderer in code the PDF compiler never reaches.
        external: ["@myriaddreamin/typst-ts-renderer"],
        // The site ships no source maps: they carry the sources, which would name modules the site never loads.
        sourcemap: !site,
        // A stylesheet imported from TS is its text (shadow-root styles in content scripts).
        loader: { ".css": "text" },
        plugins: site ? [siteBxPlugin] : [],
        define: {
          "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production"),
          ...(e.relayWorker ? workerScripts : {}),
        },
        logLevel: "info",
      })
    )
  );

  await copyAssets({ srcRoot, outDir, target, pkgRoot });
  await vendorReader({ outDir, pkgRoot });
  await vendorFonts({ outDir, pkgRoot });
  // Spell-check dictionaries serve the library page only, which the extension no longer has.
  if (site) await vendorDictionaries({ outDir });
  // The library page is the site's index.html, so the dictionaries it reads relative to itself sit at the root.
  if (site) await rename(resolve(outDir, "libraryPage/dictionaries"), resolve(outDir, "dictionaries"));
  // eslint-disable-next-line no-console
  console.log(`[labshelf-browser] built ${target} → ${outDir}`);
  if (!site) await mirrorToVmShare(target, outDir);
}

/** Copies a built target to `$LABSHELF_VM_SHARE/labshelf-<target>`, the folder a test VM loads unpacked; unset skips it. */
async function mirrorToVmShare(target, outDir) {
  const share = process.env.LABSHELF_VM_SHARE;
  if (!share) return;
  const dest = resolve(share, `labshelf-${target}`);
  await rm(dest, { recursive: true, force: true });
  await cp(outDir, dest, { recursive: true });
  // eslint-disable-next-line no-console
  console.log(`[labshelf-browser] mirrored ${target} → ${dest}`);
}

async function main() {
  const single = parseTargetFlag();
  const targets = single ? [single] : EXTENSION_TARGETS;
  // CONTRACT: documents/contracts/relay.md#deploy — a bundle that deploys the relay also deploys the share Worker.
  const workerScripts = {
    RELAY_WORKER_SCRIPT: JSON.stringify(await bundleRelayWorker()),
    SHARE_WORKER_SCRIPT: JSON.stringify(await bundleShareWorker()),
  };
  for (const t of targets) {
    await buildOne(t, workerScripts);
  }
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
