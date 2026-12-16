/**
 * Opens what the list's rows and the file tray name: a paper's notes, a project or Space note in the LabShelf notes editor, a Space in the
 * Spaces view and an entry of a paper folder. The webview is untrusted, so a file never leaves its paper, project or Space folder.
 */
import * as vscode from 'vscode';
import { createPaperFiles, type NoteRef, type UiToHost } from '@labshelf/core';
import { openInNotesEditor } from '../writing/notesEditor/index.js';
import { LOG_MODULE } from './citationMap.js';
import type { ListHostContext } from './handlers.js';

// The webview is untrusted; parseUiMessage already checks the name, and this keeps the path inside the paper folder
// even if that guard changes.
const isOneSegment = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\\]/.test(name);

/** The file `/`-separated `file` names below `folder`, or undefined when it leaves the folder (the webview is untrusted). */
export function resolveBelow(ctx: ListHostContext, folder: string, file: string): string | undefined {
  const path = ctx.deps.pathOps;
  const target = path.resolve(folder, ...file.split('/'));
  const relative = path.relative(folder, target);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) { return undefined; }
  return target;
}

/** Opens a project or Space note; it stays inside its folder, however the webview spells the file. */
export async function openNote(ctx: ListHostContext, ref: Exclude<NoteRef, { kind: 'paper' }>): Promise<void> {
  const folder = ref.kind === 'project' ? ctx.deps.projectBacklinks?.projectFolder(ref.id) : isOneSegment(ref.id) ? ctx.deps.spaces?.current()?.spaceDir(ref.id) : undefined;
  if (!folder) {
    await ctx.deps.logger.log('WARN', LOG_MODULE, 'List asked for a note of a place that is not here', { ...ref });
    ctx.notice('error', ref.kind === 'project' ? `The project "${ref.id}" is not in the Writing view` : 'That Space is not in this library');
    return;
  }
  const target = resolveBelow(ctx, folder, ref.file);
  if (!target) {
    await ctx.deps.logger.log('WARN', LOG_MODULE, 'List asked for a note outside its folder', { ...ref });
    return;
  }
  await ctx.deps.logger.log('INFO', LOG_MODULE, 'List opens a note', { ...ref });
  await openInNotesEditor(vscode.Uri.file(target));
}

export async function openSpace(ctx: ListHostContext, id: string): Promise<void> {
  const spaces = ctx.deps.spaces?.current();
  if (!spaces) {
    await ctx.deps.logger.log('WARN', LOG_MODULE, 'List asked to open a Space without the Spaces', { id });
    return;
  }
  await spaces.port.openSpace(id, 'papers');
}

// The absolute path of one entry of a paper folder, or undefined (with a notice for a bad name) when it cannot be one.
async function entryUri(ctx: ListHostContext, id: string, name: string): Promise<vscode.Uri | undefined> {
  if (!isOneSegment(name)) {
    await ctx.deps.logger.log('WARN', LOG_MODULE, 'List sent a file name that leaves the paper folder', { id, name });
    ctx.notice('error', `"${name}" is not a file of this source`);
    return undefined;
  }
  const [paper] = await ctx.papers([id]);
  return paper && vscode.Uri.file(ctx.deps.pathOps.join(paper.path, name));
}

async function openFile(ctx: ListHostContext, uri: vscode.Uri): Promise<void> {
  const stat = await vscode.workspace.fs.stat(uri);
  if ((stat.type & vscode.FileType.Directory) !== 0) {
    await vscode.commands.executeCommand('revealInExplorer', uri);
    return;
  }
  await vscode.commands.executeCommand('vscode.open', uri, vscode.ViewColumn.Beside);
}

/** Opens the paper's notes.qmd, at the path the library layout gives it, in the LabShelf notes editor. */
export async function openPaperNotes(ctx: ListHostContext, id: string): Promise<void> {
  const [paper] = await ctx.papers([id]);
  if (!paper) { return; }
  await openInNotesEditor(vscode.Uri.file(createPaperFiles(paper.path, ctx.deps.pathOps.join).notes));
}

/** Makes a notebook project from the paper's notes; the command asks its title. */
export async function notebookFromPaperNotes(ctx: ListHostContext, id: string): Promise<void> {
  const [paper] = await ctx.papers([id]);
  if (!paper) { return; }
  const notes = vscode.Uri.file(createPaperFiles(paper.path, ctx.deps.pathOps.join).notes);
  try {
    await vscode.workspace.fs.stat(notes);
  } catch {
    ctx.notice('info', 'This paper has no notes yet');
    return;
  }
  await vscode.commands.executeCommand('labshelf.notebook.fromNote', notes);
}

export async function onEntryMessage(ctx: ListHostContext, m: UiToHost & { name: string; id: string }): Promise<void> {
  const uri = await entryUri(ctx, m.id, m.name);
  if (!uri) { return; }
  if (m.type === 'paper.openFile') { await openFile(ctx, uri); }
  if (m.type === 'paper.revealFile') { await vscode.commands.executeCommand('revealFileInOS', uri); }
  if (m.type === 'paper.copyFilePath') {
    await vscode.env.clipboard.writeText(uri.fsPath);
    ctx.notice('ok', `Copied the path of ${m.name}`);
  }
}
