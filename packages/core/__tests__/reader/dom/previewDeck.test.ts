/** @jest-environment jsdom */
import { talkThumbLabel } from "../../../src/reader/dom/previewDeck";

describe("talkThumbLabel", () => {
  // A divider (1), a frame over two pages (2), a noframenumbering frame, a page of no unit.
  const deck = { kind: "talk" as const, slideOfPage: [-1, 0, 0, 1, -1], numberOfPage: [1, 2, 2, 0, 0], totalOfPage: [2, 2, 2, 2, 0] };

  it("captions a page with the frame number the footer and the workspace show", () => {
    expect([1, 2, 3, 4, 5].map((page) => talkThumbLabel(page, deck))).toEqual(["1", "2", "2", "", "5"]);
  });

  it("captions pages by their page number without the build's numbers", () => {
    expect([1, 2, 3].map((page) => talkThumbLabel(page, { kind: "talk", slideOfPage: deck.slideOfPage }))).toEqual(["1", "2", "3"]);
    expect(talkThumbLabel(2, undefined)).toBe("2");
  });
});
