// Which picked files a deck takes as images, and how a file copied into assets/ or figures/ is named.
import { DECK_IMAGE_EXTENSIONS, deckAssetMime, isDeckImageFile, isLatexGraphicsFile, isTypstImageFile, notAnImageMessage, planFolderCopy, safeCopyName, sourceDeckGraphics } from "../../src/decks/index";

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

describe("isDeckImageFile", () => {
  it("B7.1 accepts the image types an HTML deck shows and exports, in any case", () => {
    for (const name of ["a.png", "a.jpg", "a.jpeg", "a.gif", "a.svg", "a.webp", "a.avif", "PHOTO.PNG", "dir/with.dots/plot.v2.JpEg"]) expect(isDeckImageFile(name)).toBe(true);
  });

  it("B7.1 refuses a text file, a file without extension, a hidden file and formats a deck cannot show", () => {
    for (const name of ["notes.txt", "README", ".png", "figure.pdf", "figure.eps", "scan.tiff", "photo.heic", "deck.html", "png", ""]) expect(isDeckImageFile(name)).toBe(false);
  });

  it("B7.1 refuses a MIME type that does not match the extension, and takes an empty one as unknown", () => {
    expect(isDeckImageFile("notes.png", "text/plain")).toBe(false);
    expect(isDeckImageFile("photo.png", "image/jpeg")).toBe(false);
    expect(isDeckImageFile("photo.jpg", "image/jpeg")).toBe(true);
    expect(isDeckImageFile("logo.svg", "IMAGE/SVG+XML; charset=utf-8")).toBe(true);
    expect(isDeckImageFile("photo.png", "")).toBe(true);
    expect(isDeckImageFile("notes.txt", "image/png")).toBe(false);
  });

  it("B7.1 every accepted extension is one the export inlines as an image", () => {
    for (const extension of DECK_IMAGE_EXTENSIONS) expect(deckAssetMime(`a.${extension}`)).toMatch(/^image\//);
    expect([...DECK_IMAGE_EXTENSIONS].sort()).toEqual(["avif", "gif", "jpeg", "jpg", "png", "svg", "webp"]);
  });

  it("B7.1 the refusal names the file without its folders", () => {
    expect(notAnImageMessage("/home/me/notes.txt")).toBe("Not an image: notes.txt");
  });
});

describe("source deck graphics", () => {
  it("B16.2 LaTeX takes png, jpg, jpeg, pdf and eps, and no svg, webp or gif", () => {
    for (const name of ["a.png", "a.JPG", "a.jpeg", "a.pdf", "a.eps"]) expect(isLatexGraphicsFile(name)).toBe(true);
    for (const name of ["a.svg", "a.webp", "a.gif", "a.avif", "a.txt", "a"]) expect(isLatexGraphicsFile(name)).toBe(false);
  });

  it("B16.2 Typst takes its raster and svg images, and no pdf or eps", () => {
    for (const name of ["a.png", "a.jpg", "a.gif", "a.svg", "a.webp"]) expect(isTypstImageFile(name)).toBe(true);
    for (const name of ["a.pdf", "a.eps", "a.txt"]) expect(isTypstImageFile(name)).toBe(false);
  });

  it("B16.2 the rule of a deck file follows its format and says why a file is refused", () => {
    const latex = sourceDeckGraphics("talks/main.tex");
    expect(latex.accepts("plot.pdf")).toBe(true);
    expect(latex.accepts("plot.svg")).toBe(false);
    expect(latex.extensions).toEqual(["png", "jpg", "jpeg", "pdf", "eps"]);
    expect(latex.refusal("/x/plot.svg")).toBe("LaTeX cannot include plot.svg: use PNG, JPG, JPEG, PDF or EPS.");
    const typst = sourceDeckGraphics("talks/main.typ");
    expect(typst.accepts("plot.svg")).toBe(true);
    expect(typst.accepts("plot.pdf")).toBe(false);
    expect(typst.refusal("plot.pdf")).toBe("Typst cannot include plot.pdf: use PNG, JPG, JPEG, GIF, SVG or WEBP.");
  });
});

describe("safeCopyName", () => {
  it("B16.1 keeps a plain name and lower-cases the extension", () => {
    expect(safeCopyName("plot_1-final.png")).toBe("plot_1-final.png");
    expect(safeCopyName("Photo.JPG")).toBe("Photo.jpg");
  });

  it("B16.1 drops folders, spaces, extra dots, accents and characters TeX paths dislike", () => {
    expect(safeCopyName("/Users/me/Pictures/My photo (1).png")).toBe("My-photo-1.png");
    expect(safeCopyName("C:\\figs\\résumé 100%.v2.pdf")).toBe("resume-100-v2.pdf");
    expect(safeCopyName("a#b&c~d$e{f}.png")).toBe("a-b-c-d-e-f.png");
  });

  it("B16.1 names a file whose stem has nothing safe", () => {
    expect(safeCopyName("日本語.png")).toBe("image.png");
    expect(safeCopyName("%%%")).toBe("image");
  });
});

describe("planFolderCopy", () => {
  const folder = (files: Record<string, Uint8Array>) => async (name: string): Promise<Uint8Array | undefined> => files[name];

  it("B16.1 a free name is written under its safe name", async () => {
    expect(await planFolderCopy("my plot.png", bytes(1, 2), folder({}))).toEqual({ name: "my-plot.png", write: true });
  });

  it("B16.1 the same bytes already there are reused", async () => {
    expect(await planFolderCopy("x.png", bytes(1, 2), folder({ "x.png": bytes(1, 2) }))).toEqual({ name: "x.png", write: false });
  });

  it("B16.1 a different file of that name gives -2, -3…, and reuses a numbered copy with the same bytes", async () => {
    expect(await planFolderCopy("x.png", bytes(9), folder({ "x.png": bytes(1) }))).toEqual({ name: "x-2.png", write: true });
    expect(await planFolderCopy("x.png", bytes(9), folder({ "x.png": bytes(1), "x-2.png": bytes(1, 9) }))).toEqual({ name: "x-3.png", write: true });
    expect(await planFolderCopy("x.png", bytes(9), folder({ "x.png": bytes(1), "x-2.png": bytes(9) }))).toEqual({ name: "x-2.png", write: false });
  });
});
