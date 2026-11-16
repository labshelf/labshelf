// Tests the tab list of the All projects detail pane and the Bibliography count badge.
import { deriveProjectPaneTabs } from "../../../../../../src/writing/allProjects/dom/projectDetailTabs";
import { detail } from "../fixtures";

describe("deriveProjectPaneTabs", () => {
  it("offers Overview and Bibliography, badged with the cited keys found or not", () => {
    expect(deriveProjectPaneTabs(detail)).toEqual([
      { id: "overview", label: "Overview" },
      { id: "bibliography", label: "Bibliography", badge: "3" },
    ]);
  });

  it("leaves the badge off before the detail arrives or when nothing is cited", () => {
    expect(deriveProjectPaneTabs(undefined).every((t) => t.badge === undefined)).toBe(true);
    expect(deriveProjectPaneTabs({ ...detail, bibEntries: detail.bibEntries.filter((e) => e.status === "unused") })[1]).toEqual({ id: "bibliography", label: "Bibliography" });
  });
});
