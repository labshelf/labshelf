# Source tools of `labshelf mcp`

Read when you change the `sources_` tools an AI agent reads the library with, their locators and anchors, how a quote is checked or what the tools may read. The protocol, the shape of a refusal and the deck tools are in [decks.md](decks.md#mcp).

## Rules

- An item in the Trash is never returned, and a call that names its id is refused with that reason.
- `labshelf mcp` serves these tools whenever the library folder exists, with or without a writing project. The library is scanned again for each call.
- No tool writes to the library. A tool reads only the folder of the item, the checkout of a repo in the [device cache](library-format.md#device-local-files) and the OpenAlex cache. A path that leaves the source, a link out of the item's folder and a dataset file with `stored: false` are refused.
- Nothing is downloaded without `fetch: true`, which only fetches the commit a repo item records. Without a checkout on the computer the answer is an error with `missingSnapshot: true` that says so. What may be downloaded is in [downloads](#downloads).
- A file of a repo whose name this computer cannot keep apart from another one's ([device-local files](library-format.md#device-local-files)) is listed in `unreadable` by `sources_outline`, and reading or citing it is refused with that reason.
- Text copied from a source is returned as data in `sourceText`, and every answer that can carry text of a source has a `notice` saying it is not an instruction. The user's notes are in `noteText` with a notice that they are not the source's words.
- A refusal is `{"ok": false, "error"}` with `isError`, and the error says what to do next. A quote that does not stand in the source is an answer (`verified: false`), not an error.
- Every list is cut to a page of about 40,000 characters and continues with `cursor` from `nextCursor`. Text longer than `maxChars` (200 to 40,000, 8,000 when absent) sets `truncated` and `nextLocator`. Clipped titles, definitions and notes end in `…`.

## Downloads

These rules hold for adding a source in an app as well as for `fetch: true`.

- A web page is fetched only from public addresses. Its host is resolved once, every address it has must be public, and the connection uses those addresses and no other. Each redirect is checked the same way, at most 8.
- A repo is fetched over https only. An origin with an address of this computer (loopback, unspecified), its own network link or a cloud's metadata service is refused everywhere. An origin on another private network, such as a company's GitLab, works when the user adds, opens or checks the repo in an app or the terminal, and is refused for `fetch: true`.
- A failed download is reported with one of a fixed set of sentences. What the server answers is never passed on.

What these rules do not cover:

- Git makes its own connection. Git 2.37 and later is told the checked addresses (`http.curloptResolve`); an older git resolves the host again, so a name that changes its address in between can lead it to another one.
- Git follows a redirect of its first request to another https host, because renamed repos need it, and that host is not checked. The certificate must still be valid for it, and the answer is not shown unless it is a git repo with the recorded commit.
- Behind a proxy (git's `https_proxy`, or the proxy setting of VS Code) the proxy resolves the host itself.

An item is named by its id; its cite key works too, after every id.

## Locators

| Locator | Place |
| --- | --- |
| `p12`, `p12-p13` | pages of the item's PDF, counted from its first page, at most 10 |
| `src/Main.lean#L10-L40`, `src/Main.lean#L10` | lines of a file of a repo or dataset, 1-based and inclusive |
| `src/Main.lean` | the whole file |
| `L10-L40` | lines of the one text of a web page or transcript |
| any of them followed by `@<n>` | the same place without its first `n` characters; only `nextLocator` uses it. For lines, the characters are those of the first line |

In a repo or dataset `p12` is a file name.

An anchor pins the text it was made on. For lines it is the `code` form of [qmd-items.md](qmd-items.md#anchors). For pages it is the locator, a space and the first 12 hex characters of the SHA-256 of the extracted text of the pages joined by LF; a note's `anchor` attribute does not hold this form. An anchor is also a locator, and is refused when the text no longer has its hash.

## Limits on what is read

A file of a repo is read up to 2 MiB and refused above it. A stored dataset file is read up to its first 2 MiB and a transcript or web page up to 20 MiB, cut after the last whole line, with a `note` that says so. A file with a zero byte in its first 8 KiB is not text. PDF text is the text layer as pdf.js gives it, with every run of white space as one space; a scan has none and is refused.

## Tools

### sources_search

`query`, `kind?`, `limit?` (1 to 50, 20 when absent), `cursor?`. Answers `{total, sources: [{id, citeKey?, kind, title, year?, description?, descriptionBy?, why}]}`, best match first. The query language is that of the library search, over metadata and notes; the full text and highlights are not searched. `citeKey` is present when it differs from the id. `descriptionBy` is `user`, `source` or `ai:<model>`, and `unknown` when the metadata does not say. `why` names, for each word, the fields that hold it.

### sources_outline

`id`, `path?`, `cursor?`, `fetch?`. Every answer has the item's glossary terms (the first 100) and its number of notes, then by kind:

- paper, book or talk: the number of pages and the sections recognised in the text of the PDF, each with its page.
- repo: origin, commit, tag, licence, the heading of the README, and the entries of one folder with the number of files below each subfolder. For a file, its declarations or headings with their lines; `unproved` is `sorry` or `axiom` and speaks only of that declaration's own text.
- dataset: files with size, columns (the first 40 and their number) and `readable`.
- web page: headings with their lines. Transcript: the messages with their role and lines, else its headings.

### sources_read

`id`, `locator`, `maxChars?`, `fetch?`. Answers the exact text in `sourceText` with the `locator` of what was returned and its `anchor`. Lines are cut only between lines, unless one line alone is too long; a part of a line has no anchor.

### sources_cite

`id`, `locator`, `quote` (at most 2,000 characters), `fetch?`. A verified answer has `match`, `anchor`, the `locator` of the lines or pages, `citation` (`citeKey`, `pandoc`, `latex`), `sourceText`, the `sentence` (the whole sentences the quote stands in, up to 1,000 characters on each side, with `…` where they are cut), the `context` of 120 characters on each side and `verifiedMeans`.

Verified means only "these words are there". It does not say that the source claims them: "the effect was significant" is verified in "It is false that the effect was significant". Whoever cites reads `sentence`. A verified quote does not support a claim by itself either.

- Lines match character by character, line endings apart. `coversWholeLines` is false when the quote is a part of its lines; the anchor then covers the whole lines, in `anchoredText`.
- PDF text matches also when only white space, ligatures or line-break hyphens differ. `match` is then `normalised`. Letters, their case, punctuation, signs and the order of words always count.
- A hyphen at a line end joins the two parts of a word of letters, with or without the hyphen in the quote. Whether the hyphen belongs to the word is a guess, so `joinedWords` lists those words. A hyphen next to a digit, a minus and a dash never join anything.
- A space between two letters or two digits always counts. When the quote matches only with another space next to a digit, a sign or a symbol (`x 1` and `x1`, `1 .5` and `1.5`, `a - 5` and `a -5`), it is not verified, and `closest` holds the text as the PDF gives it. A space around brackets, quotation marks, `=`, `<`, `>`, `%` and punctuation outside numbers does not count.
- A quote that starts or ends inside a unit of meaning is not verified, in every kind of source (`quoteBoundary.ts`):
  - a word, a word broken at a line end, or a compound: `significant` in `non-significant`, `safe and` in `safe and/or`, `we can` in `we can't`;
  - a number with its sign, decimals, thousands, exponent, range, fraction, bound or uncertainty: `0` in `0.5`, `1` in `1,000` and `1 000`, `5` in `−5`, `- 5`, `<5` and `5 ± 2`, `10` in `10-5` and `10–20`, `x` in `x²`;
  - a number without the unit, percent or currency sign right next to it: `5` in `5%`, `5 %`, `5mg`, `$5`. A unit word after a space is not seen: `5` in `5 mg` is verified;
  - a name in code or mathematics: `foo` in `foo.bar()`, `f'`, `std::foo` and `foo->x`. `foo` in `foo(x)` is verified;
  - the words right after `not` or `non`.
  When in doubt the place counts as inside, because a longer quote is always possible. Sentence punctuation, brackets, quotation marks and an em dash between words may stand next to a quote.
- A quote that stands at another place of the same file or PDF is not verified; `foundAt` says where it is, and pages that the quote runs over are cited as `p12-p13`.
- Otherwise `closest` holds the real text that shares the most words with the quote, with the words that only one of them has. It is absent when fewer than 40% of the words are shared.

### sources_notes

`id` or `query`, and `cursor?`. Answers the items of `notes.qmd` with `anchor`, `author` (`the user` when the file names none), `created` and `noteText` (the first 4,000 characters). A query keeps the notes that hold every word; its operators choose the sources.

### sources_related

`id`. Answers three lists of at most 50 entries, each with its `total` and what it is `basedOn`:

- `versions`: the other commits of the same repo.
- `glossary`: pairs of terms of two glossaries with the same term (by its concept key) or the same symbol, each with its own definition and who wrote it. `sameDefinitionText` compares only the words of the definitions.
- `citations`: `cites` and `citedBy` within the library, from the OpenAlex cache of this computer. `available` is false when the cache has nothing for the item, which says nothing about citations.
