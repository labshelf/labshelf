/** Verifies deriveSafeFolderName and deriveRootFolderName: valid folder names from collection names, and the numbered 'From …' root folder. */
import { checkFolderName } from "../../../src/library/folders";
import { deriveRootFolderName, deriveSafeFolderName } from "../../../src/migration/plan/folderNames";

describe("deriveSafeFolderName", () => {
  it("2.2c replaces slashes and backslashes with a hyphen", () => {
    expect(deriveSafeFolderName("a/b")).toBe("a-b");
    expect(deriveSafeFolderName("a\\b")).toBe("a-b");
  });

  it("2.2c removes control characters", () => {
    expect(deriveSafeFolderName("a\u0001b\u007fc")).toBe("abc");
  });

  it("2.2c removes leading dots and spaces", () => {
    expect(deriveSafeFolderName("..  .hidden")).toBe("hidden");
    expect(deriveSafeFolderName("   Thesis")).toBe("Thesis");
  });

  it("2.2c trims and collapses whitespace", () => {
    expect(deriveSafeFolderName("  Machine    learning   papers  ")).toBe("Machine learning papers");
  });

  it("2.2c cuts the name to 120 characters", () => {
    expect(deriveSafeFolderName("a".repeat(200))).toBe("a".repeat(120));
  });

  it("2.2c names an empty result 'Untitled collection'", () => {
    expect(deriveSafeFolderName("")).toBe("Untitled collection");
    expect(deriveSafeFolderName("   ")).toBe("Untitled collection");
    expect(deriveSafeFolderName("...")).toBe("Untitled collection");
    expect(deriveSafeFolderName("\u0001\u0002")).toBe("Untitled collection");
  });

  it("2.2c keeps an already valid name unchanged", () => {
    expect(deriveSafeFolderName("Chapter 2 (draft)")).toBe("Chapter 2 (draft)");
  });

  it("2.2c always returns a name that passes checkFolderName", () => {
    for (const raw of ["a/b", "..", ".git", "", "x".repeat(500), "\u0000", "  / \\ ", "ok", "é/ü"]) {
      expect(checkFolderName(deriveSafeFolderName(raw))).toBeUndefined();
    }
  });
});

describe("deriveRootFolderName", () => {
  it("2.2c names a Zotero source 'From Zotero'", () => {
    expect(deriveRootFolderName({ kind: "zotero", name: "Exported Items" }, [])).toBe("From Zotero");
  });

  it("2.2c names Mendeley and Paperpile sources by their app", () => {
    expect(deriveRootFolderName({ kind: "mendeley", name: "x.bib" }, [])).toBe("From Mendeley");
    expect(deriveRootFolderName({ kind: "paperpile", name: "x.bib" }, [])).toBe("From Paperpile");
  });

  it("2.2c names any other kind after the file name without its extension", () => {
    expect(deriveRootFolderName({ kind: "bibtex", name: "my library.bib" }, [])).toBe("From my library");
    expect(deriveRootFolderName({ kind: "ris", name: "export.ris" }, [])).toBe("From export");
    expect(deriveRootFolderName({ kind: "csl", name: "refs.json" }, [])).toBe("From refs");
  });

  it("2.2c adds ' 2' when the name is taken, ignoring case", () => {
    expect(deriveRootFolderName({ kind: "zotero", name: "z" }, ["from zotero"])).toBe("From Zotero 2");
  });

  it("2.2c counts up past every taken number", () => {
    expect(deriveRootFolderName({ kind: "zotero", name: "z" }, ["From Zotero", "From Zotero 2"])).toBe("From Zotero 3");
    expect(deriveRootFolderName({ kind: "bibtex", name: "a.bib" }, new Set(["From a", "FROM A 2", "From a 3"]))).toBe("From a 4");
  });

  it("2.2c ignores taken names that differ", () => {
    expect(deriveRootFolderName({ kind: "zotero", name: "z" }, ["From Mendeley", "Papers"])).toBe("From Zotero");
  });
});
