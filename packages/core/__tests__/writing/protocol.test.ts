// Pins the source editor's webview protocol (D6): every message kind parses back as sent; an invalid message is rejected whole.
import {
  parseSourceEditorInbound,
  parseSourceEditorOutbound,
  type SourceEditorInbound,
  type SourceEditorOutbound,
} from "../../src/writing/protocol";
import { TYPING_HELPER_IDS } from "../../src/writing/typing/helpers";

const updates = [
  { clientID: "c1", changes: [{ from: 0, to: 0, insert: "x" }] },
  { clientID: "host", changes: [{ from: 2, to: 5, insert: "" }, { from: 7, to: 7, insert: "a\nb" }] },
];

const init = {
  type: "init" as const, path: "main.tex", projectId: "p1", language: "latex" as const, text: "a\r\nb", lineBreak: "\r\n" as const,
  version: 3, readOnly: false, dirty: true,
};

const inbound: SourceEditorInbound[] = [
  init,
  { ...init, spelling: false },
  { ...init, spelling: true },
  { ...init, language: "typst", path: "notes.typ", lineBreak: "\n", readOnly: true, dirty: false, text: "" },
  { type: "updates", version: 4, updates },
  { type: "updates", version: 4, updates: [] },
  { type: "resync", text: "fresh", version: 9 },
  { type: "dirty", dirty: true },
  { type: "dirty", dirty: false },
  { type: "reveal", line: 12 },
  { type: "problems", problems: [] },
  { type: "problems", problems: [{ line: 3, severity: "error", message: "Undefined control sequence" }, { line: 4, severity: "warning", message: "w" }, { line: 5, severity: "info", message: "i" }] },
  { type: "command", command: { kind: "insertText", text: "x" } },
  { type: "command", command: { kind: "insertSnippet", snippet: "\\frac{${1}}{${2}}" } },
  { type: "command", command: { kind: "insertBlock", block: "\\begin{lstlisting}\ny\n\\end{lstlisting}" } },
  { type: "command", command: { kind: "wrap", style: "bold" } },
  { type: "command", command: { kind: "wrap", style: "italic" } },
  { type: "response", id: 1, ok: true, value: { papers: [1, 2] } },
  { type: "response", id: 2, ok: true, value: null },
  { type: "response", id: 3, ok: false, error: "outside the project" },
  { type: "comments", ranges: [] },
  { type: "comments", ranges: [{ id: "t1", from: 4, to: 12, comments: [{ author: "Ada", body: "Cite the 2008 paper", createdAt: "2026-11-06T10:00:00.000Z" }] }] },
  { type: "peers", peers: [] },
  { type: "peers", peers: [{ name: "Ada", colour: "#ff0000", anchor: 1, head: 4 }] },
];

const outbound: SourceEditorOutbound[] = [
  { type: "ready" },
  { type: "push", version: 3, updates },
  { type: "push", version: 0, updates: [] },
  { type: "save" },
  { type: "selection", anchor: 4, head: 9, line: 2 },
  { type: "focus", focused: true },
  { type: "focus", focused: false },
  { type: "consultWindows", open: true },
  { type: "request", id: 1, method: "dictionaryList", params: {} },
  { type: "request", id: 2, method: "dictionaryRead", params: { tag: "pt-BR" } },
  { type: "request", id: 3, method: "dictionaryInstall", params: { tag: "de" } },
  { type: "request", id: 4, method: "userWords", params: {} },
  { type: "request", id: 5, method: "addUserWord", params: { word: "labshelf" } },
  { type: "request", id: 6, method: "disableSpelling", params: {} },
];

