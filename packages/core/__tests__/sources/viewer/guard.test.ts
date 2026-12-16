import { parseViewerMessage } from "../../../src/sources";
import { VIEWER_LIMITS } from "../../../src/sources/viewer/guard";

const lines = { start: 1, end: 2 };
const VALID = [
  { type: "ready" }, { type: "file.read", requestId: "1", path: "src/a b.ts" }, { type: "note.add", requestId: "1", path: "a.ts", lines, body: "x" },
  { type: "note.edit", requestId: "1", noteId: "n", body: "x" }, { type: "note.delete", requestId: "1", noteId: "n" }, { type: "citation.copy", requestId: "1", path: "a.ts", lines },
  { type: "commit.copy", requestId: "1" }, { type: "snapshot.fetch", requestId: "1" }, { type: "update.check", requestId: "1" }, { type: "version.open", id: "v" },
  { type: "link.open", url: "https://example.org/a" }, { type: "bring.plan", requestId: "1", fromId: "v" },
  { type: "bring.apply", requestId: "1", fromId: "v", notes: [{ noteId: "n", to: { path: "a.ts", lines } }] },
];

it("accepts every message of the page, and none with a field more or less", () => {
  for (const message of VALID) {
    expect(parseViewerMessage(message)).toEqual(message);
    expect(parseViewerMessage({ ...message, extra: 1 })).toBeUndefined();
    for (const key of Object.keys(message)) {
      const { [key]: _gone, ...rest } = message as Record<string, unknown>;
      expect(parseViewerMessage(rest)).toBeUndefined();
    }
  }
});

it("refuses a path that could leave the source", () => {
  for (const path of ["../a", "a/../../b", "/etc/passwd", "C:/x", "a\\b", "a//b", "", "a\u0000b", "\ud800", "x".repeat(VIEWER_LIMITS.path + 1), 4]) {
    expect(parseViewerMessage({ type: "file.read", requestId: "1", path })).toBeUndefined();
    expect(parseViewerMessage({ type: "bring.apply", requestId: "1", fromId: "v", notes: [{ noteId: "n", to: { path, lines } }] })).toBeUndefined();
  }
});

it("refuses lines that are no range", () => {
  for (const range of [{ start: 0, end: 1 }, { start: 3, end: 2 }, { start: 1.5, end: 2 }, { start: 1, end: Infinity }, { start: "1", end: 2 }, { start: 1, end: 2, x: 1 }, null]) {
    expect(parseViewerMessage({ type: "citation.copy", requestId: "1", path: "a", lines: range })).toBeUndefined();
  }
});

it("refuses links that are not web pages", () => {
  for (const url of ["file:///etc/passwd", "command:workbench.action.quit", "javascript:alert(1)", "mailto:a@b.c", "vscode://x/y", "a.org", `https://a.org/${"x".repeat(VIEWER_LIMITS.url)}`]) {
    expect(parseViewerMessage({ type: "link.open", url })).toBeUndefined();
  }
});

it("refuses unknown types, texts that are too long and a note brought twice in one request", () => {
  const entry = { noteId: "n", to: { path: "a", lines } };
  for (const raw of [
    null, "ready", [], { type: "toString" }, { type: "__proto__" }, { type: "commit.copy", requestId: " " }, { type: "commit.copy", requestId: "x".repeat(VIEWER_LIMITS.id + 1) },
    { type: "note.edit", requestId: "1", noteId: "n", body: "x".repeat(VIEWER_LIMITS.body + 1) }, { type: "bring.apply", requestId: "1", fromId: "v", notes: [entry, entry] },
    { type: "bring.apply", requestId: "1", fromId: "v", notes: [] },
  ]) { expect(parseViewerMessage(raw)).toBeUndefined(); }
});
