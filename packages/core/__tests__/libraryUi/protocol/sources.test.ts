/** The guard of the source messages: forms with valid fields pass, and nothing else reaches the host. */
import { parseUiMessage } from "../../../src/libraryUi";

const add = (form: unknown, folder = "papers") => parseUiMessage({ type: "source.add", requestId: "1", folder, form });

describe("source messages", () => {
  it.each([
    { kind: "repo", origin: "https://github.com/o/r", ref: "main" }, { kind: "web", url: "https://a.org" }, { kind: "dataset", title: "D", pick: "folder", year: 2020 },
    { kind: "transcript" }, { kind: "talk", title: "T", durationSeconds: 60 }, { kind: "book", pickPdf: true, authors: ["A"] },
  ])("takes a $kind form", (form) => { expect(add(form)).not.toBeNull(); });

  it.each([
    ["a path of the computer", { kind: "dataset", title: "D", pick: "files", files: ["/etc/passwd"] }],
    ["a PDF path", { kind: "book", pickPdf: false, pdf: "/x.pdf" }], ["a transcript path", { kind: "transcript", file: "/x.md" }],
    ["a paper", { kind: "paper", title: "P" }], ["no address", { kind: "repo", origin: " " }], ["a wrong type", { kind: "talk", title: "T", year: "2020" }], ["no form", null],
  ])("refuses %s", (_name, form) => { expect(add(form)).toBeNull(); });

  it("refuses a folder outside the library and a file that leaves the item", () => {
    expect(add({ kind: "transcript" }, "../x")).toBeNull();
    expect(parseUiMessage({ type: "source.open", id: "r", file: "../x" })).toBeNull();
    expect(parseUiMessage({ type: "source.open", id: "r", file: "src/a.ts" })).not.toBeNull();
  });
});
