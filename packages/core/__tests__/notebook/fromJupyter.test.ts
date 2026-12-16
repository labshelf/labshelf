import { importJupyterNotebook, createImportedNotebook } from "../../src/notebook";
import { commentOutMagics } from "../../src/notebook/jupyterMagics";
import { deriveCodeHash, findCellFences, findOutputs, parseItemFile, splitLines, type ItemSegment } from "../../src/qmd";

const PNG = "iVBORw0KGgo=";
const nb = (cells: unknown[], metadata: unknown = { language_info: { name: "python" } }): string => JSON.stringify({ cells, metadata, nbformat: 4, nbformat_minor: 5 });
const code = (source: string | string[], outputs: unknown[] = []) => ({ cell_type: "code", source, outputs, metadata: {} });
const md = (source: string | string[], extra: object = {}) => ({ cell_type: "markdown", source, metadata: {}, ...extra });
const load = (cells: unknown[], metadata?: unknown) => importJupyterNotebook(nb(cells, metadata));
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const bodyOf = (text: string): string => (parseItemFile(text).segments.find((s) => s.kind === "item") as ItemSegment).body;
const stream = (text: string | string[]) => ({ output_type: "stream", name: "stdout", text });

describe("importing a Jupyter notebook", () => {
  it("keeps text, cells and printed output, with a hash that matches the code", async () => {
    const { body, title, notes } = await load([md(["# My *study*\n", "text"]), code(["x = 1\n", "print(x)"], [stream(["1\n"])])]);
    expect(title).toBe("My study");
    expect(notes).toEqual([]);
    const [output] = findOutputs(body);
    expect(output).toMatchObject({ cell: "cell-1", engine: "python" });
    expect(output!.ran).toBeUndefined();
    expect(output!.source).toBe(await deriveCodeHash("x = 1\nprint(x)"));
    expect(output!.content).toContain("1");
  });

  it("survives every text that could end a cell, an output or the item", async () => {
    const cells = [
      md("before ::: \n\n::: {.callout-note}\nnever closed"), md(":::"), md("```python\nunclosed"), md("after"),
      code('s = """\n```\n:::\n````\n"""\nprint(s)', [stream("```\n:::\n````\n")]), md("## last"),
    ];
    const text = decode(createImportedNotebook(await load(cells), "T").files[0]!.bytes);
    expect(parseItemFile(text).segments.filter((s) => s.kind === "item")).toHaveLength(1);
    const body = bodyOf(text);
    expect(findCellFences(splitLines(body)).filter((c) => c.label !== undefined)).toHaveLength(1);
    expect(findOutputs(body)).toHaveLength(1);
    expect(body).toContain("## last");
  });

  it("comments out magics but not the same characters inside Python", () => {
    const source = "%matplotlib inline\n!pip install x \\\n  y\nfiles = !ls\nimport os\nos?\nx = (10\n  %3)\ns = '''\n%not\n!no\n'''\nif x:\n    !ls\ny = 7 % 2";
    const { code: out, count } = commentOutMagics(source);
    expect(count).toBe(5);
    expect(out).toContain("    pass\n    # Jupyter only");
    expect(out.split("\n").filter((l) => /^\s*[%!]/.test(l))).toEqual(["  %3)", "%not", "!no"]);
  });

  it("reads cell magics: timing runs the code, R becomes R, bash stays text", async () => {
    const { body, notes } = await load([code("%%time\nx = 1"), code("%%R\nsummary(1)"), code("%%bash\nls")]);
    expect(body).toContain("```{python}\n#| label: cell-1\n# Jupyter only, not run: %time\nx = 1\n```");
    expect(body).toContain("```{r}\n#| label: cell-2\nsummary(1)\n```");
    expect(body).toContain("```{.bash}\n%%bash\nls\n```");
    expect(notes.join(" ")).toContain("1 cell in bash cannot run");
  });

  it("keeps images, math and errors without colour codes, and counts what it drops", async () => {
    const outputs = [
      { output_type: "display_data", data: { "image/png": [`${PNG}\n`], "text/plain": ["<Figure>"] }, metadata: {} },
      { output_type: "execute_result", data: { "text/latex": ["$\\displaystyle x^2$"], "text/plain": ["x**2"] }, metadata: {}, execution_count: 1 },
      { output_type: "display_data", data: { "application/vnd.jupyter.widget-view+json": {} }, metadata: {} },
      { output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["\u001b[0;31mValueError\u001b[0m: bad"] },
    ];
    const { body, notes } = await load([code("f()", outputs)]);
    expect(body).toContain(`](data:image/png;base64,${PNG})`);
    expect(body).toContain("$$ x^2 $$");
    expect(body).toContain("ValueError: bad");
    expect(body).not.toContain("\u001b");
    expect(body).toMatch(/status="?error/);
    expect(notes.join(" ")).toContain("1 output ");
  });

  it("writes pasted images as assets and repoints their links", async () => {
    const pasted = { attachments: { "my img.png": { "image/png": PNG } } };
    const { body, assets } = await load([md("![a](attachment:my%20img.png)", pasted), md("![b](attachment:my%20img.png)", pasted)]);
    expect(assets.map((a) => a.path)).toEqual(["assets/my-img.png", "assets/my-img-2.png"]);
    expect(body).toContain("![a](assets/my-img.png)");
    expect(body).toContain("![b](assets/my-img-2.png)");
  });

  it("keeps the code examples of Markdown from becoming cells", async () => {
    const { body } = await load([md("```python\nshown\n```\n\n```\nbare\n```\n\n~~~py\nx\n~~~\n\n```json\n{}\n```\n\n```{.r}\ny\n```"), code("1")]);
    expect(body).toContain("```{.python}\nshown");
    expect(body).toContain("```text\nbare");
    expect(body).toContain("~~~{.python}\nx");
    expect(body).toContain("```json\n{}");
    expect(body).toContain("```{.r}\ny");
  });

  it.each(["attachment:meu%20gráfico.png", "attachment:meu%20gr%C3%A1fico.png", "attachment:meu gráfico.png"])("matches a pasted image however its name is escaped: %s", async (link) => {
    const { body, assets } = await load([md(`![a](${link}) and text`, { attachments: { "meu gráfico.png": { "image/png": PNG } } })]);
    expect(assets[0]!.path).toBe("assets/meu-grafico.png");
    expect(body).toContain("![a](assets/meu-grafico.png) and text");
  });

  it("keeps the statement a line magic times", () => {
    expect(commentOutMagics("%time model.fit()\nif x:\n    %timeit f(1)\n%timeit -n 3 g()").code).toBe("model.fit()\nif x:\n    f(1)\n# Jupyter only, not run: %timeit -n 3 g()");
  });

  it("keeps the run time Jupyter recorded", async () => {
    const cell = { ...code("1", [stream("1")]), metadata: { execution: { "iopub.execute_input": "2025-01-02T03:04:05.000Z" } } };
    expect(findOutputs((await load([cell])).body)[0]!.ran).toBe("2025-01-02T03:04:05.000Z");
  });

  it("gives every cell a label of its own", async () => {
    const { body } = await load([code("#| label: cell-2\na"), code("b"), code("#| label: cell-2\nc"), code("#| label: plot\nd")]);
    const labels = findCellFences(splitLines(body)).map((cell) => cell.label);
    expect(new Set(labels).size).toBe(4);
    expect(labels).toContain("plot");
  });

  it("reads version 3 files, CRLF text, empty cells and a missing language", async () => {
    const v3 = JSON.stringify({ nbformat: 3, metadata: {}, worksheets: [{ cells: [
      { cell_type: "heading", level: 2, source: "Old" },
      { cell_type: "code", input: ["a\r\n", "b"], outputs: [{ output_type: "stream", stream: "stdout", text: "hi" }] },
      { cell_type: "code", input: "", outputs: [] },
    ] }] });
    const { body } = await importJupyterNotebook(v3);
    expect(body).toContain("## Old");
    expect(body).toContain("{python}");
    expect(body).not.toContain("\r");
    expect(findCellFences(splitLines(body)).filter((c) => c.label)).toHaveLength(1);
  });

  it("keeps a Julia notebook as readable text", async () => {
    const { body, notes } = await load([code("println(1)", [stream("1\n")])], { kernelspec: { language: "julia" } });
    expect(body).toContain("```{.julia}\nprintln(1)\n```");
    expect(findOutputs(body)).toHaveLength(0);
    expect(notes[0]).toContain("julia");
  });

  it.each([["", "not valid JSON"], ["[]", "no cells"], ["{\"a\":1}", "no cells"], ["<html>", "not valid JSON"]])("refuses %j with a sentence", async (source, reason) => {
    await expect(importJupyterNotebook(source)).rejects.toThrow(reason);
  });

  it("imports a notebook with no cells at all", async () => {
    const { files } = createImportedNotebook(await load([]), "Empty");
    expect(bodyOf(decode(files[0]!.bytes))).toContain("# Empty");
  });
});
