/** Answers the source viewer page over a host's port: files, notes on lines, citations, versions and bringing notes. */
// INVARIANT: one answer per request with a requestId, and none after dispose; a message the guard refuses gets no answer.
import { KeyedQueue } from "../../async/index.js";
import { formatError } from "../../errors/index.js";
import { createTextAnchor } from "../anchors/index.js";
import { describeSourceError } from "../errorCode.js";
import { createLineCitation } from "../lineCitation.js";
import { createChosenNotes, planBring, type BringPlan } from "./bring.js";
import { describeCodeNotes, listCodeNotes } from "./codeNotes.js";
import { parseViewerMessage } from "./guard.js";
import type { ViewerHostPort, ViewerListing } from "./port.js";
import type { HostToViewer, ViewerFileContent, ViewerPlace, ViewerToHost } from "./protocol.js";

export interface ViewerController {
  /** Takes whatever the page posted. Never rejects. */
  handle(raw: unknown): Promise<void>;
  /** Sends the notes again; the host calls it when the notes file changes. */
  refreshNotes(): Promise<void>;
  /** Shows a file in a page that is already open. */
  showFile(path: string): Promise<void>;
  /** Stops what runs; nothing is posted or written afterwards. */
  dispose(): void;
}

export interface ViewerControllerOptions {
  port: ViewerHostPort;
  post(message: HostToViewer): void;
  /** The file shown first; the README, else the only file, when absent. */
  startPath?: string;
}

type Request = Extract<ViewerToHost, { requestId: string }>;
type ReadyListing = Extract<ViewerListing, { status: "ready" }>;

const README = /^readme(\.(md|markdown|rst|txt|org|adoc))?$/i;
const NOT_TEXT: Readonly<Record<"binary" | "too-large" | "missing", string>> = {
  binary: "This is not a text file.", "too-large": "This file is too large to show.", missing: "This file is not in the source's files.",
};

function deriveStartPath({ files }: ReadyListing): string | undefined {
  return files.find(({ path }) => README.test(path))?.path ?? (files.length === 1 ? files[0]!.path : undefined);
}

class ViewerSession implements ViewerController {
  private readonly ending = new AbortController();
  private readonly signal = this.ending.signal;
  // INVARIANT: every write of this page runs in this queue, so a repeated request sees what the first one wrote.
  private readonly writes = new KeyedQueue();
  private readonly bodies = new Map<string, string>();
  private ready: ReadyListing | undefined;
  private loading: Promise<ViewerListing> | undefined;
  private notesRun = 0;
  private planning: AbortController | undefined;
  private plan: BringPlan | undefined;

  constructor(private readonly port: ViewerHostPort, private readonly post: ViewerControllerOptions["post"], private start: string | undefined) {}

  private send(message: HostToViewer): void { if (!this.signal.aborted) { this.post(message); } }

  private loadListing(): Promise<ViewerListing> {
    if (this.ready) { return Promise.resolve(this.ready); }
    this.loading ??= this.port.listFiles(this.signal)
      .catch((error: unknown): ViewerListing => ({ status: "failed", code: "failed", error: formatError(error) }))
      .then((listing) => { if (listing.status === "ready") { this.ready = listing; } return listing; })
      .finally(() => { this.loading = undefined; });
    return this.loading;
  }

  /** Reads only what the item lists; a listing cut short leaves the check to the port. */
  private async readFile(path: string): Promise<ViewerFileContent> {
    const listing = await this.loadListing();
    if (listing.status === "failed") { return listing; }
    if (!listing.truncated && !listing.files.some((file) => file.path === path)) { return { status: "missing" }; }
    try {
      return await this.port.readFile(path, this.signal);
    } catch (error) {
      return { status: "failed", code: "failed", error: formatError(error) };
    }
  }

  private async readText(path: string): Promise<string> {
    const content = await this.readFile(path);
    if (content.status === "text") { return content.text; }
    throw new Error(content.status === "failed" ? describeSourceError(content.code, content.error) : NOT_TEXT[content.status]);
  }

  private async anchorAt({ path, lines }: ViewerPlace): Promise<NonNullable<Awaited<ReturnType<typeof createTextAnchor>>>> {
    const anchor = await createTextAnchor(await this.readText(path), path, lines);
    if (!anchor) { throw new Error("These lines are empty or not in the file."); }
    return anchor;
  }

  async refreshNotes(): Promise<void> {
    const run = ++this.notesRun;
    try {
      const notes = listCodeNotes(await this.port.readNotes());
      const described = await describeCodeNotes(notes, async (path) => {
        // Without the pinned files there is nothing to compare with, and a read would try to fetch them again.
        const content = this.ready && await this.readFile(path);
        return content?.status === "text" ? content.text : undefined;
      });
      if (run !== this.notesRun || this.signal.aborted) { return; }
      this.bodies.clear();
      for (const { id, stored } of notes) { this.bodies.set(id, stored); }
      this.send({ type: "notes", notes: described });
    } catch (error) {
      if (!this.signal.aborted) { this.port.report("notes.read", error); }
    }
  }

  private async sendSource(): Promise<ViewerListing> {
    const listing = await this.loadListing();
    if (listing.status === "failed") {
      this.send({ type: "source", source: this.port.source, files: [], truncated: false, unavailable: { code: listing.code, error: listing.error } });
    } else {
      const first = this.start ?? deriveStartPath(listing);
      this.send({ type: "source", source: this.port.source, files: listing.files, truncated: listing.truncated, ...(first !== undefined && { startPath: first }) });
    }
    await this.refreshNotes();
    return listing;
  }

