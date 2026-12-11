// Tests exportDeckFromFiles (spec 3.2, D13): the share hosts' deck export read lifted into core. It reads deck.html, the theme.css beside it
// and assets resolved against the deck folder, hands them to exportDeckHtml and names the deck after its folder.
// Written as if the file sat at packages/core/__tests__/decks/deckExportFiles.test.ts; relative imports are resolved from there.
import * as path from "node:path";
import { deckExportFileName, deckExportName, exportDeckFromFiles, keepDeckExportFolder, lastDeckExportFolder, type DeckFileIo } from "../../src/decks/deckExportFiles.js";
import { TALK_PDF_CHOICES } from "../../src/decks/deckHandout.js";
import { POSTER_PDF_CHOICES } from "../../src/decks/deckPrintMarks.js";
import { renderMathSvg } from "../../src/latex/hover/index.js";
import { exportDeckHtml } from "../../src/decks/deckExport.js";
import { block, talk } from "./deckSamples.js";

const FOLDER = "/lib/projects/thesis/talk-one";
const DECK_PATH = `${FOLDER}/deck.html`;
const THEME = ":root { --deck-bg: #fafafa; --deck-fg: #202020; }\n";
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 7, 7, 7]);
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const SOURCE = talk(block("pic", '<img src="assets/plot.png" alt="Plot">'));

/** A DeckFileIo over an in-memory file map keyed by absolute POSIX path. */
function memoryIo(files: Map<string, Uint8Array>): DeckFileIo {
  return {
    read: async (file) => files.get(file),
    dirname: (file) => path.posix.dirname(file),
    basename: (file) => path.posix.basename(file),
    resolve: (folder, relative) => path.posix.resolve(folder, relative),
  };
}

const deckFiles = (): Map<string, Uint8Array> => new Map([
  [DECK_PATH, encode(SOURCE)],
  [`${FOLDER}/theme.css`, encode(THEME)],
  [`${FOLDER}/assets/plot.png`, PNG],
]);

describe("exportDeckFromFiles", () => {
  it("3.2a returns the same html as exportDeckHtml for a deck with theme.css and an image asset", async () => {
    const out = await exportDeckFromFiles(DECK_PATH, memoryIo(deckFiles()));
    const expected = await exportDeckHtml(SOURCE, {
      theme: THEME,
      readAsset: async (asset) => (asset === "assets/plot.png" ? PNG : undefined),
      renderMath: renderMathSvg,
    });
    expect(out.html).toBe(expected);
    expect(out.html).toContain(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`);
  });

  it("3.2a names the deck after its folder", async () => {
    const out = await exportDeckFromFiles(DECK_PATH, memoryIo(deckFiles()));
    expect(out.name).toBe("talk-one");
  });

  it("3.2a returns the deck.html text as source", async () => {
    const out = await exportDeckFromFiles(DECK_PATH, memoryIo(deckFiles()));
    expect(out.source).toBe(SOURCE);
  });

  it("3.2a resolves assets against the deck folder, not the library root", async () => {
    const files = deckFiles();
    files.delete(`${FOLDER}/assets/plot.png`);
    files.set("/lib/assets/plot.png", Uint8Array.from([1, 2, 3]));
    const out = await exportDeckFromFiles(DECK_PATH, memoryIo(files));
    expect(out.html).not.toContain(Buffer.from([1, 2, 3]).toString("base64"));
    expect(out.html).toContain('src="assets/plot.png"');
  });

  it("3.2a inlines the theme.css beside the deck", async () => {
    const out = await exportDeckFromFiles(DECK_PATH, memoryIo(deckFiles()));
    expect(out.html).toContain("--deck-bg: #fafafa");
  });
});

describe("exportDeckFromFiles: math (A4)", () => {
  it("renders the deck's math, so a shared or mirrored deck never shows raw TeX", async () => {
    const files = deckFiles();
    files.set(DECK_PATH, encode(talk(block("m", '<p><span data-math>a^2+b^2=c^2</span></p><div data-math="display">E=mc^2</div>'))));
    const out = await exportDeckFromFiles(DECK_PATH, memoryIo(files));
    expect(out.html).toMatch(/<span data-math data-tex="a\^2\+b\^2=c\^2"><svg/);
    expect(out.html).toMatch(/<div data-math="display" data-tex="E=mc\^2"><svg/);
  });
});

describe("deckExportFileName (A7)", () => {
  it("gives every talk choice, every poster choice and the HTML file its own name", () => {
    const talkNames = TALK_PDF_CHOICES.map((choice) => deckExportFileName("defense", { format: "pdf", layout: choice.layout }));
    expect(talkNames).toEqual(["defense.pdf", "defense-handout-2.pdf", "defense-handout-3.pdf", "defense-handout-4.pdf", "defense-handout-6.pdf", "defense-notes.pdf"]);
    const posterNames = POSTER_PDF_CHOICES.map((choice) => deckExportFileName("defense", { format: "pdf", marks: choice.marks }));
    expect(posterNames).toEqual(["defense.pdf", "defense-bleed.pdf", "defense-bleed-marks.pdf"]);
    expect(deckExportFileName("defense", { format: "html" })).toBe("defense.html");
    expect(new Set([...talkNames, ...posterNames.slice(1), "defense.html"]).size).toBe(talkNames.length + 3);
  });
});

describe("deckExportName (A7)", () => {
  it("names an HTML deck after its folder", () => {
    expect(deckExportName("/lib/projects/p/talks/defense/deck.html")).toBe("defense");
    expect(deckExportName("talks/group-meeting/intro.html")).toBe("group-meeting");
  });

  it("names a source deck after its main file, or after the folder when the file name is generic", () => {
    expect(deckExportName("talks/defense/main.tex")).toBe("defense");
    for (const generic of ["main", "deck", "talk", "poster", "slides", "Main"]) expect(deckExportName(`/p/posters/icml/${generic}.tex`)).toBe("icml");
    expect(deckExportName("talks/defense/thesis-talk.tex")).toBe("thesis-talk");
    expect(deckExportName("C:\\work\\talks\\defense\\main.typ")).toBe("defense");
  });

  it("falls back to the file name when there is no folder", () => {
    expect(deckExportName("main.tex")).toBe("main");
    expect(deckExportName("C:\\main.tex")).toBe("main");
  });
});

describe("last export folder (A7)", () => {
  it("remembers the folder per deck for the session", () => {
    expect(lastDeckExportFolder("/p/talks/a/deck.html")).toBeUndefined();
    keepDeckExportFolder("/p/talks/a/deck.html", "/home/me/Desktop");
    expect(lastDeckExportFolder("/p/talks/a/deck.html")).toBe("/home/me/Desktop");
    expect(lastDeckExportFolder("/p/talks/b/deck.html")).toBeUndefined();
  });
});
