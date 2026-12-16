/** Making a text anchor, writing it as a note's attribute, restoring it from the pinned file, and checking a citation. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { createTextAnchor, formatTextAnchor, parseTextAnchor, quoteMatches, restoreTextAnchor } from "@labshelf/core";
import { parseAnchor } from "../../../src/qmd/item/itemFile.js";
import { createHash } from "node:crypto";

const sha = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 12);
const LEAN = ["namespace Foo", "theorem bar : P := by", "  intro h", "  exact h", "end Foo"].join("\n");

describe("createTextAnchor", () => {
  it("records the lines, their hash, the quote, its surroundings and the symbol", async () => {
    expect(await createTextAnchor(LEAN, "src/A.lean", { start: 3, end: 4 })).toEqual({
      path: "src/A.lean", lines: { start: 3, end: 4 }, hash: sha("  intro h\n  exact h"), symbol: "Foo.bar",
      quote: { exact: "  intro h\n  exact h", prefix: "namespace Foo\ntheorem bar : P := by\n", suffix: "\nend Foo" },
    });
  });

  it("makes the same anchor from CRLF and LF, and with or without a final line break", async () => {
    const anchor = await createTextAnchor("a\nlast é 𝔸", "t.txt", { start: 2, end: 2 });
    expect(anchor).toMatchObject({ hash: sha("last é 𝔸"), quote: { suffix: "" } });
    expect(await createTextAnchor("a\r\nlast é 𝔸\r\n", "t.txt", { start: 2, end: 2 })).toEqual(anchor);
  });

  it("refuses lines that are not there or say nothing", async () => {
    for (const [text, start, end] of [["", 1, 1], ["a\n", 2, 2], ["a", 0, 1], ["a\nb", 2, 1], ["a\n \n", 2, 2], ["a", 1, 1.5]] as const) {
      expect(await createTextAnchor(text, "a.txt", { start, end })).toBeUndefined();
    }
    await expect(createTextAnchor("a", "../a.txt", { start: 1, end: 1 })).rejects.toThrow("..");
  });

  it("says when the quote is cut, hashes all of it and keeps surrogate pairs whole", async () => {
    const text = `a${"𝔸".repeat(5000)}`;
    const anchor = await createTextAnchor(text, "a.txt", { start: 1, end: 1 });
    expect(anchor!.hash).toBe(sha(text));
    expect(anchor!.quote.truncated).toBe(true);
    expect(anchor!.quote.exact).toBe(`a${"𝔸".repeat(1999)}`);
  });
});

describe("the attribute", () => {
  const ref = { path: "src/a.ts", lines: { start: 10, end: 14 }, hash: "3f2a9c01b7de" };

  it("has one written form", () => {
    expect(formatTextAnchor({ ...ref, path: "src/My File#1.lean", symbol: "Foo.bar" })).toBe("code src/My%20File%231.lean#L10-L14 3f2a9c01b7de sym=Foo.bar");
  });

  it.each(["a b.ts", "a\"b'c.ts", "é/日本/𝔸.lean", "a#b#L1-L2.ts", "100%.md", "a%20b.ts", "a\u00a0\u2028b{c}.ts", " sym=x "])("round-trips the path and symbol %j", (name) => {
    const anchor = { ...ref, path: name, symbol: `${name}\\` };
    const text = formatTextAnchor(anchor);
    expect(text).not.toMatch(/["\n{}\\]/);
    expect(parseTextAnchor(text)).toEqual(anchor);
    expect(parseAnchor(text)).toEqual({ kind: "code", ...anchor });
  });

  it("reads nothing from another or a broken form", () => {
    for (const text of [
      "", "hl:a", "code a", "code a#L0-L1 3f2a9c01b7de", "code a#L3-L2 3f2a9c01b7de", "code a#L1-L2 3F2A9C01B7DE", "code a#L1-L2 3f2a", "code ../a#L1-L2 3f2a9c01b7de",
      "code %2Fetc#L1-L2 3f2a9c01b7de", "code a%ZZ#L1-L2 3f2a9c01b7de", "code a#L1-L2 3f2a9c01b7de sym=", "code a#L1-L2 3f2a9c01b7de sym=%E9", "code a#L1-L2 3f2a9c01b7de x",
    ]) { expect(parseTextAnchor(text)).toBeUndefined(); }
    expect(() => formatTextAnchor({ ...ref, path: "/etc/passwd" })).toThrow("absolute");
    expect(() => formatTextAnchor({ ...ref, hash: "nope" })).toThrow("invalid");
    expect(() => formatTextAnchor({ ...ref, path: "\ud800" })).toThrow("Unicode");
  });

  it("gets its quote back from the pinned text only", async () => {
    const anchor = await createTextAnchor(LEAN, "A.lean", { start: 3, end: 4 });
    const read = parseTextAnchor(formatTextAnchor(anchor!))!;
    expect(read).not.toHaveProperty("quote");
    expect(await restoreTextAnchor(read, LEAN.replace(/\n/g, "\r\n"))).toEqual(anchor);
    expect(await restoreTextAnchor(read, LEAN.replace("intro h", "intro x"))).toBeUndefined();
    expect(await restoreTextAnchor(read, "")).toBeUndefined();
  });
});

describe("quoteMatches", () => {
  it("accepts the anchored lines in full and nothing else", async () => {
    const anchor = (await createTextAnchor(LEAN, "A.lean", { start: 3, end: 4 }))!;
    expect(await quoteMatches(LEAN, anchor, "  intro h\n  exact h")).toBe(true);
    expect(await quoteMatches(LEAN.replace(/\n/g, "\r\n"), anchor, "  intro h\r\n  exact h")).toBe(true);
    for (const quote of ["", "  intro h", "intro h\n  exact h", "  intro h\n  exact h\n", "  intro h  exact h", "  intro h\n  exact H"]) {
      expect(await quoteMatches(LEAN, anchor, quote)).toBe(false);
    }
  });

  it("rejects a quote of text that is no longer the anchored text", async () => {
    const anchor = (await createTextAnchor(LEAN, "A.lean", { start: 3, end: 4 }))!;
    expect(await quoteMatches(LEAN.replace("exact h", "exact x"), anchor, "  intro h\n  exact x")).toBe(false);
    expect(await quoteMatches("", anchor, "  intro h\n  exact h")).toBe(false);
  });

  it("checks all of a text longer than the kept quote", async () => {
    const text = "x".repeat(9000);
    const anchor = (await createTextAnchor(text, "a.txt", { start: 1, end: 1 }))!;
    expect(await quoteMatches(text, anchor, text)).toBe(true);
    expect(await quoteMatches(text, anchor, anchor.quote.exact)).toBe(false);
  });
});
