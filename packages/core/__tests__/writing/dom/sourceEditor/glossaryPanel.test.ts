/** @jest-environment jsdom */
// Pins the project Glossary panel: own entries and suggestion groups with their counts, Adopt / Hide / Edit / Add / Remove calling the
// host with the right ids, the source paper link, the edited and stale markers of adopted entries, and read-only without actions.
import { mountGlossaryPanel } from "../../../../src/writing/dom/sourceEditor/glossaryPanel";
import type { GlossaryView } from "../../../../src/glossary/inherit/compose";
import type { GlossaryTerm } from "../../../../src/glossary/entry";

const term = (fields: Partial<GlossaryTerm> & Pick<GlossaryTerm, "id" | "term">): GlossaryTerm => ({ definition: "", extra: {}, ...fields });

const LOSS = term({ id: "own-loss", term: "loss", symbol: "L", definition: "What training minimizes." });
const ADOPTED = term({
  id: "own-lr", term: "learning rate", symbol: "\\eta", definition: "Our step size.", origin: "auto", overridden: ["definition"],
  source: { paperId: "p1", termId: "p1-lr", extra: {} },
});
const MOMENTUM_P1 = term({ id: "p1-m", term: "momentum", symbol: "\\beta", definition: "Decay of the running average.", origin: "auto" });
const MOMENTUM_P2 = term({ id: "p2-m", term: "momentum", symbol: "\\beta", definition: "Averaging factor.", origin: "ai" });
const MOMENTUM_P3 = term({ id: "p3-m", term: "Momentum", symbol: "\\mu", definition: "Heavy-ball coefficient." });

function sampleView(live = true): GlossaryView {
  return {
    own: [{ entry: LOSS, live: false }, { entry: ADOPTED, live }],
    suggestions: [{
      key: "momentum", label: "momentum",
      sources: [
        { sourceId: "p1", label: "Paper One", entry: MOMENTUM_P1 },
        { sourceId: "p3", label: "Paper Three", entry: MOMENTUM_P3 },
        { sourceId: "p2", label: "Paper Two", entry: MOMENTUM_P2 },
      ],
      symbols: [{ symbol: "\\beta", count: 2 }, { symbol: "\\mu", count: 1 }],
    }],
  };
}

function setup() {
  const calls: unknown[][] = [];
  const record = (name: string) => (...args: unknown[]) => { calls.push([name, ...args]); };
  const host = document.body.appendChild(document.createElement("div"));
  const panel = mountGlossaryPanel(host, {
    adopt: record("adopt"), hide: record("hide"), edit: record("edit"), add: record("add"), remove: record("remove"), openPaper: record("openPaper"),
  });
  return { host, panel, calls };
}

const buttonByText = (root: ParentNode, text: string): HTMLButtonElement => {
  const found = [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
};
const ownRow = (host: HTMLElement, name: string): HTMLElement => {
  const row = [...host.querySelectorAll<HTMLElement>(".gl-term")].find((item) => item.querySelector(".gl-term-name")?.textContent === name);
  if (!row) throw new Error(`no row ${name}`);
  return row;
};
const dialogForm = (): HTMLFormElement => {
  const form = document.querySelector<HTMLFormElement>("form.gl-dialog");
  if (!form) throw new Error("no dialog");
  return form;
};
const submit = (form: HTMLFormElement): void => { form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })); };

afterEach(() => { document.body.replaceChildren(); });

