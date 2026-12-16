/** Quotes that are literally in the text and would still say something else, because they cut a number, a sign, a compound or a name. */
import { findExactQuote, findPdfQuote, isFound } from "../../src/sources/quotes";

const REFUSED: [text: string, quote: string][] = [
  // numbers
  ["The effect was 0.5 mg", "The effect was 0"], ["let x = 3.14159", "x = 3"], ["the rate is 1,000 per day", "the rate is 1"], ["the rate is 1 000 per day", "the rate is 1"],
  ["p < 0 .05 here", "p < 0"], ["a dose of .5 mg", "5 mg"], ["it was 12.5", "5"], ["from 10 to 25 units", "2"], ["at 10:30", "10"], ["ratio 3:1 found", "ratio 3"],
  // signs, bounds and uncertainty
  ["a change of −5", "5"], ["a change of -5", "5"], ["a change of –5", "5"], ["a change of − 5 K", "5 K"], ["an error of ±2 mm", "2 mm"], ["5 ± 2 kg", "5"],
  ["the value −x holds", "x holds"], ["assume ¬p here", "p here"], ["n <5 in all", "5 in all"], ["n ≥ 5 in all", "5 in all"], ["run --no-cache now", "no-cache now"], ["if !ready then", "ready then"],
  // exponents, units, ranges and fractions
  ["10-5 mol", "10"], ["10−5 mol", "10"], ["10⁻⁵ mol", "10"], ["about 1e-5 s", "about 1"], ["about 1e-5 s", "5 s"], ["about 1e-5 s", "about 1e"], ["a factor of 10^6", "a factor of 10"],
  ["about 5% of them", "about 5"], ["about 5 % of them", "about 5"], ["at 20 °C", "at 20"], ["add 5mg now", "add 5"], ["x² grows", "x"], ["a third, 1/2 or so", "1"], ["5 mg/kg daily", "5 mg"],
  ["a count of 5 × 10³ cells", "a count of 5"], ["a count of 5 x 10 cells", "10 cells"], ["10–20 mg daily", "10"], ["10–20 mg daily", "20 mg daily"], ["it costs $5 million", "5 million"], ["there are 5! orders", "there are 5"],
  // words
  ["a non-significant effect", "significant"], ["a non‑significant effect", "significant"], ["a non significant effect", "significant effect"], ["it was not significant", "significant"],
  ["a significant-looking effect", "significant"], ["the Navier–Stokes flow", "Stokes flow"], ["pre- and postwar", "pre"], ["inter-\naction", "inter"], ["inter-\naction", "action"], ["we can't show it", "we can"],
  ["we can’t show it", "we can"], ["safe and/or effective", "safe and"], ["the café is", "the cafe"],
  // names in code
  ["theorem foo.bar : p", "theorem foo"], ["call foo.bar()", "foo"], ["call foo.bar()", "bar()"], ["theorem f' : p", "theorem f"], ["std::vector", "vector"], ["p->next", "next"], ["written in C++ only", "written in C"], ["written in C# only", "written in C"],
];

const ALLOWED: [text: string, quote: string][] = [
  ["the mean was 5. The rest", "was 5"], ["the mean was 5, the rest", "was 5"], ["the mean was 5; 3 others", "was 5"], ["was it significant? Yes", "significant"], ["in 1990, 2000 and later", "in 1990"],
  ["a non-significant effect", "non-significant"], ["long-range inter-\naction", "long-range inter-\naction"], ["a change of −5 K", "−5 K"], ["about 5% of them", "5% of them"], ["a dose of 0.5 mg", "0.5 mg"],
  ["(the effect)", "the effect"], ["[the effect]", "the effect"], ["said \"the effect\" twice", "the effect"], ["said “the effect” twice", "the effect"], ["said 'the effect' twice", "the effect"], ["said ‘the effect’ twice", "the effect"],
  ["f(x) = 2", "f"], ["the effect [12] was", "the effect"], ["the effect was large—but not significant", "the effect was large"], ["- item one", "item one"], ["as expected.12 The rest", "as expected."], ["x² grows", "x²"],
];

describe.each([["findExactQuote", findExactQuote], ["findPdfQuote", findPdfQuote]] as const)("%s", (_name, find) => {
  it.each(REFUSED)("in %j refuses %j", (text, quote) => { expect(text).toContain(quote); expect(find(text, quote)).toBe("cut"); });

  it.each(ALLOWED)("in %j accepts %j", (text, quote) => {
    const hit = find(text, quote);
    expect(hit).toMatchObject({ exact: true });
    expect(isFound(hit) && text.slice(hit.start, hit.end)).toBe(quote);
  });

  it("goes on to a later place that cuts nothing", () => {
    expect(find("0.5 and 5 here", "5")).toEqual({ start: 8, end: 9, exact: true });
  });
});
