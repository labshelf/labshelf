/** Which quotes count as standing in a source, and what is shown for those that do not. */
import { findClosestText, findExactQuote, findPdfQuote, isFound, listJoinedWords, surroundingSentence } from "../../src/sources/quotes";

describe("findExactQuote", () => {
  it("finds whole words only", () => {
    expect(findExactQuote("the claim is unproved", "unproved")).toEqual({ start: 13, end: 21, exact: true });
    expect(findExactQuote("the claim is unproved", "proved")).toBe("cut");
    expect(findExactQuote("unproved, then proved", "proved")).toEqual({ start: 15, end: 21, exact: true });
    expect(findExactQuote("a  b", "a b")).toBeUndefined();
    expect(findExactQuote("a", "")).toBeUndefined();
  });
});

const found = (text: string, quote: string): string | undefined => { const hit = findPdfQuote(text, quote); return isFound(hit) && !hit.uncertain ? text.slice(hit.start, hit.end) : undefined; };

describe("findPdfQuote", () => {
  it("joins a word broken at a line end, with or without the hyphen in the quote", () => {
    const text = "the long- range inter- action of well- known spins";
    expect(found(text, "interaction of well-known")).toBe("inter- action of well- known");
    expect(found(text, "inter- action")).toBe("inter- action");
    expect(found("inter­\naction", "interaction")).toBe("inter­\naction");
  });

  it("reads ligatures as their letters, in the text and in the quote", () => {
    expect(found("an eﬃcient ﬁt", "efficient fit")).toBe("eﬃcient ﬁt");
    expect(found("an efficient fit", "eﬃcient ﬁt")).toBe("efficient fit");
  });

  it("ignores how much white space stands between words and around punctuation", () => {
    expect(found("we find \n p  <0.05 , as ( we ) expected", "we find p < 0.05, as (we) expected")).toBe("we find \n p  <0.05 , as ( we ) expected");
  });

  it("marks an unchanged quote as exact and a normalised one as not", () => {
    expect(findPdfQuote("a b c", "b c")).toMatchObject({ exact: true });
    expect(findPdfQuote("a b  c", "b c")).toEqual({ start: 2, end: 6, exact: false });
  });

  it("never joins or splits words and numbers over a plain space", () => {
    expect(found("there was no table here", "notable")).toBeUndefined();
    expect(found("a notable result", "no table")).toBeUndefined();
    expect(found("values 1 0 and 2", "10")).toBeUndefined();
    expect(found("pre- and postwar", "preand")).toBeUndefined();
  });

  it("refuses another case, another word and a part of a word", () => {
    expect(found("Not significant", "not significant")).toBeUndefined();
    expect(found("not significant at all", "not insignificant at all")).toBeUndefined();
    expect(found("unproved", "proved")).toBeUndefined();
    expect(found("a non- linear map", "linear map")).toBeUndefined();
  });

  it("takes regular expression characters and characters outside the basic plane literally", () => {
    expect(found("let 𝛼 = f(x)* [a-z]+ \\d hold", "𝛼 = f(x)* [a-z]+ \\d")).toBe("𝛼 = f(x)* [a-z]+ \\d");
    expect(found("abc", "a.c")).toBeUndefined();
  });
});

describe("findPdfQuote where a space may carry meaning", () => {
  it.each([
    ["let x 1 be", "let x1 be"], ["let x1 be", "let x 1 be"], ["it was 0 .05 here", "0.05"], ["in section 1. 5 groups", "section 1.5 groups"], ["a dose of. 5 mg", "dose of .5 mg"], ["a - 5 here", "a -5 here"], ["a \u22125 here", "a \u2212 5 here"],
    ["the range 1-\n5 here", "the range 1-5 here"], ["now n! = 5 holds", "now n != 5 holds"], ["the set 5, 3 is", "the set 5,3 is"], ["take 2 ^ 3 now", "take 2^3 now"],
  ])("in %j does not verify %j", (text, quote) => { expect(findPdfQuote(text, quote)).toMatchObject({ exact: false, uncertain: true }); });

  it.each([
    ["the range 1-\n5 here", "the range 15 here"], ["the range 1\n5 here", "the range 15 here"], ["a change of \u2212\n5 K", "a change of 5 K"], ["it is non-\nsignificant here", "it is significant here"], ["it is not\nsignificant", "it is significant"],
    ["where a- b holds", "where ab holds"], ["a \u2212\nb holds", "ab holds"], ["a 5\u00ad\n0 b", "a 50 b"], ["pre- and postwar", "pre-and postwar"], ["an eﬃcient map", "an ef"],
  ])("in %j never finds %j", (text, quote) => { expect(found(text, quote)).toBeUndefined(); });

  it("names the words it joined, unless the quote holds them as they are", () => {
    expect(listJoinedWords("the inter- action of re-\nsign", "the interaction of resign")).toEqual(["inter- action", "re-\nsign"]);
    expect(listJoinedWords("the inter- action", "the inter- action")).toEqual([]);
  });
});

describe("surroundingSentence", () => {
  const around = (text: string, quote: string): string => surroundingSentence(text, { start: text.indexOf(quote), end: text.indexOf(quote) + quote.length });

  it("shows what stands before and after the quote in its sentence", () => {
    expect(around("We ask. It is false that the effect was significant in mice. Next.", "the effect was significant")).toBe("It is false that the effect was significant in mice.");
    expect(around("See Fig. 3 and Doe et al. The claim that it holds is wrong (p = 0.5). Next", "it holds")).toBe("See Fig. 3 and Doe et al. The claim that it holds is wrong (p = 0.5).");
    expect(around("Title\n\nNobody says\nit holds\n\nNext", "it holds")).toBe("Nobody says\nit holds");
    expect(around("One two. Three four. Five", "two. Three")).toBe("One two. Three four.");
  });

  it("marks a side that is too long to show", () => {
    const text = `${"a ".repeat(900)}quote${" b".repeat(900)}`;
    expect(around(text, "quote")).toMatch(/^….*quote.*…$/);
  });
});

describe("findClosestText", () => {
  it("shows the real words and what differs", () => {
    expect(findClosestText("First. The effect was not significant in any group. Last.", "the effect was highly significant in any group")).toMatchObject({
      text: "The effect was not significant in any group", onlyInQuote: ["highly"], onlyInSource: ["not"],
    });
  });

  it("gives nothing when no text comes near", () => {
    expect(findClosestText("a text about spins and lattices", "quantum gravity emerges from entanglement")).toBeUndefined();
    expect(findClosestText("", "x")).toBeUndefined();
  });
});