  /** Runs one change of the notes file after the ones before it, then shows the result. */
  private async write(change: () => Promise<void>): Promise<void> {
    await this.writes.run("notes", async () => {
      this.signal.throwIfAborted();
      try {
        await change();
      } finally {
        await this.refreshNotes();
      }
    });
  }

  /** The body the page shows for a note; only a note on lines that it was sent can be changed. */
  private shownBody(noteId: string): string {
    const body = this.bodies.get(noteId);
    if (body === undefined) { throw new Error("This note is not in the source's notes any more."); }
    return body;
  }

  private async runPlan(message: Extract<ViewerToHost, { type: "bring.plan" }>): Promise<void> {
    this.planning?.abort(new Error("Another search replaced this one."));
    const own = new AbortController();
    this.planning = own;
    this.plan = undefined;
    const version = this.port.source.otherVersions.some(({ id }) => id === message.fromId) ? await this.port.otherVersion(message.fromId) : undefined;
    if (!version) { throw new Error("The other version is not in the library any more."); }
    const made = await planBring(this.port, version, AbortSignal.any([this.signal, own.signal]));
    own.signal.throwIfAborted();
    this.plan = made;
    this.send({ type: "bring.plan.result", requestId: message.requestId, fromId: message.fromId, candidates: made.candidates, searchedAll: made.searchedAll });
  }

  private async applyPlan({ fromId, notes }: Extract<ViewerToHost, { type: "bring.apply" }>): Promise<void> {
    const current = this.plan;
    if (current?.fromId !== fromId) { throw new Error("Look for the notes again before you bring them."); }
    await this.write(async () => {
      const brought = await createChosenNotes(this.port, current, notes, this.signal);
      if (brought.length === 0) { throw new Error("These notes are already here."); }
      for (const [done, note] of brought.entries()) {
        this.signal.throwIfAborted();
        try {
          await this.port.notes.add(note);
        } catch (error) {
          throw new Error(`${done} of ${brought.length} notes were brought. ${formatError(error)}`, { cause: error });
        }
      }
    });
  }

  /** @returns whether the request was answered with a message of its own; `done` answers the others. */
  private async answer(message: Request): Promise<boolean> {
    switch (message.type) {
      case "file.read":
        this.send({ type: "file.content", requestId: message.requestId, path: message.path, content: await this.readFile(message.path) });
        return true;
      case "note.add": {
        if (message.body.trim() === "") { throw new Error("The note is empty."); }
        const { quote: _quote, ...anchor } = await this.anchorAt(message);
        await this.write(async () => { await this.port.notes.add({ anchor: { kind: "code", ...anchor }, body: message.body, ...(this.port.author && { author: this.port.author }) }); });
        return false;
      }
      case "note.edit": {
        if (message.body.trim() === "") { throw new Error("The note is empty. Delete it instead."); }
        const expected = this.shownBody(message.noteId);
        await this.write(() => this.port.notes.edit(message.noteId, message.body, expected));
        return false;
      }
      case "note.delete": {
        const expected = this.shownBody(message.noteId);
        await this.write(() => this.port.notes.remove(message.noteId, expected));
        return false;
      }
      case "citation.copy":
        await this.anchorAt(message);
        await this.port.copyText(createLineCitation(this.port.source.citeKey, message.path, message.lines).pandoc);
        return false;
      case "commit.copy":
        if (!this.port.source.commit) { throw new Error("This source has no commit."); }
        await this.port.copyText(this.port.source.commit);
        return false;
      case "snapshot.fetch": {
        const failure = await this.port.fetchSnapshot(this.signal);
        if (failure) { throw new Error(describeSourceError(failure.code, failure.error)); }
        this.ready = undefined;
        const listing = await this.sendSource();
        if (listing.status === "failed") { throw new Error(describeSourceError(listing.code, listing.error)); }
        return false;
      }
      case "update.check": {
        const result = await this.port.checkForUpdate();
        if (result.status === "failed") { throw new Error(describeSourceError(result.code, result.error)); }
        this.send({ type: "update.result", requestId: message.requestId, changed: result.changed, commit: result.commit, ...(result.tag && { tag: result.tag }) });
        return true;
      }
      case "bring.plan": await this.runPlan(message); return true;
      case "bring.apply": await this.applyPlan(message); return false;
    }
  }

  private async act(message: Exclude<ViewerToHost, Request>): Promise<void> {
    switch (message.type) {
      case "ready": await this.sendSource(); return;
      case "version.open": if (this.port.source.otherVersions.some(({ id }) => id === message.id)) { await this.port.openVersion(message.id); } return;
      case "link.open": await this.port.openLink(message.url); return;
    }
  }

  async handle(raw: unknown): Promise<void> {
    const message = parseViewerMessage(raw);
    if (!message || this.signal.aborted) { return; }
    const request = "requestId" in message ? message : undefined;
    try {
      if (!request) { await this.act(message as Exclude<ViewerToHost, Request>); return; }
      if (!(await this.answer(request))) { this.send({ type: "done", requestId: request.requestId }); }
    } catch (error) {
      if (this.signal.aborted) { return; }
      if (request) { this.send({ type: "failed", requestId: request.requestId, error: formatError(error) }); } else { this.port.report(message.type, error); }
    }
  }

  async showFile(path: string): Promise<void> {
    this.start = path;
    if (!this.signal.aborted) { await this.sendSource(); }
  }

  dispose(): void { this.ending.abort(new Error("The viewer was closed.")); }
}

export function createViewerController({ port, post, startPath }: ViewerControllerOptions): ViewerController {
  return new ViewerSession(port, post, startPath);
}