describe("source editor protocol: round trip", () => {
  it.each(inbound.map((message, index) => [`${message.type} #${index}`, message] as const))("2.2a parses the inbound %s as sent", (_name, message) => {
    expect(parseSourceEditorInbound(message)).toEqual(message);
  });

  it.each(outbound.map((message, index) => [`${message.type} #${index}`, message] as const))("2.2a parses the outbound %s as sent", (_name, message) => {
    expect(parseSourceEditorOutbound(message)).toEqual(message);
  });

  it("2.2a parses a message that went through JSON, as one that crossed postMessage does", () => {
    for (const message of inbound) expect(parseSourceEditorInbound(JSON.parse(JSON.stringify(message)))).toEqual(message);
    for (const message of outbound) expect(parseSourceEditorOutbound(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });
});

const insert = { id: "s1", kind: "insert" as const, start: 3, end: 8, author: "Ada", created: "2026-01-01T00:00:00.000Z" };
const del = { id: "s2", kind: "delete" as const, start: 5, end: 5, text: "gone", group: "g1", author: "Bo", created: "2026-01-02T00:00:00.000Z" };

describe("source editor protocol: review messages", () => {
  const messages = [
    ["init with review", { ...init, review: { mode: "reviewing", author: "Ada" } }],
    ["init with review editing", { ...init, review: { mode: "editing", author: "" } }],
    ["suggestions", { type: "suggestions", suggestions: [insert, del] }],
    ["empty suggestions", { type: "suggestions", suggestions: [] }],
  ] as const;
  const sent = [
    ["addSuggestions", { type: "addSuggestions", suggestions: [insert, del] }],
    ["empty addSuggestions", { type: "addSuggestions", suggestions: [] }],
    ["removeSuggestions", { type: "removeSuggestions", ids: ["s1", "s2"] }],
    ["empty removeSuggestions", { type: "removeSuggestions", ids: [] }],
    ["reviewMode editing", { type: "reviewMode", mode: "editing" }],
    ["reviewMode reviewing", { type: "reviewMode", mode: "reviewing" }],
  ] as const;

  it.each(messages)("4.1a parses the inbound %s as sent, also through JSON", (_name, message) => {
    expect(parseSourceEditorInbound(message)).toEqual(message);
    expect(parseSourceEditorInbound(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });

  it.each(sent)("4.1a parses the outbound %s as sent, also through JSON", (_name, message) => {
    expect(parseSourceEditorOutbound(message)).toEqual(message);
    expect(parseSourceEditorOutbound(JSON.parse(JSON.stringify(message)))).toEqual(message);
  });

  it("4.1a an init without review still parses, with no review key", () => {
    expect(parseSourceEditorInbound(init)).toEqual(init);
    expect(parseSourceEditorInbound(init)).not.toHaveProperty("review");
  });

  it.each([
    ["a mode that is not editing or reviewing", { mode: "suggesting", author: "Ada" }],
    ["no author", { mode: "editing" }],
    ["an author that is a number", { mode: "editing", author: 4 }],
    ["no mode", { author: "Ada" }],
    ["null", null],
    ["a string", "reviewing"],
  ])("4.1a rejects an init whose review is %s", (_name, review) => {
    expect(parseSourceEditorInbound({ ...init, review })).toBeUndefined();
  });

  it.each(["suggestions", "addSuggestions"] as const)("4.1a rejects %s whose list is missing or not an array", (type) => {
    const parse = type === "suggestions" ? parseSourceEditorInbound : parseSourceEditorOutbound;
    expect(parse({ type })).toBeUndefined();
    expect(parse({ type, suggestions: insert })).toBeUndefined();
    expect(parse({ type, suggestions: "none" })).toBeUndefined();
    expect(parse({ type, suggestions: null })).toBeUndefined();
  });

  it.each(["suggestions", "addSuggestions"] as const)("4.1a drops the malformed suggestions of %s and keeps the rest", (type) => {
    const parse = type === "suggestions" ? parseSourceEditorInbound : parseSourceEditorOutbound;
    const bad = [
      null, 5, "s", { ...insert, id: 1 }, { ...insert, kind: "replace" }, { ...insert, start: "3" }, { ...insert, end: undefined },
      { ...insert, author: null }, { ...insert, created: 7 }, { ...insert, text: 3 }, { ...insert, group: 3 }, { id: "s9" },
    ];
    expect(parse({ type, suggestions: [insert, ...bad, del] })).toEqual({ type, suggestions: [insert, del] });
  });

  it("4.1a rebuilds a suggestion from its fields so unknown keys never pass through", () => {
    expect(parseSourceEditorInbound({ type: "suggestions", suggestions: [{ ...insert, extra: "x" }] })).toEqual({ type: "suggestions", suggestions: [insert] });
  });

  it("4.1a rejects removeSuggestions whose ids are missing, not an array or hold a non-string", () => {
    expect(parseSourceEditorOutbound({ type: "removeSuggestions" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "removeSuggestions", ids: "s1" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "removeSuggestions", ids: ["s1", 2] })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "removeSuggestions", ids: ["s1", null] })).toBeUndefined();
  });

  it("4.1a rejects reviewMode with a missing or wrong mode", () => {
    expect(parseSourceEditorOutbound({ type: "reviewMode" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "reviewMode", mode: "suggesting" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "reviewMode", mode: 1 })).toBeUndefined();
  });

  it("4.1a rejects each review message in the other direction", () => {
    expect(parseSourceEditorInbound({ type: "addSuggestions", suggestions: [] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "removeSuggestions", ids: [] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "reviewMode", mode: "editing" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "suggestions", suggestions: [] })).toBeUndefined();
  });
});

describe("source editor protocol: rejection", () => {
  it.each([null, undefined, 5, "init", true, [], [init]])("2.2b rejects a value that is not a message object (%p)", (value) => {
    expect(parseSourceEditorInbound(value)).toBeUndefined();
    expect(parseSourceEditorOutbound(value)).toBeUndefined();
  });

  it("2.2b rejects an unknown type and a missing type", () => {
    expect(parseSourceEditorInbound({ type: "explode" })).toBeUndefined();
    expect(parseSourceEditorInbound({ dirty: true })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: 3, dirty: true })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "explode" })).toBeUndefined();
    expect(parseSourceEditorOutbound({})).toBeUndefined();
  });

  it("2.2b rejects a message of the other direction", () => {
    expect(parseSourceEditorInbound({ type: "ready" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "save" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "dirty", dirty: true })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "resync", text: "x", version: 1 })).toBeUndefined();
  });

  it.each(["path", "projectId", "language", "text", "lineBreak", "version", "readOnly", "dirty"])("2.2b rejects an init without %s", (field) => {
    const rest: Record<string, unknown> = { ...init };
    delete rest[field];
    expect(parseSourceEditorInbound(rest)).toBeUndefined();
  });

  it.each([
    ["a language that is not latex or typst", { language: "markdown" }],
    ["a line break that is not LF or CRLF", { lineBreak: "\r" }],
    ["a version that is a string", { version: "3" }],
    ["a text that is a number", { text: 7 }],
    ["a readOnly that is a string", { readOnly: "no" }],
    ["a dirty that is a number", { dirty: 1 }],
    ["a path that is not a string", { path: null }],
  ])("2.2b rejects an init with %s", (_name, patch) => {
    expect(parseSourceEditorInbound({ ...init, ...patch })).toBeUndefined();
  });

  it("2.2b rejects updates with one bad change whole, not just the bad part", () => {
    const bad = { type: "updates", version: 1, updates: [updates[0], { clientID: "c2", changes: [{ from: 0, to: 0, insert: 5 }] }] };
    expect(parseSourceEditorInbound(bad)).toBeUndefined();
    expect(parseSourceEditorOutbound({ ...bad, type: "push" })).toBeUndefined();
  });

  it.each([
    ["a missing clientID", { changes: [{ from: 0, to: 0, insert: "" }] }],
    ["a clientID that is a number", { clientID: 4, changes: [] }],
    ["changes that are not an array", { clientID: "c", changes: { from: 0, to: 0, insert: "" } }],
    ["a change without insert", { clientID: "c", changes: [{ from: 0, to: 0 }] }],
    ["a change with a from that is a string", { clientID: "c", changes: [{ from: "0", to: 0, insert: "" }] }],
    ["a change with a to that is missing", { clientID: "c", changes: [{ from: 0, insert: "" }] }],
    ["an update that is null", null],
  ])("2.2b rejects updates with %s", (_name, update) => {
    expect(parseSourceEditorInbound({ type: "updates", version: 1, updates: [update] })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "push", version: 1, updates: [update] })).toBeUndefined();
  });

  it("2.2b rejects updates and push with a missing or wrong version or updates", () => {
    expect(parseSourceEditorInbound({ type: "updates", updates })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "updates", version: "1", updates })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "updates", version: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "updates", version: 1, updates: "none" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "push", updates })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "push", version: 1 })).toBeUndefined();
  });

  it("2.2b rejects resync, dirty and reveal with a wrong or missing field", () => {
    expect(parseSourceEditorInbound({ type: "resync", text: "x" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "resync", version: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "resync", text: 5, version: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "dirty" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "dirty", dirty: "yes" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "reveal" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "reveal", line: "3" })).toBeUndefined();
  });

  it("2.2b rejects problems with one bad entry whole", () => {
    const good = { line: 1, severity: "error", message: "m" };
    expect(parseSourceEditorInbound({ type: "problems", problems: [good, { ...good, severity: "fatal" }] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "problems", problems: [good, { ...good, line: "1" }] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "problems", problems: [good, { line: 1, severity: "error" }] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "problems", problems: [good, null] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "problems" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "problems", problems: good })).toBeUndefined();
  });

  it("2.2b rejects an unknown or malformed command", () => {
    expect(parseSourceEditorInbound({ type: "command" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "format" } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "insertText" } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "insertText", text: 4 } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "insertSnippet", text: "x" } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "wrap", style: "underline" } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "wrap" } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "command", command: "wrap" })).toBeUndefined();
  });

  it("2.2b rejects a response with a wrong or missing field", () => {
    expect(parseSourceEditorInbound({ type: "response", ok: true, value: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "response", id: "1", ok: true, value: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "response", id: 1, value: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "response", id: 1, ok: "true", value: 1 })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "response", id: 1, ok: false })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "response", id: 1, ok: false, error: 5 })).toBeUndefined();
  });

  it("reads a comments range without comments, as an older host sends it, with none", () => {
    expect(parseSourceEditorInbound({ type: "comments", ranges: [{ id: "t1", from: 4, to: 12 }] }))
      .toEqual({ type: "comments", ranges: [{ id: "t1", from: 4, to: 12, comments: [] }] });
  });

  it("2.2b rejects comments whose ranges are not an array and peers with a bad entry", () => {
    expect(parseSourceEditorInbound({ type: "comments" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "comments", ranges: {} })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "comments", ranges: [{ id: "t1", from: 4, to: 12, comments: [{ author: "Ada", body: 5, createdAt: "x" }] }] })).toBeUndefined();
    const peer = { name: "Ada", colour: "#fff", anchor: 1, head: 2 };
    expect(parseSourceEditorInbound({ type: "peers" })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "peers", peers: [peer, { ...peer, anchor: "1" }] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "peers", peers: [peer, { name: "Bo", colour: "#000", anchor: 1 }] })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "peers", peers: [peer, { ...peer, name: 3 }] })).toBeUndefined();
  });

  it("2.2b rejects selection and focus with a wrong or missing field", () => {
    expect(parseSourceEditorOutbound({ type: "selection", anchor: 1, head: 2 })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "selection", anchor: 1, head: "2", line: 1 })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "selection", anchor: null, head: 2, line: 1 })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "focus" })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "focus", focused: 1 })).toBeUndefined();
  });

  it("2.2b rejects a request with an unknown method", () => {
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: "deleteEverything", params: {} })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: "papers ", params: {} })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: "", params: {} })).toBeUndefined();
  });

  it("2.2b rejects a request with a wrong id or method type", () => {
    expect(parseSourceEditorOutbound({ type: "request", method: "papers", params: {} })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: "1", method: "papers", params: {} })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: 1, params: {} })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: 7, params: {} })).toBeUndefined();
  });

  it("2.2b does not mutate the message it rejects", () => {
    const message = { type: "updates", version: 1, updates: [{ clientID: "c", changes: [{ from: 0, to: 0, insert: 1 }] }] };
    const copy = JSON.parse(JSON.stringify(message));
    expect(parseSourceEditorInbound(message)).toBeUndefined();
    expect(message).toEqual(copy);
  });

  it("3.1a rejects a dictionary or user word request without its tag or word", () => {
    for (const method of ["dictionaryRead", "dictionaryInstall"]) {
      expect(parseSourceEditorOutbound({ type: "request", id: 1, method, params: {} })).toBeUndefined();
      expect(parseSourceEditorOutbound({ type: "request", id: 1, method, params: { tag: 5 } })).toBeUndefined();
    }
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: "addUserWord", params: {} })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: "addUserWord", params: { word: null } })).toBeUndefined();
    expect(parseSourceEditorOutbound({ type: "request", id: 1, method: "dictionaryList", params: null })).toBeUndefined();
  });

  it("3.1a rejects an init whose spelling is not a boolean", () => {
    expect(parseSourceEditorInbound({ ...init, spelling: "yes" })).toBeUndefined();
  });
});

