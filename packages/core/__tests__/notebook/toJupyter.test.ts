import { createBlankNotebook, createImportedNotebook, exportJupyterNotebook, importJupyterNotebook } from "../../src/notebook";

const PNG = "iVBORw0KGgo=";
const code = (source: string, outputs: unknown[] = []) => ({ cell_type: "code", source, outputs, metadata: {} });
const md = (source: string) => ({ cell_type: "markdown", source, metadata: {} });
const load = (cells: unknown[]) => importJupyterNotebook(JSON.stringify({ cells, metadata: {}, nbformat: 4, nbformat_minor: 5 }));
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const stream = (text: string) => ({ output_type: "stream", name: "stdout", text });

interface JsonCell { id: string; cell_type: string; source: string[]; outputs: { output_type: string; text?: string[] }[] }
const exported = (qmd: string): { cells: JsonCell[]; metadata: { kernelspec: { name: string } } } => JSON.parse(exportJupyterNotebook(qmd)) as never;

describe("exporting to Jupyter", () => {
  it("round-trips text, code, streams, errors and images", async () => {
    const cells = [
      md("# T\n\nhello"),
      code("print(1)", [stream("1\n"), { output_type: "display_data", data: { "image/png": PNG }, metadata: {} }]),
      code("1/0", [{ output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero", traceback: ["Traceback", "ZeroDivisionError: division by zero"] }]),
      md("end"),
    ];
    const out = exported(decode(createImportedNotebook(await load(cells), "T").files[0]!.bytes));
    expect(out.cells.map((c) => c.cell_type)).toEqual(["markdown", "code", "code", "markdown"]);
    expect(out.cells[1]!.outputs.map((o) => o.output_type)).toEqual(["stream", "display_data"]);
    expect(out.cells[1]!.outputs[0]!.text).toEqual(["1\n"]);
    expect(out.cells[2]!.outputs[0]).toMatchObject({ output_type: "error", ename: "ZeroDivisionError", evalue: "division by zero" });
    expect(out.cells[3]!.source).toEqual(["end"]);
    expect(new Set(out.cells.map((c) => c.id)).size).toBe(4);
    expect(JSON.stringify(out)).not.toContain("labshelf-output");
  });

  it("keeps the YAML header raw, other languages readable and R through a magic", () => {
    const fence = (language: string, text: string): string => `\`\`\`${language}\n${text}\n\`\`\`\n\n`;
    const out = exported(`---\ntitle: X\n---\n\nintro\n\n${fence("{python}", "a")}${fence("{python}", "b")}${fence("{r}", "c")}${fence("{mathematica}", "d")}${fence("python", "shown")}`);
    expect(out.cells[0]).toMatchObject({ cell_type: "raw" });
    expect(out.cells.filter((c) => c.cell_type === "code").map((c) => c.source.join(""))).toEqual(["a", "b", "%%R\nc"]);
    expect(JSON.stringify(out.cells)).toContain("{mathematica}");
    expect(out.metadata.kernelspec.name).toBe("python3");
  });

  it("exports a blank notebook and an empty file", () => {
    expect(exported(decode(createBlankNotebook("New").files[0]!.bytes)).cells.map((c) => c.cell_type)).toEqual(["markdown", "code"]);
    expect(exported("").cells).toEqual([]);
  });
});

it("keeps code examples as Markdown Jupyter can highlight, through a round trip", async () => {
  const text = decode(createImportedNotebook(await load([md("look:\n\n```python\nshown\n```"), code("%%bash\nls")]), "T").files[0]!.bytes);
  const cells = exported(text).cells;
  expect(cells.every((c) => c.cell_type === "markdown")).toBe(true);
  expect(cells.map((c) => c.source.join("")).join("\n")).toContain("```python\nshown\n```");
});
