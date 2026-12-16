/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
// Pins the Bring notes dialog: which notes start checked, which can never be checked, choosing a place, and what is applied.
import type { BringCandidate } from "../../../src/sources/viewer/protocol";
import { mountViewer } from "./viewerHarness";

const at = (start: number) => ({ path: "PFR/Main.lean", lines: { start, end: start + 1 } });
const candidate = (noteId: string, group: BringCandidate["group"], over: Partial<BringCandidate> = {}): BringCandidate =>
  ({ noteId, group, body: `Note ${noteId}`, from: at(1), to: at(5), candidates: [], oldText: `old ${noteId}`, newText: `new ${noteId}`, preselected: false, alreadyBrought: false, ...over });

let h: ReturnType<typeof mountViewer>;
beforeEach(() => {
  h = mountViewer();
  h.source();
  h.query(".sv-bring-open").focus();
  h.query(".sv-bring-open").click();
  h.query(".ls-menu [role=menuitem]").click();
});
afterEach(() => { h.viewer.dispose(); document.body.innerHTML = ""; });

const plan = (candidates: BringCandidate[], searchedAll = true): void =>
  h.receive({ type: "bring.plan.result", requestId: h.last("bring.plan").requestId, fromId: "s0", candidates, searchedAll });
const box = (id: string): HTMLInputElement => h.query(`.sv-bring-row[data-note=${id}] input[type=checkbox]`);
const apply = (): HTMLButtonElement => h.query(".sv-bring-apply");

it("groups the notes, shows both texts and checks only the preselected ones", () => {
  expect(h.last("bring.plan").fromId).toBe("s0");
  plan([candidate("e", "exact", { preselected: true }), candidate("m", "moved"), candidate("c", "changed"), candidate("b", "exact", { preselected: true, alreadyBrought: true })]);
  expect([...document.querySelectorAll(".sv-bring-group h3")].map((el) => el.textContent)).toEqual(["Exact (2)", "Moved (1)", "Changed (1)"]);
  expect([box("e").checked, box("m").checked, box("c").checked, box("b").checked]).toEqual([true, false, false, false]);
  expect(box("b").disabled).toBe(true);
  expect(h.query(".sv-bring-row[data-note=b]").textContent).toContain("Already brought");
  expect([...document.querySelectorAll(".sv-bring-row[data-note=c] pre")].map((el) => el.textContent)).toEqual(["old c", "new c"]);
  expect(apply().textContent).toBe("Bring 1 note");
  expect(document.querySelector(".sv-bring-partial")).toBeNull();
});

it("never offers a lost or unverified note, even when the host preselects it", () => {
  plan([candidate("l", "lost", { preselected: true }), candidate("u", "unverified", { preselected: true })], false);
  expect(box("l").disabled && box("u").disabled).toBe(true);
  expect(box("l").checked || box("u").checked).toBe(false);
  expect(apply().disabled).toBe(true);
  expect(h.query(".sv-bring-partial").textContent).toContain("Not every file");
  expect(document.querySelector("[data-group=unverified] h3")?.textContent).toBe("Text differs (1)");
});

it("brings an ambiguous note only to the place the user chose", () => {
  plan([candidate("a", "ambiguous", { preselected: true, candidates: [at(5), at(9)] })]);
  expect(box("a").disabled).toBe(true);
  expect(apply().disabled).toBe(true);
  document.querySelectorAll<HTMLInputElement>(".sv-bring-places input")[1]!.click();
  expect(box("a").checked).toBe(true);
  apply().click();
  expect(h.last("bring.apply")).toMatchObject({ fromId: "s0", notes: [{ noteId: "a", to: at(9) }] });
  h.receive({ type: "failed", requestId: h.last("bring.apply").requestId, error: "Disk full." });
  expect(h.query(".sv-bring").textContent).toContain("Disk full.");
  apply().click();
  h.receive({ type: "done", requestId: h.last("bring.apply").requestId });
  expect(document.querySelector(".sv-bring")).toBeNull();
  expect(h.query(".sv-head-status").textContent).toBe("1 note brought.");
  expect(document.activeElement).toBe(h.query(".sv-bring-open"));
});

it("ignores a plan that arrives after the dialog was closed", () => {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(document.querySelector(".sv-bring")).toBeNull();
  expect(() => plan([candidate("e", "exact")])).not.toThrow();
});
