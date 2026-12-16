/** The viewer's controller over files in memory and a real notes store: every message, every way a note can be found, and what it must never write. */
import { PaperNotesStore, addItem, formatAnchor, newItemId, parseItemFile, serializeItemFile } from "../../../src/qmd";
import {
  createTextAnchor, createViewerController, createViewerNoteWrites, type BringCandidate, type HostToViewer, type ViewerHostPort, type ViewerItemPort, type ViewerSource,
} from "../../../src/sources";

type Files = Record<string, string>;
const COMMIT = { new: "b".repeat(40), old: "a".repeat(40) };
const LOOSE = "Free text\r\n\r\n::: {#n-01ARZ3NDEKTSV4RRFFQ69G5FAV .labshelf-item anchor=\"p1 point 0.5 0.5\" custom='x'}\r\nOn a page\r\n:::\r\n";

const source = (id: "new" | "old"): ViewerSource => ({
  id, kind: "repo", title: id, citeKey: "key2026", commit: COMMIT[id], otherVersions: id === "new" ? [{ id: "old", commit: COMMIT.old }] : [], updatable: true,
});

async function noteText(files: Files, path: string, start: number, end = start, body = `on ${path}`): Promise<{ id: string; text: (file: string) => string }> {
  const { quote: _quote, ...ref } = (await createTextAnchor(files[path]!, path, { start, end }))!;
  const id = newItemId();
  return { id, text: (file) => serializeItemFile(addItem(parseItemFile(file), { id, anchor: { kind: "code", ...ref }, body, author: "Ana", created: "2026-01-01T00:00:00.000Z" })) };
}

function setup(files: Files, oldFiles: Files = {}, startNotes: { new?: string; old?: string } = {}, overrides: Partial<ViewerHostPort> = {}) {
  const stored = new Map(Object.entries(startNotes) as [string, string][]);
  const writes: string[] = [];
  const store = new PaperNotesStore({ read: async (id) => stored.get(id) ?? null, write: async (id, text) => { writes.push(id); stored.set(id, text); } });
  const item = (id: "new" | "old", has: Files): ViewerItemPort => ({
    source: source(id),
    listFiles: jest.fn(async () => ({ status: "ready" as const, files: Object.entries(has).map(([path, text]) => ({ path, bytes: text.length })), truncated: false })),
    readFile: jest.fn(async (path) => (path in has ? { status: "text" as const, text: has[path]! } : { status: "missing" as const })),
    hashFiles: jest.fn(async (paths) => new Map(paths.map((path) => [path, has[path]!]))),
    readNotes: () => store.read(id),
  });
  const old = item("old", oldFiles);
  const port: ViewerHostPort = {
    ...item("new", files), notes: createViewerNoteWrites(store, "new"), author: "Luca", otherVersion: async () => old,
    checkForUpdate: async () => ({ status: "checked", commit: "c", changed: true, tag: "v2" }), fetchSnapshot: async () => undefined,
    copyText: jest.fn(async () => undefined), openLink: jest.fn(async () => undefined), openVersion: jest.fn(async () => undefined), report: jest.fn(), ...overrides,
  };
  const posted: HostToViewer[] = [];
  const controller = createViewerController({ port, post: (message) => { posted.push(message); } });
  const ask = async (message: Record<string, unknown>): Promise<HostToViewer> => {
    const requestId = `r${posted.length}`;
    await controller.handle({ requestId, ...message });
    return posted.find((reply) => "requestId" in reply && reply.requestId === requestId)!;
  };
  const notes = () => posted.flatMap((message) => (message.type === "notes" ? [message.notes] : [])).at(-1)!;
  return { port, old, store, stored, writes, posted, controller, ask, notes };
}

const FILES: Files = { "README.md": "# Title\n\ntext\n", "src/a.ts": "const one = 1;\nconst two = 2;\n" };
const at = (path: string, start: number, end = start) => ({ path, lines: { start, end } });

