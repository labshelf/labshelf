/** Resolves a key sequence to a binding and routes it: movement and folders, paper actions, or app-level commands. */
import type { ReadingStatus } from "@labshelf/core";

import { resolveKeymap, type Binding } from "../../keymap.js";
import { PREVIEW_TABS } from "../../preview.js";
import { createTextInput } from "../../createTextInput.js";
import { showInFileSystem } from "../../../platform/index.js";
import { updateNote, openPdf, askTags, setReadingStatus } from "../actions/index.js";
import { exportName, setSort, listExportPapers, copyPaperText } from "../actions/index.js";
import { askTrash, setCutPapers, moveToPicker, moveCutPapers } from "../actions/index.js";
import { askAdd, askRename } from "../actions/index.js";
import { ALL, deriveParentFolder } from "../screenModel.js";
import type { App } from "../app.js";
import { findStep } from "./liveQuery.js";
import { openAsk } from "./overlayInput.js";
import { openFolderPicker, openPaperPicker } from "./overlayPickers.js";

export function runShortcut(app: App, id: string): void {
  app.pending.push(id);
  const resolution = resolveKeymap(app.pending);
  if (resolution.kind === "prefix") { return; }
  const keys = app.pending;
  app.pending = [];
  if (resolution.kind === "none") {
    if (keys.length > 1 && id !== "esc") { runShortcut(app, id); }
    return;
  }
  dispatch(app, resolution.binding);
}

function pageSize(app: App): number {
  return Math.max(1, (app.layout.papers ?? app.layout.writing ?? app.layout.folders)!.h - 1);
}

function dispatch(app: App, binding: Binding): void {
  const page = pageSize(app);
  if (dispatchNavigate(app, binding, page)) { return; }
  if (dispatchPapers(app, binding)) { return; }
  dispatchApp(app, binding);
}

function dispatchNavigate(app: App, binding: Binding, page: number): boolean {
  switch (binding.action) {
    case "down": app.listModel.move(1); return true;
    case "up": app.listModel.move(-1); return true;
    case "top": app.listModel.moveTo("top"); return true;
    case "bottom": app.listModel.moveTo("bottom"); return true;
    case "halfDown": app.listModel.move(Math.floor(page / 2)); return true;
    case "halfUp": app.listModel.move(-Math.floor(page / 2)); return true;
    case "pageDown": app.listModel.move(page); return true;
    case "pageUp": app.listModel.move(-page); return true;
    case "parent": up(app); return true;
    case "enter": moveDown(app); return true;
    case "back": app.historyNav.historyStep("back"); return true;
    case "forward": app.historyNav.historyStep("forward"); return true;
    case "home": app.historyNav.jumpToFolder(ALL); return true;
    case "toggleFlatten":
      app.flatten = !app.flatten;
      app.taskStatus.notify(app.flatten ? "Including sources from subfolders" : "Showing only the sources directly in each folder");
      return true;
    case "previewDown": app.previewScroll += 3; return true;
    case "previewUp": app.previewScroll = Math.max(0, app.previewScroll - 3); return true;
    case "writing": app.focus = "writing"; return true;
    case "nextTab": app.previewTab = (app.previewTab + 1) % PREVIEW_TABS.length; app.previewScroll = 0; return true;
    case "prevTab": app.previewTab = (app.previewTab + PREVIEW_TABS.length - 1) % PREVIEW_TABS.length; app.previewScroll = 0; return true;
    case "reveal": reveal(app); return true;
    default: return false;
  }
}

function reveal(app: App): void {
  const rel = app.listModel.hoveredFolderRel();
  const paper = app.focus === "papers" ? app.listModel.hoveredPaper() : undefined;
  if (paper) { showInFileSystem(paper.record.path); } else if (rel !== undefined) { showInFileSystem(app.ctx.paths.collectionDir(rel)); }
}

function dispatchPapers(app: App, binding: Binding): boolean {
  switch (binding.action) {
    case "open": { const paper = app.listModel.targetPapers()[0]; if (paper) { openPdf(app, paper); } return true; }
    case "filter":
      app.focus = "papers";
      app.filterBeforeEdit = app.filter;
      app.inline = { purpose: "filter", input: createTextInput(app.filter) };
      return true;
    case "find": app.focus = "papers"; app.inline = { purpose: "find", input: createTextInput("") }; return true;
    case "findNext": findStep(app, 1); return true;
    case "findPrev": findStep(app, -1); return true;
    case "search":
      if (app.search === undefined) { app.historyNav.searchOrigin = { folder: app.folder, search: undefined }; }
      app.focus = "papers";
      app.inline = { purpose: "search", input: createTextInput(app.search ?? "") };
      return true;
    case "jumpCollection": openFolderPicker(app, "Jump to folder", (rel) => app.historyNav.jumpToFolder(rel)); return true;
    case "jumpPaper": openPaperPicker(app); return true;
    case "toggleSelect": app.selectionState.toggleSelect(); return true;
    case "visual": app.selectionState.toggleVisual(); return true;
    case "selectAll":
      if (app.focus === "papers") { for (const paper of app.listModel.papers()) { app.selection.add(paper.record.id); } }
      return true;
    case "status": setReadingStatus(app, binding.arg as ReadingStatus); return true;
    case "tags": askTags(app); return true;
    case "note": updateNote(app); return true;
    case "cut": setCutPapers(app); return true;
    case "paste": moveCutPapers(app); return true;
    case "moveTo": moveToPicker(app); return true;
    case "trash": askTrash(app); return true;
    case "add": askAdd(app); return true;
    case "rename": askRename(app); return true;
    case "exportBib":
      openAsk(app, "export", "Export BibTeX", `./${exportName(app)}.bib`,
        `${listExportPapers(app).length} entries; the path is relative to ${process.cwd()}`);
      return true;
    case "yank": void copyPaperText(app, binding.arg ?? "keys"); return true;
    case "sort": setSort(app, binding.arg ?? "title"); return true;
    default: return false;
  }
}

function dispatchApp(app: App, binding: Binding): void {
  switch (binding.action) {
    case "escape": return escape(app);
    case "reload": void app.ctx.store.reload().then(() => app.taskStatus.notify("Sources reloaded")); return;
    case "command":
      openAsk(app, "command", "Command", "",
        "reload · export <file> · mkdir <name> · add <input> · sort <key> [desc] · cd <folder> · where · q");
      return;
    case "help": app.overlay = { kind: "help", scroll: 0 }; return;
    case "quit": void app.quit(); return;
    case "suspend":
      app.term.stopJob();
      return;
  }
}

function escape(app: App): void {
  if (app.selectionState.visualAnchor !== undefined) { return app.selectionState.exitVisual(); }
  if (app.selection.size) { app.selection.clear(); return; }
  if (app.filter) {
    app.filter = "";
    return;
  }
  if (app.cut) {
    app.cut = undefined;
    app.taskStatus.notify("Cut cleared");
    return;
  }
  if (app.search !== undefined) { app.historyNav.leaveSearch(); }
}

function up(app: App): void {
  if (app.focus === "writing") { app.focus = "papers"; return; }
  if (app.focus === "papers") {
    if (app.search !== undefined) { app.historyNav.leaveSearch(); return; }
    app.focus = "folders";
    return;
  }
  app.listModel.setFolder(deriveParentFolder(app.folder));
}

export function moveDown(app: App): void {
  if (app.focus === "writing") { return; }
  if (app.focus === "folders") {
    app.focus = "papers";
    return;
  }
  const paper = app.listModel.hoveredPaper();
  if (paper) { openPdf(app, paper); }
}
