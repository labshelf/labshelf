/** Text fetched from outside that repeats an opener without closing it must not take quadratic time in any parser that reads it. */
import { outlineSymbols } from "../../../src/sources";
import { parseCitationCff, parseReadme } from "../../../src/sources/node/repoFacts";
import { detectTranscriptOrigin } from "../../../src/sources/node/transcripts";
import { createInertHtml, decodePage, derivePageMarkdown, deriveWebPageFacts } from "../../../src/sources/node/webText";

const COUNT = 64_000;
const LIMIT_MS = 1500;
const URL_OF_PAGE = "https://example.org/";

function measure(run: () => unknown): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

const README_OPENERS = ["<!--", "[", "![", "[](", "[a][", "<", "<h1", "<h1>", "*a ", "**", "__a", "`a", "# ", "#", "\n```", "\n~~~", "\n[a", " ", "\t\n", "---\n", "=\n"];
const HTML_OPENERS = [
  "<!--", "<", "<a ", "<title", "<title>", "<meta", "<meta ", "<meta name=\"", "<meta content='a' ", "<meta name=author content='", "<script>", "<script type=\"application/ld+json\">", "<style", "<p>", "<h1>", "<pre>", "&", "&#", " ", "a ", "<a href=\"", "[", "`", "*", "<![CDATA[", "</",
];

it.each(README_OPENERS)("reads a README that repeats %j", (opener) => {
  for (const before of ["", "# ", "<h1>"]) {
    expect(measure(() => parseReadme(`${before}${opener.repeat(COUNT)}x`))).toBeLessThan(LIMIT_MS);
  }
});

it.each(HTML_OPENERS)("reads a page that repeats %j", (opener) => {
  const html = opener.repeat(COUNT);
  const times = [createInertHtml, (page: string) => decodePage(new TextEncoder().encode(page), "text/html"), (page: string) => deriveWebPageFacts(page, URL_OF_PAGE), (page: string) => derivePageMarkdown(page, URL_OF_PAGE)]
    .map((read) => [read.name, measure(() => read(html))] as const);
  expect(times.filter(([, time]) => time >= LIMIT_MS)).toEqual([]);
});

it("reads the facts of a page whose author and title are mostly white space", () => {
  const gap = " ".repeat(COUNT);
  expect(measure(() => deriveWebPageFacts(`<title>a${gap}b</title><meta name="author" content="Ana${gap}x"><meta name="description" content="${gap}">`, URL_OF_PAGE))).toBeLessThan(LIMIT_MS);
});

it.each(["{", "{\"a\":", "{\n", "{\"type\":\"session_meta\",\"payload\":{", "["])("reads a log that repeats %j", (opener) => {
  expect(measure(() => detectTranscriptOrigin(opener.repeat(COUNT)))).toBeLessThan(LIMIT_MS);
});

it.each(["#", "# ", "```", "```\n", "~~~\n", "---\n", "a\n---\n", "# a #", " ", "\t", "=", "```\n~~~~\n", "#\n"])("outlines a Markdown file that repeats %j", (opener) => {
  expect(measure(() => outlineSymbols("a.md", opener.repeat(COUNT)))).toBeLessThan(LIMIT_MS);
  expect(measure(() => outlineSymbols("a.md", `# ${opener.repeat(COUNT)}x`))).toBeLessThan(LIMIT_MS);
});

it.each(["a: [", "- ", "a: &a [*a", "{", "\"", "? "])("reads a CITATION.cff that repeats %j", (opener) => {
  expect(measure(() => parseCitationCff(opener.repeat(2000)))).toBeLessThan(LIMIT_MS);
});

it("still reads the title and the first sentence of an ordinary README", () => {
  const readme = "<!-- badges\n\nsecond part -->\n# The **Great** [Tool](https://example.org/a_(b)) #\n\n[![ci](a.svg)](b)\n\nIt `does` <b>things</b>, see [docs][d].\n";
  expect(parseReadme(readme)).toEqual({ title: "The Great Tool", description: "It does things , see docs." });
});
