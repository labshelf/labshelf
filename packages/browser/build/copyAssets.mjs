/**
 * Copies manifests and static HTML/CSS/image files into the per-target dist folder.
 * The site target has no manifest and only the library, reader and options pages, with their HTML rewritten for the /app/ layout;
 * the extension targets ship none of those pages.
 */
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, extname, join, posix, relative, resolve } from "node:path";

const STATIC_EXTENSIONS = new Set([".html", ".css", ".svg", ".png", ".woff", ".woff2"]);

// The site's pages: source HTML (the library page is the app's index.html) and where it lands.
const SITE_PAGES = [
  { src: "libraryPage/index.html", out: "index.html" },
  { src: "reader/index.html", out: "reader/index.html" },
  { src: "options/index.html", out: "options/index.html" },
];
// Folders of the extension that the site does not ship (their static files included).
const SITE_SKIP_DIRS = new Set(["popup", "import", "content", "background", "capture"]);
// The site's page folders, which the extension does not ship.
const EXTENSION_SKIP_DIRS = new Set(["libraryPage", "reader", "options"]);

/**
 * Rewrites the relative URLs of a page's HTML to be relative to the app root and adds a <base> that points there, so every
 * page (and bx.web's getURL, which resolves against document.baseURI) sees the same root wherever /app/ is hosted.
 */
export function rewriteSiteHtml(html, srcPath, outPath) {
  const pageDir = posix.dirname(srcPath.split("\\").join("/"));
  const toRoot = (url) => (/^([a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(url) ? url : posix.normalize(posix.join(pageDir, url)));
  const rewritten = html.replace(/\b(href|src)="([^"]*)"/g, (_m, attr, url) => `${attr}="${toRoot(url)}"`);
  const depth = posix.dirname(outPath.split("\\").join("/")) === "." ? 0 : outPath.split(/[\\/]/).length - 1;
  const base = depth === 0 ? "./" : "../".repeat(depth);
  return rewritten.replace(/<meta charset="[^"]*"\s*\/?>/i, (meta) => `${meta}\n<base href="${base}">`);
}

async function copySiteAssets({ srcRoot, outDir }) {
  for (const file of await readdir(srcRoot, { recursive: true })) {
    const ext = extname(file).toLowerCase();
    if (!STATIC_EXTENSIONS.has(ext) || ext === ".html" || SITE_SKIP_DIRS.has(file.split(/[\\/]/)[0])) continue;
    await cp(join(srcRoot, file), join(outDir, file));
  }
  for (const page of SITE_PAGES) {
    const html = await readFile(join(srcRoot, page.src), "utf8");
    await mkdir(dirname(join(outDir, page.out)), { recursive: true });
    await writeFile(join(outDir, page.out), rewriteSiteHtml(html, page.src, page.out));
  }
}

export async function copyAssets({ srcRoot, outDir, target, pkgRoot }) {
  if (target === "site") return copySiteAssets({ srcRoot, outDir });
  const manifestSrc = resolve(pkgRoot, `manifest.${target}.json`);
  if (!existsSync(manifestSrc)) {
    throw new Error(`Missing manifest for target=${target}: ${relative(pkgRoot, manifestSrc)}`);
  }
  await cp(manifestSrc, join(outDir, "manifest.json"));

  for (const file of await readdir(srcRoot, { recursive: true })) {
    // Only Chrome has offscreen documents.
    if (target === "firefox" && file === join("import", "offscreen.html")) continue;
    if (EXTENSION_SKIP_DIRS.has(file.split(/[\\/]/)[0])) continue;
    if (STATIC_EXTENSIONS.has(extname(file).toLowerCase())) {
      await cp(join(srcRoot, file), join(outDir, file));
    }
  }
}
