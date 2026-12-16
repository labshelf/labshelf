// Pins the stored form of a LaTeX engine's working set: what is read back is what was written, and a damaged body reads as nothing.
import { decodeWorkingSet, encodeWorkingSet } from "../../../src/runtimes/latex/workingSet";

it("reads back the lookups and the files", () => {
  const set = { resolutions: [["amsmath.sty", "/texmf/é"]], files: new Uint8Array([1, 2, 3]) };
  expect(decodeWorkingSet(encodeWorkingSet(set))).toEqual(set);
});

it("answers undefined for a body cut short or holding no list", () => {
  const body = encodeWorkingSet({ resolutions: [["a", "b"]], files: new Uint8Array(0) });
  expect(decodeWorkingSet(body.slice(0, 2))).toBeUndefined();
  expect(decodeWorkingSet(body.slice(0, 8))).toBeUndefined();
  expect(decodeWorkingSet(new Uint8Array([2, 0, 0, 0, 0x7b, 0x7d]))).toBeUndefined();
});
