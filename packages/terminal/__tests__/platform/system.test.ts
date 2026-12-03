/** Verifies the PDF viewer setting is split into words the way a shell would, so quoted paths with spaces survive. */
import { splitCommandLine } from "../../src/platform/system";

describe("splitCommandLine", () => {
  it("splits on runs of whitespace", () => {
    expect(splitCommandLine("  zathura   --page={page} ")).toEqual(["zathura", "--page={page}"]);
  });

  it("keeps a double-quoted Windows path with spaces as one word, backslashes intact", () => {
    expect(splitCommandLine('"C:\\Program Files\\SumatraPDF\\SumatraPDF.exe" -page {page}'))
      .toEqual(["C:\\Program Files\\SumatraPDF\\SumatraPDF.exe", "-page", "{page}"]);
  });

  it("keeps a single-quoted path with spaces as one word", () => {
    expect(splitCommandLine("'/Applications/PDF Expert.app/Contents/MacOS/PDF Expert' {page}"))
      .toEqual(["/Applications/PDF Expert.app/Contents/MacOS/PDF Expert", "{page}"]);
  });

  it("joins a quoted part to the text around it and keeps an empty quoted word", () => {
    expect(splitCommandLine('viewer --title="My paper" ""')).toEqual(["viewer", "--title=My paper", ""]);
  });
});