describe("source editor protocol: deck kits requests", () => {
  const request = (method: string, params: unknown): unknown => ({ type: "request", id: 4, method, params });
  const kit = { name: "Lab", style: { tokens: {} } };

  it("4b.3a accepts deckKits and deckPickKitImage and drops unknown params", () => {
    expect(parseSourceEditorOutbound(request("deckKits", { extra: 1 }))).toEqual({ type: "request", id: 4, method: "deckKits", params: {} });
    expect(parseSourceEditorOutbound(request("deckPickKitImage", { extra: 1 }))).toEqual({ type: "request", id: 4, method: "deckPickKitImage", params: {} });
    expect(parseSourceEditorOutbound(request("deckKits", "x"))).toBeUndefined();
  });

  it("4b.3a accepts deckSaveKit with a kit and an optional logo, dropping unknown keys", () => {
    expect(parseSourceEditorOutbound(request("deckSaveKit", { kit, extra: 1 }))).toEqual({ type: "request", id: 4, method: "deckSaveKit", params: { kit } });
    const logo = { name: "logo.png", base64: "AAEC" };
    expect(parseSourceEditorOutbound(request("deckSaveKit", { kit, logo: { ...logo, path: "/etc" } }))).toEqual({ type: "request", id: 4, method: "deckSaveKit", params: { kit, logo } });
  });

  it("4b.3a rejects deckSaveKit without a kit object or with a bad logo", () => {
    expect(parseSourceEditorOutbound(request("deckSaveKit", {}))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("deckSaveKit", { kit: "Lab" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("deckSaveKit", { kit: [] }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("deckSaveKit", { kit, logo: { name: "a.png" } }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("deckSaveKit", { kit, logo: { name: 1, base64: "AA" } }))).toBeUndefined();
  });
});

describe("source editor protocol: included files of a talk (spec 6.3)", () => {
  const request = (method: string, params: unknown): unknown => ({ type: "request", id: 5, method, params });

  it("6.3b accepts writeFile with a path and a text, dropping unknown keys", () => {
    expect(parseSourceEditorOutbound(request("writeFile", { path: "talk/a.tex", text: "x", extra: 1 }))).toEqual({ type: "request", id: 5, method: "writeFile", params: { path: "talk/a.tex", text: "x" } });
    expect(parseSourceEditorOutbound(request("writeFile", { path: "a.tex", text: "" }))).toEqual({ type: "request", id: 5, method: "writeFile", params: { path: "a.tex", text: "" } });
  });

  it("6.3b rejects writeFile without a string path or text", () => {
    expect(parseSourceEditorOutbound(request("writeFile", { path: "a.tex" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("writeFile", { text: "x" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("writeFile", { path: 1, text: "x" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("writeFile", "x"))).toBeUndefined();
  });
});

describe("source editor protocol: code listings", () => {
  const request = (method: string, params: unknown): unknown => ({ type: "request", id: 7, method, params });

  it("parses codeChanged and drops any other key", () => {
    expect(parseSourceEditorInbound({ type: "codeChanged", path: "fit.py" })).toEqual({ type: "codeChanged" });
    expect(parseSourceEditorOutbound({ type: "codeChanged" })).toBeUndefined();
  });

  it("parses notesChanged and drops any other key", () => {
    expect(parseSourceEditorInbound({ type: "notesChanged", path: "notes/a.qmd" })).toEqual({ type: "notesChanged" });
  });

  it("accepts listCodeFiles and readCodeFile with a path, dropping unknown keys", () => {
    expect(parseSourceEditorOutbound(request("listCodeFiles", { extra: 1 }))).toEqual({ type: "request", id: 7, method: "listCodeFiles", params: {} });
    expect(parseSourceEditorOutbound(request("readCodeFile", { path: "../code/fit.py", extra: 1 }))).toEqual({ type: "request", id: 7, method: "readCodeFile", params: { path: "../code/fit.py" } });
  });

  it("accepts openCodeFile with a path and an optional line, and rejects a line that is not a number", () => {
    expect(parseSourceEditorOutbound(request("openCodeFile", { path: "../analysis/fit.py", line: 31, extra: 1 }))).toEqual({ type: "request", id: 7, method: "openCodeFile", params: { path: "../analysis/fit.py", line: 31 } });
    expect(parseSourceEditorOutbound(request("openCodeFile", { path: "../analysis/fit.py" }))).toEqual({ type: "request", id: 7, method: "openCodeFile", params: { path: "../analysis/fit.py" } });
    expect(parseSourceEditorOutbound(request("openCodeFile", { path: "fit.py", line: "31" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("openCodeFile", { line: 3 }))).toBeUndefined();
  });

  it("rejects readCodeFile without a string path and listCodeFiles without params", () => {
    expect(parseSourceEditorOutbound(request("readCodeFile", {}))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("readCodeFile", { path: 1 }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("listCodeFiles", "x"))).toBeUndefined();
  });

  it("accepts browseCodeFile with empty params, dropping unknown keys, and rejects it without params", () => {
    expect(parseSourceEditorOutbound(request("browseCodeFile", { extra: 1 }))).toEqual({ type: "request", id: 7, method: "browseCodeFile", params: {} });
    expect(parseSourceEditorOutbound(request("browseCodeFile", "x"))).toBeUndefined();
  });
});

describe("source editor protocol: typing helpers", () => {
  const allOn = Object.fromEntries(TYPING_HELPER_IDS.map((id) => [id, true]));
  const someOff = { ...allOn, quotes: false, beginEnd: false };
  const request = (params: unknown): unknown => ({ type: "request", id: 6, method: "setTyping", params });
  const initOf = { type: "init", path: "a.tex", projectId: "", language: "latex", text: "", lineBreak: "\n", version: 0, readOnly: false, dirty: false };

  it("accepts setTyping with every switch and drops unknown keys", () => {
    expect(parseSourceEditorOutbound(request({ typing: someOff }))).toEqual({ type: "request", id: 6, method: "setTyping", params: { typing: someOff } });
    expect(parseSourceEditorOutbound(request({ typing: { ...someOff, extra: true }, other: 1 }))).toEqual({ type: "request", id: 6, method: "setTyping", params: { typing: someOff } });
  });

  it("rejects setTyping with a missing, mistyped or absent typing", () => {
    const { quotes: _quotes, ...missing } = allOn;
    for (const params of [{}, null, "x", { typing: null }, { typing: [] }, { typing: missing }, { typing: { ...allOn, quotes: "yes" } }]) {
      expect(parseSourceEditorOutbound(request(params))).toBeUndefined();
    }
  });

  it("carries typing in the init and as its own inbound message", () => {
    expect(parseSourceEditorInbound({ ...initOf, typing: someOff })).toEqual({ ...initOf, typing: someOff });
    expect(parseSourceEditorInbound(initOf)).not.toHaveProperty("typing");
    expect(parseSourceEditorInbound({ ...initOf, typing: { quotes: true } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "typing", typing: someOff })).toEqual({ type: "typing", typing: someOff });
    expect(parseSourceEditorInbound({ type: "typing", typing: { ...allOn, scripts: 0 } })).toBeUndefined();
    expect(parseSourceEditorInbound({ type: "typing" })).toBeUndefined();
  });
});

describe("source editor protocol: linked outputs", () => {
  const request = (method: string, params: unknown): unknown => ({ type: "request", id: 9, method, params });

  it("parses outputsChanged and drops any other key; it is never outbound", () => {
    expect(parseSourceEditorInbound({ type: "outputsChanged", source: "experiments" })).toEqual({ type: "outputsChanged" });
    expect(parseSourceEditorOutbound({ type: "outputsChanged" })).toBeUndefined();
  });

  it("accepts readProjectBytes and writeProjectBytes, dropping unknown keys", () => {
    expect(parseSourceEditorOutbound(request("readProjectBytes", { path: "outputs/a.png", extra: 1 }))).toEqual({ type: "request", id: 9, method: "readProjectBytes", params: { path: "outputs/a.png" } });
    expect(parseSourceEditorOutbound(request("writeProjectBytes", { path: "outputs/a.png", base64: "AA==", extra: 1 }))).toEqual({ type: "request", id: 9, method: "writeProjectBytes", params: { path: "outputs/a.png", base64: "AA==" } });
    expect(parseSourceEditorOutbound(request("writeProjectBytes", { path: "outputs/a.png" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("readProjectBytes", { path: 1 }))).toBeUndefined();
  });

  it.each(["outputSourceStatus", "outputSourcePick", "outputSourceUnlink", "outputSourceList", "outputSourceRemote", "outputSourceCancel"])("accepts %s with a source only", (method) => {
    expect(parseSourceEditorOutbound(request(method, { source: "experiments", extra: 1 }))).toEqual({ type: "request", id: 9, method, params: { source: "experiments" } });
    expect(parseSourceEditorOutbound(request(method, {}))).toBeUndefined();
  });

  it("accepts outputSourceSetCommand with an optional command", () => {
    expect(parseSourceEditorOutbound(request("outputSourceSetCommand", { source: "s", command: "make" }))).toEqual({ type: "request", id: 9, method: "outputSourceSetCommand", params: { source: "s", command: "make" } });
    expect(parseSourceEditorOutbound(request("outputSourceSetCommand", { source: "s" }))).toEqual({ type: "request", id: 9, method: "outputSourceSetCommand", params: { source: "s" } });
    expect(parseSourceEditorOutbound(request("outputSourceSetCommand", { source: "s", command: 1 }))).toBeUndefined();
  });

  it("accepts outputSourceRead and outputSourceRun with their strings, rejecting a missing one", () => {
    expect(parseSourceEditorOutbound(request("outputSourceRead", { source: "s", path: "r/a.csv" }))).toEqual({ type: "request", id: 9, method: "outputSourceRead", params: { source: "s", path: "r/a.csv" } });
    expect(parseSourceEditorOutbound(request("outputSourceRun", { source: "s", command: "make", extra: true }))).toEqual({ type: "request", id: 9, method: "outputSourceRun", params: { source: "s", command: "make" } });
    expect(parseSourceEditorOutbound(request("outputSourceRead", { source: "s" }))).toBeUndefined();
    expect(parseSourceEditorOutbound(request("outputSourceRun", { command: "make" }))).toBeUndefined();
  });
});

describe("source editor protocol: project glossary (spec 11.1)", () => {
  const request = (method: string, params: unknown): unknown => ({ type: "request", id: 11, method, params });
  const parsed = (method: string, params: unknown): unknown => ({ type: "request", id: 11, method, params });

  it("11.1b accepts projectGlossaryView, glossaryEntries and symbolTableSource, dropping unknown params", () => {
    for (const method of ["projectGlossaryView", "glossaryEntries", "symbolTableSource"]) {
      expect(parseSourceEditorOutbound(request(method, { extra: 1 }))).toEqual(parsed(method, {}));
      expect(parseSourceEditorOutbound(request(method, "x"))).toBeUndefined();
    }
  });

  it("11.1b accepts each projectGlossaryAction kind, rebuilt without unknown keys", () => {
    const actions = [
      { kind: "adopt", sourceId: "p1", termId: "t1" },
      { kind: "hide", key: "sym:\\eta", label: "learning rate" },
      { kind: "edit", termId: "t1", patch: { term: "rate", symbol: "\\eta", definition: "step size" } },
      { kind: "edit", termId: "t1", patch: { definition: "only this" } },
      { kind: "add", term: "loss", definition: "what is minimised" },
      { kind: "add", term: "loss", definition: "what is minimised", symbol: "L" },
      { kind: "remove", termId: "t2" },
    ];
    for (const action of actions) {
      expect(parseSourceEditorOutbound(request("projectGlossaryAction", { action: { ...action, extra: true }, extra: 1 }))).toEqual(parsed("projectGlossaryAction", { action }));
    }
    expect(parseSourceEditorOutbound(request("projectGlossaryAction", { action: { kind: "edit", termId: "t1", patch: { term: "a", extra: 1 } } })))
      .toEqual(parsed("projectGlossaryAction", { action: { kind: "edit", termId: "t1", patch: { term: "a" } } }));
  });

  it("11.1b rejects malformed glossary actions: unknown kind, missing or wrong fields, oversized strings", () => {
    const bad: unknown[] = [
      undefined, {}, { kind: "merge", termId: "t" },
      { kind: "adopt", sourceId: "p1" }, { kind: "adopt", sourceId: 1, termId: "t" },
      { kind: "hide", key: "k" }, { kind: "edit", termId: "t" }, { kind: "edit", termId: "t", patch: { term: 3 } },
      { kind: "add", term: "a" }, { kind: "add", term: "a", definition: "b", symbol: 1 },
      { kind: "remove" }, { kind: "remove", termId: "x".repeat(10_000) },
      { kind: "add", term: "a", definition: "d".repeat(1_000_000) },
    ];
    for (const action of bad) {
      expect(parseSourceEditorOutbound(request("projectGlossaryAction", { action }))).toBeUndefined();
    }
  });

  it("11.1b parses inbound glossaryChanged, dropping other keys, and not in the other direction", () => {
    expect(parseSourceEditorInbound({ type: "glossaryChanged", extra: 1 })).toEqual({ type: "glossaryChanged" });
    expect(parseSourceEditorOutbound({ type: "glossaryChanged" })).toBeUndefined();
  });

  it("11.1b parses the insertSymbolTable and projectGlossary commands", () => {
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "insertSymbolTable", extra: 1 } })).toEqual({ type: "command", command: { kind: "insertSymbolTable" } });
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "projectGlossary" } })).toEqual({ type: "command", command: { kind: "projectGlossary" } });
    expect(parseSourceEditorInbound({ type: "command", command: { kind: "projectGlossaries" } })).toBeUndefined();
  });
});
