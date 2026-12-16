// Puts files into the labshelf-assets R2 bucket through `wrangler r2 bulk put`, one run per content type, since the type is a flag of the whole run.
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BUCKET = "labshelf-assets";
const WRANGLER = "wrangler@4.171.1";
const website = join(dirname(fileURLToPath(import.meta.url)), "..");

/** `files` are `{key, file, contentType}`; `work` is a folder for the list each run reads. */
export async function putFiles(files, work) {
  for (const type of new Set(files.map(({ contentType }) => contentType))) {
    const batch = files.filter(({ contentType }) => contentType === type);
    const list = join(work, "r2-files.json");
    await writeFile(list, JSON.stringify(batch.map(({ key, file }) => ({ key, file }))));
    console.log(`Uploading ${batch.length} files (${type})`);
    execFileSync("npx", ["--yes", WRANGLER, "r2", "bulk", "put", BUCKET, "--filename", list, "--content-type", type, "--remote", "--force"], { cwd: website, stdio: "inherit" });
  }
}
