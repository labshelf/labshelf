/** @jest-environment jsdom */
import { showToast } from "../../../../src/ui/dom/widgets/toast";

const toasts = (): Element[] => [...document.querySelectorAll(".ls-toast")];

describe("showToast", () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.runOnlyPendingTimers(); jest.useRealTimers(); for (const t of toasts()) t.remove(); });

  it("an identical toast replaces the one on screen instead of stacking", () => {
    showToast("Could not insert the figure.", "error");
    showToast("Could not insert the figure.", "error");
    showToast("Could not insert the figure.", "error");
    expect(toasts()).toHaveLength(1);
    showToast("Another message", "error");
    expect(toasts()).toHaveLength(2);
  });

  it("an error toast times out, later than an info one", () => {
    showToast("Saved", "info");
    showToast("Failed", "error");
    jest.advanceTimersByTime(5000);
    expect(toasts().map((t) => t.textContent)).toEqual(["Failed"]);
    jest.advanceTimersByTime(15000);
    expect(toasts()).toHaveLength(0);
  });

  it("an action button runs its action and dismisses the toast", () => {
    const run = jest.fn();
    showToast("Share this deck first.", "info", { label: "Share now", run });
    const button = [...document.querySelectorAll<HTMLButtonElement>(".ls-toast button")].find((b) => b.textContent === "Share now");
    expect(button).toBeDefined();
    button!.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts()).toHaveLength(0);
  });
});