describe("files and actions", () => {
  it("answers ready with the files, the README first, and the notes", async () => {
    const { controller, posted } = setup(FILES);
    await controller.handle({ type: "ready" });
    expect(posted.map(({ type }) => type)).toEqual(["source", "notes"]);
    expect(posted[0]).toMatchObject({ startPath: "README.md", truncated: false, files: [{ path: "README.md" }, { path: "src/a.ts" }] });
  });

  it("reads a listed file only, and gives no answer to a path that leaves the source", async () => {
    const { ask, port, controller, posted } = setup(FILES);
    expect(await ask({ type: "file.read", path: "src/a.ts" })).toMatchObject({ type: "file.content", content: { status: "text", text: FILES["src/a.ts"] } });
    expect(await ask({ type: "file.read", path: ".git/config" })).toMatchObject({ content: { status: "missing" } });
    expect(port.readFile).toHaveBeenCalledTimes(1);
    const before = posted.length;
    await controller.handle({ type: "file.read", requestId: "x", path: "../secret" });
    expect(posted).toHaveLength(before);
  });

  it("says why the files are not there, and shows them after a fetch", async () => {
    const listFiles = jest.fn<ReturnType<ViewerItemPort["listFiles"]>, []>()
      .mockResolvedValueOnce({ status: "failed", code: "origin-unreachable", error: "offline" })
      .mockResolvedValue({ status: "ready", files: [{ path: "README.md", bytes: 1 }], truncated: false });
    const { controller, ask, posted } = setup(FILES, {}, {}, { listFiles });
    await controller.handle({ type: "ready" });
    expect(posted[0]).toMatchObject({ unavailable: { code: "origin-unreachable" }, files: [] });
    expect(await ask({ type: "snapshot.fetch" })).toMatchObject({ type: "done" });
    expect(posted.filter(({ type }) => type === "source")[1]).not.toHaveProperty("unavailable");
  });

  it("copies the citation and the commit, checks for an update, opens versions and links", async () => {
    const { ask, port, controller } = setup(FILES);
    await ask({ type: "citation.copy", ...at("src/a.ts", 1, 2) });
    expect(port.copyText).toHaveBeenLastCalledWith("[@key2026, {src/a.ts, lines 1-2}]");
    expect(await ask({ type: "citation.copy", ...at("src/a.ts", 9) })).toMatchObject({ type: "failed" });
    await ask({ type: "commit.copy" });
    expect(port.copyText).toHaveBeenLastCalledWith(COMMIT.new);
    expect(await ask({ type: "update.check" })).toMatchObject({ type: "update.result", changed: true, commit: "c", tag: "v2" });
    await controller.handle({ type: "version.open", id: "stranger" });
    await controller.handle({ type: "version.open", id: "old" });
    expect(port.openVersion).toHaveBeenCalledTimes(1);
    await controller.handle({ type: "link.open", url: "https://example.org/" });
    expect(port.openLink).toHaveBeenCalledWith("https://example.org/");
  });

  it("reports a failed action that no request waits for", async () => {
    const { controller, port } = setup(FILES, {}, {}, { openLink: async () => { throw new Error("no"); } });
    await controller.handle({ type: "link.open", url: "https://example.org/" });
    expect(port.report).toHaveBeenCalledWith("link.open", expect.any(Error));
  });
});

