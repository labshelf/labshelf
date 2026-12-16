import { applyPaperFieldsPatch, checkCiteKey, isPaperFieldsPatch, parseUiMessage, updatePaperFields, type PaperRecord } from "@labshelf/core";

import { makeHarness, PAPERS } from "../../support/mutationHarness";

const P1 = `${PAPERS}/p1`;
const META = { title: "Old title", citekey: "p1", authors: ["A One"], year: 2017, status: "reading", journal: "NeurIPS", doi: "10.5555/1", customKey: "keep" };

describe("isPaperFieldsPatch", () => {
  it.each([
    [{ title: "T" }], [{ year: 2020 }], [{ year: null }], [{ authors: ["A", "B"] }], [{ keywords: null }], [{ doi: null, url: "https://x.org" }],
    [{ citeKey: "smith2020:a.b-c_d" }],
  ])("accepts %j", (patch) => {
    expect(isPaperFieldsPatch(patch)).toBe(true);
  });

  it.each([
    [{}], [null], [[]], [{ status: "done" }], [{ title: "" }], [{ title: null }], [{ year: "2020" }], [{ year: 1.5 }],
    [{ authors: "A" }], [{ authors: [1] }], [{ citeKey: "has space" }], [{ citeKey: null }], [{ tags: ["x"] }], [{ path: "/x" }],
  ])("rejects %j", (patch) => {
    expect(isPaperFieldsPatch(patch)).toBe(false);
  });

  it("parseUiMessage takes paper.setFields only with a valid patch", () => {
    expect(parseUiMessage({ type: "paper.setFields", id: "p1", fields: { year: 2001 } })).not.toBeNull();
    expect(parseUiMessage({ type: "paper.setFields", id: "p1", fields: { id: "x" } })).toBeNull();
    expect(parseUiMessage({ type: "paper.setFields", id: "", fields: { year: 2001 } })).toBeNull();
  });
});

describe("applyPaperFieldsPatch", () => {
  const base = { id: "p1", title: "T", path: "/p1", citeKey: "p1", status: "unread", journal: "J", keywords: ["k"] } as PaperRecord;

  it("trims values and removes the empty ones", () => {
    const next = applyPaperFieldsPatch(base, { journal: "  ", keywords: [" a ", ""], publisher: " P ", year: 1999 });
    expect(next).toMatchObject({ keywords: ["a"], publisher: "P", year: 1999 });
    expect(next).not.toHaveProperty("journal");
    expect(applyPaperFieldsPatch(base, { keywords: [] })).not.toHaveProperty("keywords");
  });
});

describe("checkCiteKey", () => {
  const papers = [{ id: "p1", citeKey: "p1" }, { id: "smith2020", citeKey: "Jones" }];

  it("refuses another paper's key or id, ignoring case, and allows a case change of the own key", () => {
    expect(checkCiteKey("jones", "p1", papers)).toMatch(/Another source/);
    expect(checkCiteKey("SMITH2020", "p1", papers)).toMatch(/Another source/);
    expect(checkCiteKey("P1", "p1", papers)).toBeUndefined();
    expect(checkCiteKey("fresh", "p1", papers)).toBeUndefined();
  });

  it("refuses an empty key and characters outside the link grammar", () => {
    expect(checkCiteKey("", "p1", papers)).toMatch(/empty/);
    expect(checkCiteKey("a b", "p1", papers)).toMatch(/letters/);
  });
});

describe("updatePaperFields with fields", () => {
  it("writes and removes fields, the year as a number, and keeps the status, unknown keys and the folder", async () => {
    const h = makeHarness();
    await h.seedPaper(P1, META);
    const next = await updatePaperFields(h.ctx, P1, { fields: { title: "New title", year: 2019, journal: null, authors: ["B Two", "C Three"], citeKey: "two2019" } });
    const yaml = await h.readMeta(P1);
    expect(yaml).toMatchObject({ title: "New title", year: 2019, authors: ["B Two", "C Three"], citekey: "two2019", status: "reading", customKey: "keep", doi: "10.5555/1" });
    expect(yaml).not.toHaveProperty("journal");
    expect(next).toMatchObject({ id: "p1", path: P1, citeKey: "two2019" });
  });

  it("writes an emptied year as null, as an import without a year does", async () => {
    const h = makeHarness();
    await h.seedPaper(P1, META);
    await updatePaperFields(h.ctx, P1, { fields: { year: null } });
    expect(await h.readMeta(P1)).toMatchObject({ year: null });
  });

  it("sets a description as the user's and clears it with its author", async () => {
    const h = makeHarness();
    await h.seedPaper(P1, { ...META, description: "Generated", descriptionBy: "ai:haiku" });
    await updatePaperFields(h.ctx, P1, { fields: { description: "Generated", title: "New title" } });
    expect(await h.readMeta(P1)).toMatchObject({ title: "New title", description: "Generated", descriptionBy: "ai:haiku" });

    const edited = await updatePaperFields(h.ctx, P1, { fields: { description: " My\n words " } });
    expect(edited).toMatchObject({ description: "My words", descriptionBy: "user" });
    expect(await h.readMeta(P1)).toMatchObject({ description: "My words", descriptionBy: "user" });

    const cleared = await updatePaperFields(h.ctx, P1, { fields: { description: null } });
    for (const held of [cleared, await h.readMeta(P1)]) {
      expect(held).not.toHaveProperty("description");
      expect(held).not.toHaveProperty("descriptionBy");
    }
  });

  it("writes nothing for a patch that changes nothing", async () => {
    const h = makeHarness();
    await h.seedPaper(P1, META);
    const before = await h.readMeta(P1);
    await updatePaperFields(h.ctx, P1, { fields: { title: "Old title", doi: "10.5555/1" } });
    expect(await h.readMeta(P1)).toEqual(before);
  });
});
