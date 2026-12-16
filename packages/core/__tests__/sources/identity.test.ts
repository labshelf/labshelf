/** When two repos or two web pages are the same item. */
// CONTRACT: documents/contracts/library-format.md#paper-identity
import { deriveSourceIdentity, normalizeRepoOrigin, normalizeWebUrl } from "@labshelf/core";

describe("source identity", () => {
  it("normalizes an origin by host case, .git and trailing slash", () => {
    for (const origin of ["https://GitHub.com/ana/tool", "https://github.com/ana/tool.git", "https://github.com/ana/tool/", "https://github.com/ana/tool.git/"]) {
      expect(normalizeRepoOrigin(origin)).toBe("https://github.com/ana/tool");
    }
    expect(normalizeRepoOrigin("https://github.com/Ana/tool")).not.toBe(normalizeRepoOrigin("https://github.com/ana/tool"));
  });

  it("drops the fragment of a page and keeps its query", () => {
    expect(normalizeWebUrl("https://Distill.pub/a?b=1#c")).toBe("https://distill.pub/a?b=1");
  });

  it("has none for a paper or a repo without details", () => {
    expect(deriveSourceIdentity({ url: "https://a.org" })).toBeUndefined();
    expect(deriveSourceIdentity({ kind: "repo", url: "https://github.com/ana/tool" })).toBeUndefined();
  });
});