describe("notes", () => {
  it("adds, edits and deletes a note on lines and leaves every other byte of the file", async () => {
    const { controller, ask, stored, notes } = setup(FILES, {}, { new: LOOSE });
    await controller.handle({ type: "ready" });
    expect(notes()).toEqual([]);
    expect(await ask({ type: "note.add", ...at("src/a.ts", 2), body: "Second" })).toMatchObject({ type: "done" });
    expect(stored.get("new")!.startsWith(LOOSE)).toBe(true);
    expect(notes()).toMatchObject([{ ...at("src/a.ts", 2), body: "Second", author: "Luca", attached: true }]);
    const noteId = notes()[0]!.id;
    expect(await ask({ type: "note.edit", noteId, body: "Changed\nhere" })).toMatchObject({ type: "done" });
    expect(stored.get("new")!.startsWith(LOOSE)).toBe(true);
    expect(notes()[0]).toMatchObject({ id: noteId, body: expect.stringMatching(/^Changed\r\nhere$/) });
    await ask({ type: "note.delete", noteId });
    expect(stored.get("new")).toBe(LOOSE);
  });

  it("writes nothing for empty lines, an empty note or a note that is not on lines", async () => {
    const { controller, ask, writes } = setup(FILES, {}, { new: LOOSE });
    await controller.handle({ type: "ready" });
    for (const message of [
      { type: "note.add", ...at("README.md", 2), body: "x" }, { type: "note.add", ...at("README.md", 1), body: " " }, { type: "note.add", ...at("none.md", 1), body: "x" },
      { type: "note.edit", noteId: "n-01ARZ3NDEKTSV4RRFFQ69G5FAV", body: "x" }, { type: "note.edit", noteId: "loose-0", body: "x" }, { type: "note.delete", noteId: "n-01ARZ3NDEKTSV4RRFFQ69G5FAV" },
    ]) { expect(await ask(message)).toMatchObject({ type: "failed" }); }
    expect(writes).toEqual([]);
  });

  it("keeps a body written elsewhere since the page was shown the note", async () => {
    const note = await noteText(FILES, "src/a.ts", 1);
    const { controller, ask, store, stored, notes } = setup(FILES, {}, { new: note.text("") });
    await controller.handle({ type: "ready" });
    await store.editItem("new", note.id, "From another editor");
    expect(await ask({ type: "note.edit", noteId: note.id, body: "Mine" })).toMatchObject({ type: "failed" });
    expect(stored.get("new")).toContain("From another editor");
    expect(notes()[0]!.body).toBe("From another editor");
    expect(await ask({ type: "note.edit", noteId: note.id, body: "Mine" })).toMatchObject({ type: "done" });
  });

  it("keeps two notes added at once", async () => {
    const { ask, controller, notes } = setup(FILES);
    await Promise.all(["one", "two"].map((body) => controller.handle({ type: "note.add", requestId: body, ...at("src/a.ts", 1), body })));
    await ask({ type: "commit.copy" });
    expect(notes().map(({ body }) => body).sort()).toEqual(["one", "two"]);
  });

  it("marks a note whose text is not the pinned one", async () => {
    const note = await noteText({ "src/a.ts": "other text\n" }, "src/a.ts", 1);
    const { controller, notes } = setup(FILES, {}, { new: note.text("") });
    await controller.handle({ type: "ready" });
    expect(notes()).toMatchObject([{ id: note.id, attached: false }]);
  });
});

describe("a notes.qmd the page did not write", () => {
  const ITEM = "n-01ARZ3NDEKTSV4RRFFQ69G5FAV";
  const opener = (anchor: string, id = ITEM) => `::: {#${id} .labshelf-item anchor="${anchor}"}\n`;
  const CODE = "code src/a.ts#L1-L1 000000000000";

  it.each([
    ["empty", ""], ["blank", "\n\r\n  \n"], ["an item left open", `${opener("p1 point 0.5 0.5")}no end`], ["fences only", ":::\n::: {\n:::::\n"],
    ["a broken attribute list", `::: {#x .labshelf-item anchor="\nbody\n:::\n`], ["a broken code anchor", `${opener("code src/a.ts#L9-L1 zz")}body\n:::\n`],
    ["an anchor out of the source", `${opener("code ../../secret#L1-L1 000000000000")}body\n:::\n`], ["NUL and BOM", "\uFEFF\u0000\u0000::: {"],
    ["two items of one id", `${opener("p1 point 0.5 0.5")}a\n:::\n\n${opener("p1 point 0.5 0.5")}b\n:::\n`],
  ])("shows no note of one that is %s, and a new note leaves its text as it was", async (_name, text) => {
    const { controller, ask, stored, notes, port } = setup(FILES, {}, { new: text });
    await controller.handle({ type: "ready" });
    expect(notes()).toEqual([]);
    expect(port.report).not.toHaveBeenCalled();
    expect(await ask({ type: "note.add", ...at("src/a.ts", 1), body: "New" })).toMatchObject({ type: "done" });
    expect(stored.get("new")!.startsWith(text)).toBe(true);
    expect(notes()).toMatchObject([{ body: "New", attached: true }]);
  });

  it("changes nothing when the file was replaced, emptied or broken after it was shown", async () => {
    const note = await noteText(FILES, "src/a.ts", 1);
    for (const text of ["", "only text\n", note.text("").replace("on src/a.ts", "rewritten"), note.text("").replace(/:::\s*$/, "")]) {
      const { controller, ask, stored, writes, notes } = setup(FILES, {}, { new: note.text("") });
      await controller.handle({ type: "ready" });
      expect(notes()).toHaveLength(1);
      stored.set("new", text);
      for (const message of [{ type: "note.edit", noteId: note.id, body: "Mine" }, { type: "note.delete", noteId: note.id }]) {
        // The page is shown the new text after the first refusal, so the second request must be made on the old view again.
        stored.set("new", note.text(""));
        await controller.refreshNotes();
        stored.set("new", text);
        expect(await ask(message)).toMatchObject({ type: "failed" });
        expect(stored.get("new")).toBe(text);
      }
      expect(writes).toEqual([]);
    }
  });

  it("keeps a text added on disk around the note that is edited", async () => {
    const note = await noteText(FILES, "src/a.ts", 1);
    const { controller, ask, stored } = setup(FILES, {}, { new: note.text("") });
    await controller.handle({ type: "ready" });
    stored.set("new", `Added above\n\n${note.text("")}\nAdded below\n`);
    expect(await ask({ type: "note.edit", noteId: note.id, body: "Mine" })).toMatchObject({ type: "done" });
    expect(stored.get("new")).toMatch(/^Added above\n\n[\s\S]*Mine[\s\S]*\nAdded below\n$/);
  });

  it.each([
    ["one note of 1 MB", () => `${opener(CODE)}${"word ".repeat(210_000)}\n:::\n`, 1],
    ["8000 notes", () => Array.from({ length: 8000 }, (_, i) => `${opener(CODE, `n-${i}`)}note number ${i} with some text to fill its line\n:::\n`).join("\n"), 8000],
    ["1 MB of openers", () => "::: {.labshelf-item\n".repeat(50_000), 0],
    ["1 MB of colons", () => ":".repeat(1_000_000), 0],
    ["1 MB of blank lines", () => "\n".repeat(1_000_000), 0],
  ])("opens and changes a file with %s in little time", async (_name, build, count) => {
    const text = build();
    const { controller, ask, notes, stored } = setup(FILES, {}, { new: text });
    const start = performance.now();
    await controller.handle({ type: "ready" });
    expect(notes()).toHaveLength(count);
    expect(await ask({ type: "note.add", ...at("src/a.ts", 1), body: "New" })).toMatchObject({ type: "done" });
    const added = notes().at(-1)!;
    expect(await ask({ type: "note.edit", noteId: added.id, body: "Edited" })).toMatchObject({ type: "done" });
    expect(performance.now() - start).toBeLessThan(4000);
    expect(stored.get("new")!.startsWith(text)).toBe(true);
  });
});

