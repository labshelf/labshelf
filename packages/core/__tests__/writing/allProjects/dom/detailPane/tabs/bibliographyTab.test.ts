/**
 * @jest-environment jsdom
 */
// Tests the Bibliography tab of the All projects detail pane: its groups, rows, actions and filter.
import { filterBibEntries, renderBibliographyTabHtml } from "../../../../../../src/writing/allProjects/dom/projectDetailTabs";
import { detail } from "../fixtures";

const render = (query = "", d = detail): HTMLElement => { const el = document.createElement("div"); el.innerHTML = renderBibliographyTabHtml(d, query); return el; };
const keysOf = (group: Element | null): string[] => [...(group?.querySelectorAll(".cite-key") ?? [])].map((k) => k.textContent ?? "");

describe("renderBibliographyTabHtml", () => {
  const view = render();

  it("groups the rows into Missing, Cited and Unused with their counts", () => {
    expect([...view.querySelectorAll(".bib-group-head")].map((h) => h.textContent)).toEqual(["Missing1", "Cited2", "Unused1"]);
    expect(keysOf(view.querySelector(".bib-missing"))).toEqual(["missing99"]);
    expect(keysOf(view.querySelector(".bib-cited"))).toEqual(["knuth84", "vaswani2017"]);
    expect(keysOf(view.querySelector(".bib-unused"))).toEqual(["unused01"]);
  });

  it("shows the text, the source tag and the citation count of a row", () => {
    const vaswani = view.querySelector('.bib-row[data-key="vaswani2017"]')!;
    expect(vaswani.querySelector(".cite-text")?.textContent).toBe("Attention is all you need · Vaswani et al. · 2017");
    expect(vaswani.querySelector(".cite-source")?.textContent).toBe("library");
    expect(vaswani.querySelector(".cite-uses")?.textContent).toBe("cited 3×");
    expect(view.querySelector('.bib-row[data-key="knuth84"] .cite-source')?.textContent).toBe("refs.bib");
  });

  it("offers only the actions that apply", () => {
    const titles = (key: string): string[] => [...view.querySelectorAll(`.bib-row[data-key="${key}"] .bib-actions button`)].map((b) => b.getAttribute("title") ?? "");
    expect(titles("vaswani2017")).toEqual(["Copy cite", "Copy BibTeX", "Go to citation", "Go to entry"]);
    expect(titles("missing99")).toEqual(["Copy cite", "Go to citation"]);
    expect(titles("unused01")).toEqual(["Copy cite", "Copy BibTeX", "Go to entry"]);
  });

  it("filters by key, title, author or year and hides the empty groups", () => {
    expect(filterBibEntries(detail.bibEntries, "vaswani 2017").map((e) => e.key)).toEqual(["vaswani2017"]);
    expect(filterBibEntries(detail.bibEntries, "literate").map((e) => e.key)).toEqual(["knuth84"]);
    const filtered = render("never");
    expect(filtered.querySelectorAll(".bib-group")).toHaveLength(1);
    expect((filtered.querySelector(".bib-search") as HTMLInputElement).value).toBe("never");
  });

  it("says so when there is nothing at all", () => {
    expect(render("", { ...detail, bibEntries: [] }).querySelector(".bib-results")?.textContent).toBe("No citations or bibliography entries yet.");
  });
});