describe("project glossary panel", () => {
  test("lists own entries and suggestion groups with their counts", () => {
    const { host, panel } = setup();
    panel.update(sampleView());
    const sections = [...host.querySelectorAll("h3")].map((heading) => heading.textContent);
    expect(sections).toEqual(["Your notation", "Suggestions from papers"]);
    expect([...host.querySelectorAll(".gl-term-name")].map((name) => name.textContent)).toEqual(["loss", "learning rate"]);
    expect(host.querySelector(".gl-sug-label")?.textContent).toBe("momentum — \\beta in 2 papers, \\mu in 1");
    expect([...ownRow(host, "learning rate").querySelectorAll(".gl-badge")].map((badge) => badge.textContent)).toContain("Auto");
    expect([...ownRow(host, "loss").querySelectorAll(".gl-badge")].map((badge) => badge.textContent)).toContain("Yours");
  });

  test("Adopt takes the most common symbol's entry, Adopt this a chosen paper's, and Hide passes the group key and label", () => {
    const { host, panel, calls } = setup();
    panel.update(sampleView());
    const group = host.querySelector<HTMLElement>(".gl-sug")!;
    buttonByText(group, "Adopt").click();
    const paperThree = [...group.querySelectorAll<HTMLElement>(".gl-sug-source")].find((item) => item.textContent?.includes("Paper Three"))!;
    buttonByText(paperThree, "Adopt this").click();
    buttonByText(group, "Hide").click();
    expect(calls).toEqual([["adopt", "p1", "p1-m"], ["adopt", "p3", "p3-m"], ["hide", "momentum", "momentum"]]);
  });

  test("Edit sends only the changed fields, Add sends the new term, and Remove asks for a second click", () => {
    const { host, panel, calls } = setup();
    panel.update(sampleView());
    buttonByText(ownRow(host, "learning rate"), "Edit").click();
    const edit = dialogForm();
    (edit.querySelector("[name=definition]") as HTMLTextAreaElement).value = "The optimizer's step size.";
    submit(edit);
    expect(calls).toEqual([["edit", "own-lr", { definition: "The optimizer's step size." }]]);
    expect(document.querySelector("form.gl-dialog")).toBeNull();

    buttonByText(host, "Add term").click();
    const add = dialogForm();
    (add.querySelector("[name=term]") as HTMLInputElement).value = "batch size";
    (add.querySelector("[name=symbol]") as HTMLInputElement).value = "B";
    (add.querySelector("[name=definition]") as HTMLTextAreaElement).value = "Examples per step.";
    submit(add);
    expect(calls[1]).toEqual(["add", { term: "batch size", definition: "Examples per step.", symbol: "B" }]);

    buttonByText(ownRow(host, "loss"), "Remove").click();
    expect(calls).toHaveLength(2);
    expect(ownRow(host, "loss").textContent).toContain("Click again to remove");
    buttonByText(ownRow(host, "loss"), "Remove").click();
    expect(calls[2]).toEqual(["remove", "own-loss"]);
  });

  test("an adopted entry links its source paper and shows edited, and a stale marker when its source entry is gone", () => {
    const { host, panel, calls } = setup();
    panel.update(sampleView());
    const row = ownRow(host, "learning rate");
    const link = row.querySelector<HTMLElement>(".gl-src-link")!;
    expect(row.querySelector(".gl-src")?.textContent).toContain("from Paper One");
    expect(row.querySelector(".gl-edited")?.textContent).toBe("edited");
    expect(ownRow(host, "loss").querySelector(".gl-edited")).toBeNull();
    expect(row.querySelector(".gl-stale")).toBeNull();
    link.click();
    expect(calls).toEqual([["openPaper", "p1"]]);

    panel.update(sampleView(false));
    expect(ownRow(host, "learning rate").querySelector(".gl-stale")?.textContent).toMatch(/source/i);
  });

  test("read-only shows the reason and no actions", () => {
    const { host, panel } = setup();
    panel.update(sampleView(), "This glossary was written by a newer LabShelf.");
    expect(host.querySelector("[role=status]")?.textContent).toBe("This glossary was written by a newer LabShelf.");
    expect(host.querySelectorAll("button")).toHaveLength(0);
    expect(host.querySelectorAll(".gl-term")).toHaveLength(2);
    panel.update(sampleView());
    expect(host.querySelectorAll("button").length).toBeGreaterThan(0);
  });

  test("an update keeps an expanded group open and destroy empties the host", () => {
    const { host, panel } = setup();
    panel.update(sampleView());
    host.querySelector<HTMLDetailsElement>(".gl-sug-more")!.open = true;
    host.querySelector(".gl-sug-more")!.dispatchEvent(new Event("toggle"));
    panel.update(sampleView());
    expect(host.querySelector<HTMLDetailsElement>(".gl-sug-more")!.open).toBe(true);
    panel.destroy();
    expect(host.childElementCount).toBe(0);
  });
});
