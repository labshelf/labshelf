/** The source viewer tabs: one per item, the page's messages answered from the item's files and notes, and what stops when a tab closes. */
import * as vscode from "vscode";
import { PaperNotesStore, type HostToViewer, type PaperRecord } from "@labshelf/core";
import { SourceViewers, type SourceViewerDeps } from "../../src/sourceViewer";
import type { SourcesPort } from "../../src/libraryUi";

const follow = { changed: undefined as (() => void) | undefined, dispose: jest.fn() };
jest.mock("../../src/reader", () => ({ followPaperNotes: (_dir: string, changed: () => void) => { follow.changed = changed; return { dispose: follow.dispose }; } }));

const repo = (id: string, commit: string): PaperRecord => ({ id, title: id, path: `/lib/papers/${id}`, citeKey: `key-${id}`, status: "unread", kind: "repo", year: 2026, source: { kind: "repo", origin: "https://github.com/o/r", commit: commit.repeat(40) } });
const [NEW, OLD] = [repo("new", "b"), repo("old", "a")];
const WEB: PaperRecord = { id: "web", title: "web", path: "/lib/papers/web", citeKey: "w", status: "unread", kind: "web", source: { kind: "web", url: "https://example.org/p", capturedAt: "2026-01-01T00:00:00.000Z", sha256: "c".repeat(64) } };
const DATA: PaperRecord = { id: "data", title: "data", path: "/lib/papers/data", citeKey: "d", status: "unread", kind: "dataset", source: { kind: "dataset", files: [{ path: "a.csv", bytes: 1, sha256: "c".repeat(64), stored: true }, { path: "b.csv", bytes: 1, sha256: "c".repeat(64), stored: true }, { path: "big.csv", bytes: 9, sha256: "c".repeat(64), stored: false }] } };

interface MockPanel { webview: { postMessage: jest.Mock; html: string; _fireMessage(message: unknown): void }; reveal: jest.Mock; dispose(): void }
const created = vscode.window.createWebviewPanel as jest.Mock;
const panelAt = (index: number): MockPanel => created.mock.results.at(index)!.value as MockPanel;
const flush = async (): Promise<void> => { for (let i = 0; i < 20; i++) { await new Promise((resolve) => setImmediate(resolve)); } };

function setup() {
  const stored = new Map<string, string>();
  const readRepoFile = jest.fn(async (_item: PaperRecord, file: string) => ({ status: "text" as const, text: `${file}\nsecond line of text\n` }));
  const sources = {
    listRepoFiles: jest.fn(async () => ({ status: "ready" as const, files: [{ path: "README.md", bytes: 2 }, { path: "a.ts", bytes: 2 }], truncated: false })), readRepoFile,
    listItemFiles: jest.fn(async (_item: PaperRecord, files: readonly string[]) => files.filter((path) => path === "page.txt").map((path) => ({ path, bytes: 3 }))),
    readItemFile: jest.fn(async (_item: PaperRecord, file: string) => ({ status: "text" as const, text: `${file}\n` })),
    checkForUpdate: jest.fn(async () => ({ status: "checked" as const, commit: "c", changed: false })), fetchSnapshot: jest.fn(async () => undefined), hashRepoFiles: jest.fn(async () => new Map()),
  } as unknown as jest.Mocked<SourcesPort>;
  const deps: SourceViewerDeps = {
    extensionUri: vscode.Uri.file("/ext"), sources, records: async () => [NEW, OLD, WEB, DATA], logger: { log: jest.fn(), error: jest.fn() } as never,
    notes: new PaperNotesStore({ read: async (id) => stored.get(id) ?? null, write: async (id, text) => { stored.set(id, text); } }),
  };
  const viewers = new SourceViewers();
  const posted = (panel: MockPanel): HostToViewer[] => panel.webview.postMessage.mock.calls.map(([message]) => message as HostToViewer);
  const say = async (panel: MockPanel, message: unknown): Promise<HostToViewer[]> => { panel.webview._fireMessage(message); await flush(); return posted(panel); };
  return { sources, deps, viewers, stored, posted, say };
}

beforeEach(() => {
  created.mockClear();
  follow.dispose.mockClear();
  (vscode.workspace.fs.stat as jest.Mock).mockResolvedValue({});
  (vscode.env as unknown as { openExternal: jest.Mock }).openExternal = jest.fn(async () => true);
});

