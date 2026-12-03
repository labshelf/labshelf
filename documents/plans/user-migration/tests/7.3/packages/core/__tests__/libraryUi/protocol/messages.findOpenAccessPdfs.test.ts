import { parseUiMessage } from "../../../src/libraryUi/protocol";

describe("7.3a parseUiMessage with findOpenAccessPdfs", () => {
  it("7.3a accepts findOpenAccessPdfs with a list of paper ids", () => {
    const m = { type: "findOpenAccessPdfs", paperIds: ["a", "b"] };
    expect(parseUiMessage(m)).toEqual(m);
  });

  it("7.3a rejects findOpenAccessPdfs without paperIds or with a non-array", () => {
    const bad = [{ type: "findOpenAccessPdfs" }, { type: "findOpenAccessPdfs", paperIds: "a" }, { type: "findOpenAccessPdfs", paperIds: { 0: "a" } }];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });

  it("7.3a rejects findOpenAccessPdfs whose ids are not non-empty strings", () => {
    const bad = [
      { type: "findOpenAccessPdfs", paperIds: [1] },
      { type: "findOpenAccessPdfs", paperIds: ["a", ""] },
      { type: "findOpenAccessPdfs", paperIds: ["a", null] },
    ];
    for (const m of bad) expect(parseUiMessage(m)).toBeNull();
  });
});
