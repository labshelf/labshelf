// Tests the generated page marks package: the wrappers it puts around the poster classes' block commands.
import { createPageMarksPackage } from "../../src/latex/pageMarks.js";

describe("createPageMarksPackage", () => {
  const sty = createPageMarksPackage();

  // A blank line in a block's body is a \par, which a wrapper defined without \long refuses: the build failed with
  // "Paragraph ended before \\block was complete".
  it.each(["block", "tcb@poster@box"])("A3t defines the %s wrapper as \\long, so a block's body may hold a blank line", (name) => {
    const definition = `\\expandafter\\def\\csname\\string\\${name}\\endcsname[#1]#2#3{`;
    const before = sty.split(definition).slice(0, -1);
    expect(before).toHaveLength(1);
    expect(before[0]!.endsWith("\\long")).toBe(true);
  });
});
