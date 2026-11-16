/**
 * @jest-environment jsdom
 */
// Tests the Overview tab of the All projects detail pane: Needs attention, Submission and Outline.
import { renderOverviewTabHtml } from "../../../../../../src/writing/allProjects/dom/projectDetailTabs";
import type { ProjectPaneContent, ProjectRow } from "../../../../../../src/writing/allProjects/index";
import { NOW, detail, row } from "../fixtures";

const render = (d: ProjectPaneContent, r: ProjectRow = row): HTMLElement => {
  const el = document.createElement("div");
  el.innerHTML = renderOverviewTabHtml(r, d, {}, NOW);
  return el;
};
const withPages = (counted: number, limit: number): ProjectPaneContent => ({ ...detail, limits: { countUpTo: "end", pages: { counted, limit } } });
const calm: ProjectPaneContent = {
  ...detail, build: { state: "ok", warnings: 0, errors: 0 }, bibEntries: detail.bibEntries.filter((e) => e.status !== "missing"),
};
const farRow: ProjectRow = { ...row, target: { venue: "ICLR 2027", deadline: "2027-06-01" } };

describe("Needs attention", () => {
  const items = (el: HTMLElement): string[] => [...el.querySelectorAll(".attention-item")].map((i) => i.textContent ?? "");

  it("lists the warnings with the first problem and its place, the missing keys and the near deadline", () => {
    const view = render(detail, { ...row, target: { venue: "ICLR 2027", deadline: "2026-10-27" } });
    const list = items(view);
    expect(list[0]).toContain("2 warnings · Overfull hbox");
    expect(list[0]).toContain("main.tex:12");
    expect(list[1]).toBe("1 cited key not found");
    expect(list[2]).toContain("ICLR 2027 · due in 10 days");
    expect(items(render(detail)).some((t) => t.includes("due in"))).toBe(false);
    const place = view.querySelector<HTMLElement>(".attention-item [data-action=openAt]")!;
    expect([place.dataset["file"], place.dataset["line"]]).toEqual(["main.tex", "11"]);
    expect(view.querySelector(".attention-item [data-action=openLog]")).not.toBeNull();
    expect(view.querySelector(".attention-item [data-action=tab][data-tab=bibliography]")).not.toBeNull();
  });

  it("says when a limit is passed", () => {
    expect(items(render(withPages(11, 9), farRow)).some((t) => t === "2 pages over the limit")).toBe(true);
  });

  it("is left out when nothing needs attention", () => {
    expect(render(calm, farRow).querySelector("[data-sec=attention]")).toBeNull();
  });
});

describe("Submission", () => {
  it("shows the venue with an edit button, the counts, the limit sentence and the last version", () => {
    const target = render(detail).querySelector("[data-sec-body=submission]")!;
    expect(target.textContent).toContain("ICLR 2027 · due in 41 days");
    expect(target.querySelector("[data-action=editTarget]")).not.toBeNull();
    expect(target.textContent).toContain("8 / 9");
    expect(target.textContent).toContain("5,120");
    expect(target.textContent).toContain("1 page left · counted up to the references");
    expect(target.textContent).toContain("Last version: v2-submitted · 3 d ago");
  });

  it("marks the limit bar at and past the limit", () => {
    expect(render(detail).querySelector(".ls-limit-bar")?.className).toBe("ls-limit-bar");
    expect(render(withPages(9, 9)).querySelector(".ls-limit-bar")?.classList.contains("at-limit")).toBe(true);
    expect(render(withPages(11, 9)).querySelector(".ls-limit-bar")?.classList.contains("past-limit")).toBe(true);
  });

  it("is a single Set target button without a venue, a deadline or a limit", () => {
    const bare = render({ ...detail, limits: { countUpTo: "end", words: { counted: 5 } }, versions: [] }, { ...row, target: undefined });
    const body = bare.querySelector("[data-sec-body=submission]")!;
    expect(body.children).toHaveLength(1);
    expect(body.querySelector("button[data-action=editTarget]")?.textContent).toBe("Set target");
  });
});

describe("Outline", () => {
  it("nests the headings with their words and opens each at its file and line", () => {
    const rows = [...render(detail).querySelectorAll<HTMLElement>(".outline-row")];
    expect(rows.map((r) => [r.querySelector(".outline-title")?.textContent, r.querySelector(".outline-words")?.textContent, r.style.getPropertyValue("--depth")])).toEqual([
      ["Introduction", "120", "0"], ["Motivation", "40", "1"],
    ]);
    expect([rows[1]!.dataset["file"], rows[1]!.dataset["line"]]).toEqual(["sections/intro.tex", "6"]);
  });

  it("says when there are no sections", () => {
    expect(render({ ...detail, outline: [] }).querySelector("[data-sec-body=outline]")?.textContent).toBe("No sections yet.");
  });
});
