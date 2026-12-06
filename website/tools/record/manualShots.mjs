// Saves the end-user manual's stills as website/media/manual/<name>.webp from an isolated VS Code window on the demo library.
// Usage: node website/tools/record/manualShots.mjs <@vscode/test-electron Code binary> <scratch dir> [shot names]
// The scratch dir holds the demo library at lib/ (node website/tools/fetchDemoLibrary.mjs <scratch>/lib); build the
// extension first with `node scripts/agents/run.mjs build vscode`. Clips (clip-*) go through encode.mjs as website/media/manual/<name>.{webm,mp4,jpg}.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { launchHost } from "./vscode/host.mjs";
import { MANUAL_SHOTS } from "./vscode/manualTakes.mjs";
import { frameWorkbench, pause } from "./vscode/workbench.mjs";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "media", "manual");
const [codeBin, scratch, ...names] = process.argv.slice(2);
if (!codeBin || !scratch) {
  console.error("Usage: node manualShots.mjs <Code binary> <scratch dir> [shot names]");
  process.exit(2);
}
const unknown = names.filter((name) => !MANUAL_SHOTS[name]);
if (unknown.length > 0) throw new Error(`unknown shots: ${unknown.join(", ")}; known: ${Object.keys(MANUAL_SHOTS).join(", ")}`);

const host = await launchHost({ codeBin, scratch, workspace: process.env.REC_WORKSPACE ?? "projects/llm-reasoning-notes" });
const failed = [];
try {
  await frameWorkbench(host.page);
  // The extension activates and indexes the library in the first seconds.
  await pause(4000);
  for (const name of names.length > 0 ? names : Object.keys(MANUAL_SHOTS)) {
    try {
      await MANUAL_SHOTS[name](host.page, { library: host.library, out, scratch, name });
      console.log(`shot ${name}`);
    } catch (error) {
      failed.push(name);
      console.error(`FAILED ${name}: ${error.message}`);
      await host.page.screenshot({ path: join(scratch, `failed-${name}.png`) }).catch(() => undefined);
    }
  }
} finally {
  await host.stop();
}
if (failed.length > 0) process.exitCode = 1;
