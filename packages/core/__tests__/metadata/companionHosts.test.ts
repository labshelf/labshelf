/** Spec 8.5: one runtime-neutral list of the hosts the site reaches only through a companion, and the URL check both companions run. */
import { isCompanionFetchUrl } from "../../src/metadata/companionHosts.js";

describe("companion hosts", () => {
  it.each(["https://export.arxiv.org/api/query?id_list=1", "https://dblp.org/rec/x.xml", "https://pmc.ncbi.nlm.nih.gov/articles/PMC1/"])("8.5 accepts %s", (url) => {
    expect(isCompanionFetchUrl(url)).toBe(true);
  });

  it.each([
    "http://dblp.org/x", "https://dblp.org:8443/x", "https://user:pw@dblp.org/x", "https://evil.dblp.org/x", "https://api.openai.com/v1", "not a url",
  ])("8.5 refuses %s", (url) => {
    expect(isCompanionFetchUrl(url)).toBe(false);
  });
});
