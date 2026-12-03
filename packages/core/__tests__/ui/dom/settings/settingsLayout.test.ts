/** @jest-environment jsdom */
import {
  renderInlineCode, renderNumberField, renderPickField, setRowDisabled, renderSettingRow, renderSettingsPage, renderSettingsSection, renderSwitch, renderTextField,
} from "../../../../src/ui/dom/settings.js";

describe("settings layout", () => {
  it("frames the sections under the brand, the title and the aside", () => {
    const aside = document.createElement("span");
    const page = renderSettingsPage({ title: "LabShelf Settings", aside }, renderSettingsSection({ title: "Library" }));
    expect(page.querySelector(".settings-head .ls-brand svg")).not.toBeNull();
    expect(page.querySelector("h1")?.textContent).toBe("LabShelf Settings");
    expect(page.querySelector(".settings-head")?.contains(aside)).toBe(true);
    expect(page.querySelector("section h2")?.textContent).toBe("Library");
  });

  it("renders descriptions as text, never as markup, and nodes as given", () => {
    const section = renderSettingsSection({ title: "T", description: ["Use ", renderInlineCode("<b>x</b>"), " <i>here</i>"] });
    const desc = section.querySelector(".settings-desc")!;
    expect(desc.querySelector("code")?.textContent).toBe("<b>x</b>");
    expect(desc.querySelector("b")).toBeNull();
    expect(desc.querySelector("i")).toBeNull();
    expect(desc.textContent).toBe("Use <b>x</b> <i>here</i>");
  });

  it("omits the description paragraph when there is none", () => {
    expect(renderSettingsSection({ title: "T" }).querySelector(".settings-desc")).toBeNull();
  });

  it("puts a row's label and description at the left, its control at the right, and ties the label to the control id", () => {
    const field = renderNumberField({ id: "n", min: 0, max: 5, step: 1, width: "sm" });
    const row = renderSettingRow({ label: "Interval", labelFor: "n", description: "Minutes." }, field.element);
    expect(row.className).toBe("setting setting-inline");
    expect([...row.children].map((c) => c.className)).toEqual(["setting-text", "setting-control"]);
    expect(row.querySelector(".setting-text label")?.getAttribute("for")).toBe("n");
    expect(row.querySelector(".setting-desc")?.textContent).toBe("Minutes.");
    expect(row.querySelector(".setting-control")?.firstElementChild).toBe(field.element);
  });

  it("puts a wide control under its label, with nodes beside the label and under the description", () => {
    const reset = document.createElement("button");
    const status = document.createElement("p");
    const row = renderSettingRow({ label: "Path", stacked: true, head: [reset], after: [status] }, document.createElement("input"));
    expect(row.className).toBe("setting setting-stacked");
    expect(row.querySelector(".setting-head")?.lastElementChild).toBe(reset);
    expect(row.querySelector(".setting-text")?.lastElementChild).toBe(status);
  });

  it("builds a switch that reports its new value on click", () => {
    const seen: boolean[] = [];
    const control = renderSwitch("s", (checked) => seen.push(checked));
    expect(control.getAttribute("role")).toBe("switch");
    control.click();
    expect(seen).toEqual([true]);
  });

  it("dims and restores a row", () => {
    const row = renderSettingRow({ label: "L" }, renderTextField({ id: "t", type: "email", placeholder: "you@example.com" }).element);
    setRowDisabled(row, true);
    expect(row.classList.contains("disabled")).toBe(true);
    setRowDisabled(row, false);
    expect(row.classList.contains("disabled")).toBe(false);
  });

  it("builds a select with the given options and lets the code set its value", () => {
    const field = renderPickField({ id: "s", options: [{ value: "a", label: "Alpha <x>" }, { value: "b", label: "Beta" }], width: "md" });
    field.control.value = "b";
    expect(field.control.value).toBe("b");
    expect([...field.control.options].map((o) => o.textContent)).toEqual(["Alpha <x>", "Beta"]);
    expect(field.control.classList.contains("setting-input-md")).toBe(true);
  });

  it("builds number and text inputs with their attributes", () => {
    const n = renderNumberField({ id: "n", min: 0, max: 240, step: 1 });
    expect(n.control).toMatchObject({ type: "number", min: "0", max: "240", step: "1" });
    const t = renderTextField({ id: "u", type: "url", placeholder: "https://host.example" });
    expect(t.control).toMatchObject({ type: "url", placeholder: "https://host.example" });
  });
});
