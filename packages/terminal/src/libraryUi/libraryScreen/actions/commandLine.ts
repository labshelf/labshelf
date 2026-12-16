/** Runs the : command line: a small set of ex-style commands over the same actions the keys trigger. */
import * as path from "node:path";

import { isSortField, SORT_KEYS } from "../../../config.js";
import { applyImport, describeImport, describeImportResult, prepareImport, writeLibraryExport, ImportSourceError } from "../../../cli/migrationCommands.js";
import { createTextInput } from "../../createTextInput.js";
import { ALL } from "../screenModel.js";
import type { App } from "../app.js";
import { openConflicts } from "../conflicts/index.js";
import { applyAsk } from "../input/index.js";
import { importInputs, readAddFolder } from "./createAndRename.js";
import { setSort } from "./paperExportActions.js";

export function runCommand(app: App, line: string): void {
  const [name = "", ...args] = line.split(/\s+/).filter(Boolean);
  const rest = line.slice(name.length).trim();
  switch (name) {
    case "": return;
    case "q": case "quit": case "wq": void app.quit(); return;
    case "reload": case "r": void app.ctx.store.reload().then(() => app.taskStatus.notify("Sources reloaded")); return;
    case "help": case "h": app.overlay = { kind: "help", scroll: 0 }; return;
    case "export":
      if (!rest) { app.taskStatus.notify("Usage: :export <file.bib>", "warn"); return; }
      applyAsk(app, { kind: "prompt", purpose: "export", title: "", input: createTextInput(rest), completions: [], targets: [] });
      return;
    case "mkdir":
      if (!rest) { app.taskStatus.notify("Usage: :mkdir <name>", "warn"); return; }
      applyAsk(app, { kind: "prompt", purpose: "add", title: "", input: createTextInput(rest), completions: [], targets: [readAddFolder(app), "folder"] });
      return;
    case "add":
      if (!rest) { app.taskStatus.notify("Usage: :add <pdf | folder | url | doi | arxiv id>", "warn"); return; }
      void importInputs(app, [rest], readAddFolder(app));
      return;
    case "import-library":
      if (!rest) { app.taskStatus.notify("Usage: :import-library <folder | .zip | .bib/.ris/.json file>", "warn"); return; }
      void app.taskStatus.task("import", "reading", () => askImportLibrary(app, rest));
      return;
    case "export-library":
      if (!rest) { app.taskStatus.notify("Usage: :export-library <file.zip>", "warn"); return; }
      void app.taskStatus.task("export", "exporting", () => exportLibrary(app, rest));
      return;
    case "conflicts": openConflicts(app); return;
    case "sort": return runSort(app, args);
    case "cd": return runCd(app, rest);
    case "where":
      app.taskStatus.notify(`Library: ${app.ctx.paths.root} · log: ${app.ctx.logPath}`);
      return;
    default:
      app.taskStatus.notify(`Unknown command "${name}" — ? lists the keys`, "warn");
  }
}

function runSort(app: App, args: string[]): void {
  const key = args[0] ?? "title";
  if (!isSortField(key)) { app.taskStatus.notify(`Unknown sort key "${key}" (${SORT_KEYS.join(", ")})`, "warn"); return; }
  setSort(app, args[1] === "desc" || args[1] === "reverse" ? `${key}!` : key);
}

function runCd(app: App, rest: string): void {
  const rel = rest.replace(/^papers\/?/, "").replace(/^\/+|\/+$/g, "");
  if (!app.ctx.store.collection(rel)) { app.taskStatus.notify(`No folder "${rest}"`, "warn"); return; }
  app.historyNav.jumpToFolder(rel === "" ? ALL : rel);
}

const PREVIEW_ROWS = 5;

/** Shows what importing `picked` would do and asks `Import? (y/n)`; on y, imports it with a status-bar task. */
async function askImportLibrary(app: App, picked: string): Promise<void> {
  let prepared: Awaited<ReturnType<typeof prepareImport>>;
  try {
    prepared = await prepareImport(app.ctx, picked);
  } catch (error) {
    if (!(error instanceof ImportSourceError)) { throw error; }
    app.taskStatus.notify(error.message, "warn");
    return;
  }
  const { counts } = prepared.plan;
  if (counts.new + counts.attachPdf === 0) {
    const held = describeImport(prepared).slice(1).map((line) => line.trim()).join(", ");
    app.taskStatus.notify(held === "" ? "Nothing new to import" : `Nothing new to import: ${held}`, "warn");
    return;
  }
  app.overlay = {
    kind: "confirm",
    title: "Import library",
    lines: [...describeImport(prepared, { limit: PREVIEW_ROWS }), "", "Import? (y/n)"],
    onYes: () => void app.taskStatus.task("import", "importing", async () => {
      const result = await applyImport(app.ctx, prepared, {
        onProgress: (done, total, title) => app.taskStatus.notify(`Importing ${done + 1} of ${total}: "${title}"`),
      });
      app.taskStatus.notify(describeImportResult(result).join(" "), result.outcomes.some((outcome) => outcome.status === "failed") ? "warn" : "info");
    }),
  };
}

async function exportLibrary(app: App, file: string): Promise<void> {
  const target = path.resolve(file);
  const count = await writeLibraryExport(app.ctx, target, { embed: true });
  app.taskStatus.notify(`Exported ${count} ${count === 1 ? "source" : "sources"} to ${target}`);
}
