// A method switch over an equation source: unavailable while off, the source's own answer while on.
import { gateEquationSource, type EquationSource } from "../../src/equations/extractor.js";
import type { EquationRequest } from "../../src/reader/hostPorts.js";

const request = { paperId: "p", pageNumber: 1, rect: { x0: 0, x1: 1, yTop: 1, yBottom: 0 }, text: "", png: new Uint8Array() } as EquationRequest;

describe("gateEquationSource", () => {
  it("is unavailable while the switch is off and asks the source only while on", async () => {
    const asked = jest.fn(async () => true);
    const source: EquationSource = { id: "pix2tex", available: asked, read: async () => ({ latex: "x" }) };
    let on = false;
    const gated = gateEquationSource(source, async () => on);
    expect(gated.id).toBe("pix2tex");
    expect(await gated.available(request)).toBe(false);
    expect(asked).not.toHaveBeenCalled();
    on = true;
    expect(await gated.available(request)).toBe(true);
    expect(await gated.read(request, () => {})).toEqual({ latex: "x" });
  });
});
