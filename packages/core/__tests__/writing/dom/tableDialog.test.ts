/**
 * @jest-environment jsdom
 */
// Tests the Insert Table dialog: data past the grid's limits is not cut without a word.
import { runTableDialog } from "../../../src/writing/dom/tableDialog";

const showToast = jest.fn();
jest.mock("../../../src/ui/dom/index.js", () => ({ ...jest.requireActual("../../../src/ui/dom/index.js"), showToast: (...args: unknown[]) => showToast(...args) }));

describe("runTableDialog", () => {
  it("says how much of a pasted table over 300 rows it kept", () => {
    void runTableDialog();
    const cell = document.querySelector<HTMLInputElement>(".ls-table-dialog-cell")!;
    const pasted = Array.from({ length: 400 }, (_, i) => `${i}\t${i * 2}\t${i * 3}`).join("\n");
    const event = new Event("paste", { cancelable: true }) as Event & { clipboardData: { getData(): string } };
    event.clipboardData = { getData: () => pasted };
    cell.dispatchEvent(event);
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining("The data has 400 rows and 3 columns; a table holds at most 300 rows"), "error");
    expect(document.querySelectorAll("tr").length).toBeGreaterThanOrEqual(300);
  });

  it("ticks First row is a header when pasted cells have a text row over numeric ones", async () => {
    document.body.replaceChildren();
    const result = runTableDialog();
    const paste = (text: string): void => {
      const event = new Event("paste", { cancelable: true }) as Event & { clipboardData: { getData(): string } };
      event.clipboardData = { getData: () => text };
      document.querySelector<HTMLInputElement>(".ls-table-dialog-cell")!.dispatchEvent(event);
    };
    const box = (): HTMLInputElement => document.querySelector<HTMLInputElement>(".ls-table-dialog-header input")!;
    paste("t\ttheta\n0\t1.5\n1\t-1.2e-3");
    expect(box().checked).toBe(true);
    paste("1\t2\n3\t4");
    expect(box().checked).toBe(false);
    document.querySelector<HTMLButtonElement>(".ls-btn-primary")!.click();
    expect((await result)?.header).toBe(false);
  });
});