describe("bringing notes", () => {
  const line = (n: number): string => `the quick statement number ${n} compares several values`;
  const OLD: Files = {
    "same.txt": `${line(1)}\n`, "down.txt": `${line(2)}\n`, "edit.txt": `head\n${line(3)} alpha beta\ntail\n`, "gone.txt": `${line(4)} zebra quartz\n`, "split.txt": `${line(5)} unique pair\n`, "bad.txt": "now this\n",
    "before.txt": "x1\nrenamed content stays as it was written\n",
  };
  const NEW: Files = {
    "same.txt": OLD["same.txt"]!, "down.txt": `first\n${OLD["down.txt"]!}`, "edit.txt": `head\n${line(3)} alpha gamma\ntail\n`,
    "one.txt": OLD["split.txt"]!, "two.txt": OLD["split.txt"]!, "after.txt": OLD["before.txt"]!,
  };

  async function bringSetup(newNotes = LOOSE) {
    const made = {
      exact: await noteText(OLD, "same.txt", 1), moved: await noteText(OLD, "down.txt", 1), changed: await noteText(OLD, "edit.txt", 2), lost: await noteText(OLD, "gone.txt", 1),
      ambiguous: await noteText(OLD, "split.txt", 1), unverified: await noteText({ "bad.txt": "then that\n" }, "bad.txt", 1), renamed: await noteText(OLD, "before.txt", 2),
    };
    const oldNotes = Object.values(made).reduce((file, note) => note.text(file), LOOSE);
    const s = setup(NEW, OLD, { new: newNotes, old: oldNotes });
    const plan = async (): Promise<Record<keyof typeof made, BringCandidate>> => {
      const reply = await s.ask({ type: "bring.plan", fromId: "old" });
      if (reply.type !== "bring.plan.result") { throw new Error(JSON.stringify(reply)); }
      return Object.fromEntries(Object.entries(made).map(([name, { id }]) => [name, reply.candidates.find(({ noteId }) => noteId === id)!])) as Record<keyof typeof made, BringCandidate>;
    };
    return { ...s, made, oldNotes, plan };
  }

  it("puts each note in its group, ticking only the exact one", async () => {
    const { plan } = await bringSetup();
    const found = await plan();
    for (const group of ["exact", "moved", "changed", "lost", "ambiguous", "unverified"] as const) {
      expect(found[group]).toMatchObject({ group, preselected: group === "exact", alreadyBrought: false });
    }
    expect(found.renamed).toMatchObject({ group: "moved", to: at("after.txt", 2) });
    expect(found.ambiguous.candidates.map(({ path }) => path)).toEqual(["one.txt", "two.txt"]);
  });

  it("writes the chosen copies after the notes already there, never to the old version, and once", async () => {
    const { plan, ask, stored, writes, oldNotes, made, store } = await bringSetup();
    const found = await plan();
    const chosen = [{ noteId: made.exact.id, to: found.exact.to! }, { noteId: made.changed.id, to: found.changed.to! }, { noteId: made.ambiguous.id, to: found.ambiguous.candidates[1]! }];
    expect(await ask({ type: "bring.apply", fromId: "old", notes: chosen })).toMatchObject({ type: "done" });
    expect(stored.get("new")!.startsWith(LOOSE)).toBe(true);
    expect(stored.get("old")).toBe(oldNotes);
    expect(new Set(writes)).toEqual(new Set(["new"]));
    const copies = (await store.read("new")).segments.flatMap((segment) => (segment.kind === "item" && segment.anchor.kind === "code" ? [segment] : []));
    expect(copies.map(({ anchor }) => formatAnchor(anchor).split(" ")[1])).toEqual(["same.txt#L1-L1", "edit.txt#L2-L2", "two.txt#L1-L1"]);
    expect(copies[0]).toMatchObject({ author: "Ana", created: "2026-01-01T00:00:00.000Z" });
    expect(copies[0]!.attrs).toContainEqual(["copied-from", `${COMMIT.old} ${made.exact.id}`]);

    const after = stored.get("new");
    expect(await ask({ type: "bring.apply", fromId: "old", notes: chosen })).toMatchObject({ type: "failed" });
    expect(stored.get("new")).toBe(after);
    expect((await plan()).exact).toMatchObject({ alreadyBrought: true, preselected: false });
  });

  it("writes one copy when the same request comes twice at once", async () => {
    const { plan, controller, store, made } = await bringSetup();
    const { exact } = await plan();
    const message = { type: "bring.apply", fromId: "old", notes: [{ noteId: made.exact.id, to: exact.to! }] };
    await Promise.all([controller.handle({ ...message, requestId: "a" }), controller.handle({ ...message, requestId: "b" })]);
    expect((await store.read("new")).segments.filter((segment) => segment.kind === "item" && segment.anchor.kind === "code")).toHaveLength(1);
  });

  it("refuses all of a request with a place not offered, without a plan, or whose text changed since", async () => {
    const { plan, ask, writes, made, port } = await bringSetup();
    const request = (to: unknown) => ask({ type: "bring.apply", fromId: "old", notes: [{ noteId: made.moved.id, to: at("down.txt", 2) }, { noteId: made.exact.id, to }] });
    expect(await request(at("same.txt", 1))).toMatchObject({ type: "failed" });
    await plan();
    expect(await request(at("down.txt", 1))).toMatchObject({ type: "failed" });
    (port.readFile as jest.Mock).mockImplementation(async () => ({ status: "text", text: "first\nsomething else\n" }));
    expect(await request(at("same.txt", 1))).toMatchObject({ type: "failed" });
    expect(writes).toEqual([]);
  });

  it("fails for an item that is not another version, and when a file cannot be read", async () => {
    const { ask, port } = await bringSetup();
    expect(await ask({ type: "bring.plan", fromId: "stranger" })).toMatchObject({ type: "failed" });
    (port.readFile as jest.Mock).mockResolvedValue({ status: "failed", code: "failed", error: "disk" });
    expect(await ask({ type: "bring.plan", fromId: "old" })).toMatchObject({ type: "failed", error: "disk." });
  });

  it("lets a newer search replace the running one", async () => {
    const { controller, posted } = await bringSetup();
    await Promise.all(["a", "b"].map((requestId) => controller.handle({ type: "bring.plan", requestId, fromId: "old" })));
    expect(posted.map((message) => ("requestId" in message ? `${message.requestId} ${message.type}` : "")).sort()).toEqual(["a failed", "b bring.plan.result"]);
  });
});

it("neither posts nor writes after dispose", async () => {
  const { controller, posted, writes } = setup(FILES);
  const running = controller.handle({ type: "note.add", requestId: "1", ...at("src/a.ts", 1), body: "x" });
  controller.dispose();
  await running;
  await controller.handle({ type: "ready" });
  await controller.refreshNotes();
  expect(posted).toEqual([]);
  expect(writes).toEqual([]);
});
