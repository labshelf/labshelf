// Spike 1.2 (e): runs core's moveToFolder, bundled unchanged from packages/core/src/library/moveToFolder.ts,
// between two in-memory LibraryFileSystems (trial store -> fake Helper FS). Usage: node move-node.mjs > logs/move-node.log
import { countPapers, moveToFolder, MoveToFolderError } from "./page/moveToFolder.bundle.js";
import { MemoryFs, seedTrial } from "./page/memoryFs.js";

const logger = {
  log: async (level, module, msg, data) => console.log(`  [${level}] ${module}: ${msg}`, data ? JSON.stringify(data) : ""),
  error: async (module, err, data) => console.log(`  [ERROR] ${module}: ${err?.message ?? err}`, data ? JSON.stringify(data) : ""),
};
const files = (fs) => [...fs.files.keys()].sort();

async function scenario(name, run) {
  console.log(`\n## ${name}`);
  try { await run(); } catch (err) { console.log(`  THREW ${err.name}: ${err.message}`); }
}

await scenario("clean move: 4 papers + a writing file", async () => {
  const from = new MemoryFs(); const to = new MemoryFs();
  await seedTrial(from);
  console.log("  papers before:", await countPapers(from));
  const r = await moveToFolder({ from, to, logger });
  console.log("  result:", JSON.stringify(r));
  console.log("  source files left:", JSON.stringify(files(from)), "papers:", await countPapers(from));
  console.log("  source empty dirs left:", [...from.dirs].filter(Boolean).length);
  console.log("  target files:", files(to).length, "papers:", await countPapers(to));
});

await scenario("conflict: target already has trial-2 with other bytes", async () => {
  const from = new MemoryFs(); const to = new MemoryFs();
  await seedTrial(from);
  await to.writeText("papers/trial-2/metadata.yaml", "id: trial-2\ntitle: Something else\n");
  const r = await moveToFolder({ from, to, logger });
  console.log("  result:", JSON.stringify(r));
  console.log("  source papers left:", await countPapers(from));
});

await scenario("failure on trial-3 write, then retry", async () => {
  const from = new MemoryFs(); const to = new MemoryFs();
  await seedTrial(from);
  to.failWriteOn = "trial-3/paper.pdf";
  try { await moveToFolder({ from, to, logger }); } catch (err) {
    console.log(`  threw ${err.name} moved=${JSON.stringify(err.moved)} paperId=${err.paperId} (is MoveToFolderError: ${err instanceof MoveToFolderError})`);
  }
  console.log("  source papers left:", await countPapers(from), "target papers:", await countPapers(to), "trashed in target:", JSON.stringify(to.trashed));
  to.failWriteOn = undefined;
  const r = await moveToFolder({ from, to, logger });
  console.log("  retry result:", JSON.stringify(r), "source papers left:", await countPapers(from), "target papers:", await countPapers(to));
});

await scenario("interrupted clear: target already holds identical copy (earlier move copied, did not clear)", async () => {
  const from = new MemoryFs(); const to = new MemoryFs();
  await seedTrial(from);
  for (const f of files(from)) await to.writeFile(f, await from.readFile(f));
  const r = await moveToFolder({ from, to, logger });
  console.log("  result:", JSON.stringify(r), "source papers left:", await countPapers(from));
});