it("opens one tab per item and shows a repo with its versions", async () => {
  const { viewers, deps, say } = setup();
  await Promise.all([viewers.show(deps, NEW), viewers.show(deps, NEW)]);
  expect(created).toHaveBeenCalledTimes(1);
  expect(panelAt(-1).reveal).toHaveBeenCalledTimes(1);
  expect(panelAt(-1).webview.html).toContain("default-src 'none'");
  const [source, notes] = await say(panelAt(-1), { type: "ready" });
  expect(source).toMatchObject({ type: "source", startPath: "README.md", source: { commit: "b".repeat(40), updatable: true, otherVersions: [{ id: "old", commit: "a".repeat(40), year: "2026" }] } });
  expect(notes).toEqual({ type: "notes", notes: [] });
});

it("writes a note into the item's notes and follows changes made elsewhere", async () => {
  const { viewers, deps, stored, say, posted } = setup();
  await viewers.show(deps, NEW);
  await say(panelAt(-1), { type: "ready" });
  await say(panelAt(-1), { type: "note.add", requestId: "1", path: "a.ts", lines: { start: 2, end: 2 }, body: "Look" });
  expect(stored.get("new")).toContain("anchor=\"code a.ts#L2-L2 ");
  expect(posted(panelAt(-1)).at(-1)).toEqual({ type: "done", requestId: "1" });
  stored.set("new", stored.get("new")!.replace("Look", "Changed"));
  follow.changed!();
  await flush();
  expect(posted(panelAt(-1)).at(-1)).toMatchObject({ type: "notes", notes: [{ body: "Changed", attached: true }] });
});

it("copies, opens links and opens another version in its own tab", async () => {
  const { viewers, deps, say } = setup();
  await viewers.show(deps, NEW);
  const panel = panelAt(-1);
  await say(panel, { type: "commit.copy", requestId: "1" });
  expect(vscode.env.clipboard.writeText).toHaveBeenCalledWith("b".repeat(40));
  await say(panel, { type: "link.open", url: "command:evil" });
  expect(vscode.env.openExternal).not.toHaveBeenCalled();
  await say(panel, { type: "link.open", url: "https://example.org/" });
  expect(vscode.env.openExternal).toHaveBeenCalledTimes(1);
  await say(panel, { type: "version.open", id: "old" });
  expect(created.mock.calls.map(([, title]) => title)).toEqual(["new", "old"]);
});

it("shows a page's stored text, and of a dataset only its declared, stored files", async () => {
  const { viewers, deps, say, sources } = setup();
  await viewers.show(deps, WEB);
  expect((await say(panelAt(-1), { type: "ready" }))[0]).toMatchObject({ files: [{ path: "page.txt" }], startPath: "page.txt", source: { capturedAt: "2026-01-01T00:00:00.000Z", updatable: false } });
  await viewers.show(deps, DATA, "b.csv");
  expect((await say(panelAt(-1), { type: "ready" }))[0]).toMatchObject({ files: [{ path: "a.csv" }, { path: "b.csv" }, { path: "big.csv" }], startPath: "b.csv" });
  for (const path of ["big.csv", "metadata.yaml"]) {
    expect((await say(panelAt(-1), { type: "file.read", requestId: path, path })).at(-1)).toMatchObject({ content: { status: "missing" } });
  }
  expect(sources.readItemFile).not.toHaveBeenCalled();
  await viewers.show(deps, DATA, "a.csv");
  expect(panelAt(-1).webview.postMessage.mock.calls.map(([m]) => m as HostToViewer).filter(({ type }) => type === "source").at(-1)).toMatchObject({ startPath: "a.csv" });
});

it("stops when the tab closes, and opens a new one afterwards", async () => {
  const { viewers, deps, say } = setup();
  await viewers.show(deps, NEW);
  const closed = panelAt(-1);
  closed.dispose();
  expect(follow.dispose).toHaveBeenCalledTimes(1);
  expect(await say(closed, { type: "ready" })).toEqual([]);
  await viewers.show(deps, NEW);
  expect(created).toHaveBeenCalledTimes(2);
});
