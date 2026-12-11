/** @jest-environment jsdom */
// The form controls of the HTML deck shell's panels (fields.ts): where the focus goes when Enter commits a field.
import { lastChange, press, stage } from "./shellHarness";
import { control, openPanel, openSectioned } from "./posterSettingsHarness";

describe("Enter in a panel field", () => {
  it("commits the field and gives the focus to the stage, so the shell's shortcuts work without a click", async () => {
    const onChange = await openSectioned();
    openPanel();
    const field = control("Section margin") as HTMLInputElement;
    field.focus();
    expect(document.activeElement).toBe(field);
    field.value = "3.0";
    // A browser fires change when a changed field loses the focus; jsdom does not, so the test gives it on the blur.
    field.addEventListener("blur", () => field.dispatchEvent(new Event("change", { bubbles: true })), { once: true });
    press("Enter", {}, field);
    expect(lastChange(onChange).label).toBe("Change margins");
    expect(document.activeElement).toBe(stage());
  });

  it("another key leaves the focus in the field", async () => {
    await openSectioned();
    openPanel();
    const field = control("Section margin") as HTMLInputElement;
    field.focus();
    press("3", {}, field);
    expect(document.activeElement).toBe(field);
  });
});
