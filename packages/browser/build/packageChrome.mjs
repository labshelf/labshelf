/** Packs dist/chrome into the Chrome Web Store zip, dist/labshelf-chrome-<version>.zip: no `key`, no source maps. */
import { execFileSync } from "node:child_process";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const built = resolve(pkgRoot, "dist/chrome");
const stage = resolve(pkgRoot, "dist/store-chrome");

async function main() {
  await rm(stage, { recursive: true, force: true });
  await cp(built, stage, { recursive: true });

  // The store refuses a manifest with `key`; the store item has its own id (documents/release/chrome-web-store.md).
  const manifestPath = join(stage, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  delete manifest.key;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const entries = await readdir(stage, { recursive: true });
  await Promise.all(entries.filter((p) => p.endsWith(".map")).map((p) => rm(join(stage, p))));

  const zip = resolve(pkgRoot, `dist/labshelf-chrome-${manifest.version}.zip`);
  await rm(zip, { force: true });
  execFileSync("zip", ["-qr", zip, "."], { cwd: stage });
  process.stdout.write(`[labshelf-browser] packed ${zip}\n`);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
