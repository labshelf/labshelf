// Tests the banner status of a build root: a build that could not run wins until a later build clears it, then the recorded build state, then success.
import { RootStatuses } from "../../../src/writing/preview/rootStatuses";

describe("root statuses", () => {
  const stale = { statusOf: jest.fn(() => ({ stale: true, builtAt: 5 })) };
  const setup = (state?: { state: "building" | "failed"; errors: number }) => new RootStatuses({ stateOf: () => state }, stale);

  it("records nothing while no build failed or runs, and reads the root as succeeded", () => {
    const statuses = setup();
    expect(statuses.recorded("/p", "main.tex")).toBeUndefined();
    expect(statuses.of("/p", "main.tex")).toEqual({ state: "succeeded", errors: 0, extra: { stale: true, builtAt: 5 } });
  });

  it("records a running or failed build with the staleness of its sources", () => {
    expect(setup({ state: "failed", errors: 2 }).of("/p", "main.tex")).toEqual({ state: "failed", errors: 2, extra: { stale: true, builtAt: 5 } });
  });

  it("records a build that could not run for the whole project until it is cleared", () => {
    const statuses = setup({ state: "building", errors: 0 });
    statuses.couldNotBuild("/p", "LaTeX is not installed.");
    expect(statuses.recorded("/p", "other.tex")).toEqual({ state: "failed", errors: 0, extra: { detail: "LaTeX is not installed." } });
    expect(statuses.recorded("/q", "main.tex")?.state).toBe("building");
    statuses.clear("/p");
    expect(statuses.recorded("/p", "main.tex")?.state).toBe("building");
  });
});
