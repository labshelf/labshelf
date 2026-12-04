// Tests where a block's floating button stands: centred on the block's first line, so the pointer reaches it without crossing the next line.
import { buttonTop } from "../../../../src/writing/dom/sourceEditor/blockButton";

describe("buttonTop", () => {
  it("centres the button on the first line, within the line's box", () => {
    const top = buttonTop({ top: 189, bottom: 204 }, 13);
    expect(top).toBe(190);
    expect(top + 13).toBeLessThanOrEqual(204);
  });

  it("keeps a button taller than the line centred on it, not hanging under it", () => {
    expect(buttonTop({ top: 189, bottom: 204 }, 21)).toBe(186);
  });

  it("never goes above the window's edge", () => {
    expect(buttonTop({ top: -30, bottom: -15 }, 20)).toBe(4);
  });
});
