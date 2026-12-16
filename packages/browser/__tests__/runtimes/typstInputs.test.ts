// Pins the Typst compiler's view of the input map, and the packages it imports.
import { createInputFileAccess, deriveTypstTarget, findPackageSpecs, toPackageRoot, toProjectPath, type TypstInputs } from "../../src/runtimes/typstInputs";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("createInputFileAccess", () => {
  it("serves project files under the root and reports folders and missing paths", () => {
    let inputs: TypstInputs = { files: new Map([["main.typ", bytes("= Hi")], ["parts/a.typ", bytes("A")]]), generation: 1 };
    const access = createInputFileAccess(() => inputs);
    expect(access.readAll("/project/main.typ")).toEqual(bytes("= Hi"));
    expect(access.isFile("/project/parts/a.typ")).toBe(true);
    expect(access.isFile("/project/parts")).toBe(false);
    expect(access.isFile("/project/missing.typ")).toBeUndefined();
    expect(access.readAll("/elsewhere/main.typ")).toBeUndefined();
    expect(access.getMTime("/project/missing.typ")).toBeUndefined();
    const before = access.getMTime("/project/main.typ")!.getTime();
    inputs = { files: inputs.files, generation: 2 };
    expect(access.getMTime("/project/main.typ")!.getTime()).toBeGreaterThan(before);
  });

  it("maps project paths to compiler paths and back", () => {
    const target = deriveTypstTarget("parts/main.typ");
    expect(target.main.startsWith(`${target.root}/`)).toBe(true);
    expect(toProjectPath(target.main)).toBe("parts/main.typ");
  });
});

describe("packages", () => {
  it("serves a loaded package's files under its root, and nothing of one that is not loaded", () => {
    const cetz = new Map([["typst.toml", bytes("[package]")], ["src/lib.typ", bytes("#let a = 1")]]);
    const access = createInputFileAccess(() => ({ files: new Map(), generation: 1 }), ({ name, version }) => name === "cetz" && version === "0.3.4" ? cetz : undefined);
    const root = toPackageRoot({ name: "cetz", version: "0.3.4" });
    expect(access.readAll(`${root}/src/lib.typ`)).toEqual(bytes("#let a = 1"));
    expect([access.isFile(`${root}/typst.toml`), access.isFile(`${root}/src`), access.isFile(root), access.isFile(`${root}/nope.typ`)]).toEqual([true, false, false, undefined]);
    expect(access.isFile(`${toPackageRoot({ name: "cetz", version: "0.3.5" })}/typst.toml`)).toBeUndefined();
  });

  it("finds each package a source names, at its line, outside line comments", () => {
    expect(findPackageSpecs(bytes('= Title\n#import "@preview/cetz:0.3.1": canvas\n// #import "@preview/old:1.0.0"\n#import "local.typ"'))).toEqual([
      { namespace: "preview", name: "cetz", version: "0.3.1", line: 2 },
    ]);
  });
});
