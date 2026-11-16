/**
 * @jest-environment jsdom
 */
// Tests that the project menu offers sharing only with a sharing host and for a normal, working row, and Build now and Open build log for a working project.
import { fakeHost } from "../../../collab/dom/fakeHost";
import { createProjectMenuEntries } from "../../../../src/writing/allProjects/dom/projectActions";
import type { ProjectRow } from "../../../../src/writing/allProjects";

const row = (extra: Partial<ProjectRow> = {}): ProjectRow => ({ id: "p1", title: "Thesis", place: "projects", ...extra } as ProjectRow);
const labels = (r: ProjectRow, sharing?: ReturnType<typeof fakeHost>): string[] =>
  createProjectMenuEntries(r, { rows: [r], commands: [], post: jest.fn(), sharing }).flatMap((e) => (e === "separator" ? [] : [e.label]));

describe("project menu sharing", () => {
  it("adds sharing entries before Archive only with a sharing host", () => {
    const without = labels(row());
    const withHost = labels(row(), fakeHost());
    expect(withHost.length).toBeGreaterThan(without.length);
    expect(withHost.indexOf("Archive")).toBeGreaterThan(without.indexOf("Duplicate…") + 1);
  });

  it("adds none for broken, archived or trashed rows", () => {
    for (const r of [row({ broken: "missing" }), row({ place: "archived" }), row({ place: "trash" })]) {
      expect(labels(r, fakeHost())).toEqual(labels(r));
    }
  });
});

describe("project menu build entries", () => {
  const entries = (r: ProjectRow) => createProjectMenuEntries(r, { rows: [r], commands: [], post: jest.fn(), sharing: undefined });

  it("groups Build now and Open build log after Move to folder for a working project", () => {
    const all = entries(row());
    const move = all.findIndex((e) => e !== "separator" && e.label === "Move to folder…");
    expect(all.slice(move + 1, move + 4).map((e) => (e === "separator" ? "-" : e.label))).toEqual(["-", "Build now", "Open build log"]);
  });

  it("posts build and openLog with the project id", () => {
    const post = jest.fn();
    for (const e of createProjectMenuEntries(row(), { rows: [], commands: [], post })) {
      if (e !== "separator" && (e.label === "Build now" || e.label === "Open build log")) e.onSelect?.();
    }
    expect(post.mock.calls).toEqual([[{ type: "build", id: "p1" }], [{ type: "openLog", id: "p1" }]]);
  });

  it("leaves them out of broken, archived and trashed rows", () => {
    for (const r of [row({ broken: "missing" }), row({ place: "archived" }), row({ place: "trash" })]) {
      expect(entries(r).some((e) => e !== "separator" && e.label === "Build now")).toBe(false);
    }
  });
});
