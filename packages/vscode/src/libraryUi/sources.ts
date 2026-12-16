/**
 * Answers the list's messages about sources of other kinds than papers: adding one (with the file picker the form asks for),
 * cancelling, a repo's newer commits, a dataset's files, and opening an item.
 */
import * as vscode from 'vscode';
import {
  deriveSourceKind, isReadAsPdf,
  type HostToUi, type PaperRecord, type SourceAddForm, type SourceAddResult, type SourceErrorCode, type SourceUpdateResult, type SourceVerifyResult, type UiToHost,
} from '@labshelf/core';
import type { ListHostContext } from './handlers.js';

interface SourceFileEntry { path: string; bytes: number }

/** Why a read gave no text, in the codes of core's sources. */
export interface SourceReadFailure { status: 'failed'; code: SourceErrorCode; error: string }

/** One file of an item as text, or why it is not shown. */
export type SourceText = { status: 'text'; text: string } | { status: 'binary' | 'too-large' | 'missing' } | SourceReadFailure;

/** The sources of the open library on this computer; only a desktop host has one, since it needs Git and the disk. Nothing here throws. */
export interface SourcesPort {
  /** `paths` are the files or the folder the user picked, absolute; empty when the form needs none. */
  add(form: SourceAddForm, paths: string[], targetDir: string, signal: AbortSignal): Promise<SourceAddResult>;
  addVersion(item: PaperRecord, signal: AbortSignal): Promise<SourceAddResult>;
  checkForUpdate(item: PaperRecord): Promise<SourceUpdateResult>;
  verify(item: PaperRecord): Promise<SourceVerifyResult>;
  /** Every file of a repo at the item's commit. */
  listRepoFiles(item: PaperRecord, signal: AbortSignal): Promise<{ status: 'ready'; files: SourceFileEntry[]; truncated: boolean } | SourceReadFailure>;
  readRepoFile(item: PaperRecord, file: string, signal: AbortSignal): Promise<SourceText>;
  /** The SHA-256 of each file of a repo at the item's commit, by path; one that cannot be read is left out. Rejects when the commit cannot be had. */
  hashRepoFiles(item: PaperRecord, files: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, string>>;
  /** Gets a repo's files at the item's commit when they are not on this computer. @returns why it could not */
  fetchSnapshot(item: PaperRecord, signal: AbortSignal): Promise<SourceReadFailure | undefined>;
  /** Those of `files` that are in the item's own folder, in the order given. */
  listItemFiles(item: PaperRecord, files: readonly string[]): Promise<SourceFileEntry[]>;
  /** A file in the item's own folder; `file` is "/"-separated and never leaves it. */
  readItemFile(item: PaperRecord, file: string): Promise<SourceText>;
}

// ---- Adding

const PICKERS: Partial<Record<SourceAddForm['kind'], vscode.OpenDialogOptions>> = {
  dataset: { canSelectMany: true, openLabel: 'Add' },
  transcript: { openLabel: 'Add', filters: { Transcripts: ['md', 'txt', 'json', 'jsonl'] } },
  book: { openLabel: 'Add', filters: { PDF: ['pdf'] } },
};

/** The paths the form needs, picked by the user here so the page never names one; undefined when the user closed the picker. */
async function pickPaths(form: SourceAddForm): Promise<string[] | undefined> {
  const options = form.kind === 'book' && !form.pickPdf ? undefined : PICKERS[form.kind];
  if (!options) { return []; }
  const folder = form.kind === 'dataset' && form.pick === 'folder';
  const picked = await vscode.window.showOpenDialog(folder ? { canSelectFolders: true, canSelectFiles: false, openLabel: 'Add' } : options);
  return picked?.length ? picked.map((uri) => uri.fsPath) : undefined;
}

// INVARIANT: one entry per running add, removed when it ends; the request id is the page's own.
const running = new Map<string, AbortController>();

async function runAdd(ctx: ListHostContext, requestId: string, work: (signal: AbortSignal) => Promise<SourceAddResult>): Promise<void> {
  const controller = new AbortController();
  running.set(requestId, controller);
  let result: SourceAddResult;
  try {
    result = await work(controller.signal);
  } catch (error) {
    result = { status: 'failed', code: 'failed', error: error instanceof Error ? error.message : String(error) };
  } finally {
    running.delete(requestId);
  }
  await ctx.post({ type: 'source.addResult', requestId, result });
}

const NO_SOURCES = 'This window cannot add or read sources of this kind. Use LabShelf in VS Code on your computer.';
const unavailable = { status: 'failed', code: 'failed', error: NO_SOURCES } as const;

/** @returns whether the message was about a source, which it then answered */
export async function answerSourceMessage(ctx: ListHostContext, m: UiToHost, toDisk: ((ui: string) => string) | undefined): Promise<boolean> {
  const port = ctx.deps.sources;
  switch (m.type) {
    case 'source.cancel': running.get(m.requestId)?.abort(); return true;
    case 'source.add':
      await runAdd(ctx, m.requestId, async (signal) => {
        if (!port || !toDisk) { return unavailable; }
        const paths = await pickPaths(m.form);
        return paths && !signal.aborted ? port.add(m.form, paths, toDisk(m.folder), signal) : { status: 'cancelled' };
      });
      return true;
    case 'source.addVersion':
      await runAdd(ctx, m.requestId, async (signal) => {
        const [item] = await ctx.papers([m.id]);
        return port && item ? port.addVersion(item, signal) : unavailable;
      });
      return true;
    case 'source.checkUpdate': await ctx.post(await updateReply(ctx, m.id)); return true;
    case 'source.verify': await ctx.post(await verifyReply(ctx, m.id)); return true;
    case 'source.open': {
      const [item] = await ctx.papers([m.id]);
      if (item) { await openSourceItem({ viewer: ctx.deps.sourceViewer, notify: (text) => ctx.notice('info', text) }, item, m.file); }
      return true;
    }
    default: return false;
  }
}

async function updateReply(ctx: ListHostContext, id: string): Promise<HostToUi> {
  const [item] = await ctx.papers([id]);
  return { type: 'source.updateResult', id, result: ctx.deps.sources && item ? await ctx.deps.sources.checkForUpdate(item) : unavailable };
}

async function verifyReply(ctx: ListHostContext, id: string): Promise<HostToUi> {
  const [item] = await ctx.papers([id]);
  return { type: 'source.verifyResult', id, result: ctx.deps.sources && item ? await ctx.deps.sources.verify(item) : { status: 'failed', error: NO_SOURCES } };
}

// ---- Opening

export interface SourceOpeners {
  /** Shows a source's files, at `file` when given; absent where there are no sources of other kinds than papers. */
  viewer: { show(item: PaperRecord, file?: string): Promise<void> } | undefined;
  /** Says why nothing opened. */
  notify(text: string): void;
}

/**
 * Opens an item that is not read as a PDF: a repo, a page, a transcript or a dataset in the source viewer, a talk's link
 * in the browser. The one place that decides how a source is shown.
 */
export async function openSourceItem({ viewer, notify }: SourceOpeners, item: PaperRecord, file?: string): Promise<void> {
  const kind = deriveSourceKind(item);
  if (kind === 'talk') {
    const url = item.source?.kind === 'talk' ? item.source.url : undefined;
    if (url && /^https?:\/\//i.test(url)) { await vscode.env.openExternal(vscode.Uri.parse(url, true)); } else { notify('This talk has no link.'); }
    return;
  }
  if (isReadAsPdf(item)) { notify(`"${item.title}" has no PDF.`); return; }
  if (!viewer) { notify(NO_SOURCES); return; }
  if (file !== undefined && item.source?.kind === 'dataset' && !item.source.files.some((entry) => entry.path === file && entry.stored)) {
    notify(`"${file}" is not in this source's files on this computer.`);
    return;
  }
  await viewer.show(item, file);
}
