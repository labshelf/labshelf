/** Verifies parseBibFileField on the Zotero, Mendeley and plain forms of the BibTeX `file` field. */
import { parseBibFileField } from "../../../src/migration/bibtex/fileField";

describe("parseBibFileField", () => {
  it("1.2b reads a Zotero title:path:mime record", () => {
    expect(parseBibFileField("Full Text PDF:files/12/a.pdf:application/pdf")).toEqual([
      { title: "Full Text PDF", sourcePath: "files/12/a.pdf", mime: "application/pdf" },
    ]);
  });

  it("1.2b reads two records separated by ;", () => {
    expect(parseBibFileField("Test1:files/47/test2.pdf:application/pdf;Test2:files/46/test2-min.pdf:application/pdf")).toEqual([
      { title: "Test1", sourcePath: "files/47/test2.pdf", mime: "application/pdf" },
      { title: "Test2", sourcePath: "files/46/test2-min.pdf", mime: "application/pdf" },
    ]);
  });

  it("1.2b unescapes a Windows path whose colon and backslashes are escaped", () => {
    expect(parseBibFileField("Test:E\\:\\\\some\\\\random\\\\folder\\\\test2.pdf:application/pdf")).toEqual([
      { title: "Test", sourcePath: "E:\\some\\random\\folder\\test2.pdf", mime: "application/pdf" },
    ]);
  });

  it("1.2b reads Mendeley's :C$\\backslash$:/x/y.pdf:pdf as the path C:/x/y.pdf", () => {
    expect(parseBibFileField(":C$\\backslash$:/x/y.pdf:pdf")).toEqual([
      { title: "", sourcePath: "C:/x/y.pdf", mime: "application/pdf" },
    ]);
  });

  it("1.2b restores the leading slash Mendeley drops and ignores the empty :: record", () => {
    expect(parseBibFileField(":Users/x/a.pdf:pdf;::")).toEqual([
      { title: "", sourcePath: "/Users/x/a.pdf", mime: "application/pdf" },
    ]);
    expect(parseBibFileField(":home/x/b.pdf:pdf")).toEqual([{ title: "", sourcePath: "/home/x/b.pdf", mime: "application/pdf" }]);
    expect(parseBibFileField(":Volumes/disk/c.pdf:pdf")).toEqual([{ title: "", sourcePath: "/Volumes/disk/c.pdf", mime: "application/pdf" }]);
  });

  it("1.2b reads a plain path as one part with an empty title", () => {
    expect(parseBibFileField("/home/me/paper.pdf")).toEqual([
      { title: "", sourcePath: "/home/me/paper.pdf", mime: "application/pdf" },
    ]);
  });

  it("1.2b reads path:type when the second part is a type name", () => {
    expect(parseBibFileField("papers/a.pdf:pdf")).toEqual([{ title: "", sourcePath: "papers/a.pdf", mime: "application/pdf" }]);
    expect(parseBibFileField("papers/a.pdf:application/pdf")).toEqual([{ title: "", sourcePath: "papers/a.pdf", mime: "application/pdf" }]);
  });

  it("1.2b reads title:path when the second part is not a type name", () => {
    expect(parseBibFileField("Snapshot:/abs/dir/page.html")).toEqual([
      { title: "Snapshot", sourcePath: "/abs/dir/page.html", mime: "text/html" },
    ]);
  });

  it("1.2b joins the middle parts of a record with three or more parts by :", () => {
    expect(parseBibFileField("Title:C:/dir/a.pdf:application/pdf")).toEqual([
      { title: "Title", sourcePath: "C:/dir/a.pdf", mime: "application/pdf" },
    ]);
  });

  it("1.2b uses a type that contains / as the mime, and falls back to the extension", () => {
    expect(parseBibFileField("Snap:files/3/index.html:text/html")[0]?.mime).toBe("text/html");
    expect(parseBibFileField("Book:files/4/b.epub:epub")[0]?.mime).toBe("application/epub+zip");
    expect(parseBibFileField("/data/page.html")[0]?.mime).toBe("text/html");
    expect(parseBibFileField("/data/book.epub")[0]?.mime).toBe("application/epub+zip");
    expect(parseBibFileField("/data/blob.xyz")[0]?.mime).toBe("application/octet-stream");
  });

  it("1.2b restores _ and ~ from Mendeley's {\\_} and \\~{} escapes", () => {
    expect(parseBibFileField(":Users/x/my{\\_}file.pdf:pdf")[0]?.sourcePath).toBe("/Users/x/my_file.pdf");
    expect(parseBibFileField(":Users/x/my\\_file.pdf:pdf")[0]?.sourcePath).toBe("/Users/x/my_file.pdf");
    expect(parseBibFileField(":Users/x/\\~{}a.pdf:pdf")[0]?.sourcePath).toBe("/Users/x/~a.pdf");
  });

  it("1.2b keeps an escaped ; inside a path", () => {
    expect(parseBibFileField("/data/a\\;b.pdf")).toEqual([{ title: "", sourcePath: "/data/a;b.pdf", mime: "application/pdf" }]);
  });

  it("1.2b gives no attachment for an empty value or empty records", () => {
    expect(parseBibFileField("")).toEqual([]);
    expect(parseBibFileField(";;")).toEqual([]);
    expect(parseBibFileField("::")).toEqual([]);
  });

  it("1.2b drops a record with an empty path", () => {
    expect(parseBibFileField("Title::pdf")).toEqual([]);
  });
});
