/** Transcripts, talks and books: the copy, the detected tool and model, and the details the user states. */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { addBook, addTalk, addTranscript } from "../../../src/sources/node/index";
import { detectTranscriptOrigin } from "../../../src/sources/node/transcripts";
import { makeSourcesHarness, type SourcesHarness } from "./sourcesHarness";

let h: SourcesHarness;
beforeEach(async () => { h = await makeSourcesHarness(); });
afterEach(() => fs.rm(h.root, { recursive: true, force: true }));

const lines = (...entries: unknown[]): string => `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;

describe("detectTranscriptOrigin", () => {
  it("reads Claude Code logs, past its synthetic messages and broken lines", () => {
    const log = `{broken\n${lines(
      { type: "user", sessionId: "s", message: { role: "user", content: "hi" } },
      { type: "assistant", sessionId: "s", message: { role: "assistant", model: "<synthetic>" } },
      { type: "assistant", sessionId: "s", message: { role: "assistant", model: "claude-opus-4-1" } },
    )}`;
    expect(detectTranscriptOrigin(log)).toEqual({ tool: "Claude Code", model: "claude-opus-4-1" });
  });

  it("reads Codex logs", () => {
    expect(detectTranscriptOrigin(lines({ type: "session_meta", payload: { id: "x" } }, { type: "turn_context", payload: { model: "gpt-5-codex" } }))).toEqual({ tool: "Codex", model: "gpt-5-codex" });
  });

  it("says nothing about other text", () => {
    expect(detectTranscriptOrigin(lines({ role: "user", model: "some-model" }))).toEqual({});
  });
});

describe("addTranscript", () => {
  it("copies the file under a name the library gives no meaning", async () => {
    const text = "{\"terms\": []}";
    const record = await h.add(addTranscript(h.env, { file: await h.write("glossary.json", text) }));

    expect((await fs.readdir(record.path)).sort()).toEqual(["bib.bib", "metadata.yaml", "notes.qmd", "transcript.json"]);
    expect(await h.readMeta(record)).toMatchObject({ kind: "transcript", title: "glossary", source: "glossary.json", sourceIdentity: { sha256: createHash("sha256").update(text).digest("hex") } });
  });

  it("reports the same content as a duplicate, whatever the file is called", async () => {
    const record = await h.add(addTranscript(h.env, { file: await h.write("one.md", "Hello") }));
    expect(await addTranscript(h.env, { file: await h.write("two.md", "Hello") })).toEqual({ status: "duplicate", existingId: record.id });
  });

  it("refuses other file types", async () => {
    expect(await addTranscript(h.env, { file: await h.write("a.exe", "x") })).toMatchObject({ status: "failed", code: "invalid" });
  });
});

describe("addTalk and addBook", () => {
  it("adds a talk, and refuses an address that is not a link", async () => {
    const record = await h.add(addTalk(h.env, { title: "On Proofs", url: "https://video.test/1", authors: ["Ada Byron"], year: 2020, durationSeconds: 90, description: "Mine" }));
    expect(await h.readMeta(record)).toMatchObject({ kind: "talk", authors: ["Ada Byron"], description: "Mine", descriptionBy: "user", sourceIdentity: { url: "https://video.test/1", durationSeconds: 90 } });
    expect(await addTalk(h.env, { title: "Bad", url: "javascript:alert(1)" })).toMatchObject({ status: "failed", code: "invalid" });
  });

  it("adds a book without and with its PDF", async () => {
    const plain = await h.add(addBook(h.env, { title: "Elements", authors: ["Euclid"], year: 1908 }));
    expect(await h.readMeta(plain)).toMatchObject({ kind: "book", title: "Elements" });

    const pdf = await h.write("book.pdf", "%PDF-1.7\n");
    const record = await h.add(addBook(h.env, { pdf, year: 2002 }));
    expect(record).toMatchObject({ kind: "book", hasPdf: true, title: "A Title Found in the File", authors: ["Ada Byron"], year: 2002 });
    expect(await fs.readFile(path.join(record.path, "paper.pdf"), "utf8")).toBe("%PDF-1.7\n");
    expect(await addBook(h.env, { pdf })).toEqual({ status: "duplicate", existingId: record.id });
    expect(await addBook(h.env, { pdf: await h.write("no.pdf", "text") })).toMatchObject({ status: "failed", code: "invalid" });
  });
});
