/**
 * Tests the box divs of an item body (callouts, theorem-like blocks, proofs, columns): which openers read as boxes and of what kind, that a body
 * with boxes writes back to its exact bytes, that a box holding a code cell stays raw, and that a box built in the editor writes Quarto's syntax.
 */
import { bodyToDoc, docToBody } from "../../../src/qmd/editor/qmdDoc";
import { divKind } from "../../../src/qmd/editor/qmdBlocks";
import { qmdSchema } from "../../../src/qmd/editor/qmdSchema";

const types = (body: string): string[] => bodyToDoc(body).content.content.map((block) => block.type.name);

describe("divKind", () => {
  it.each([
    ["::: {.callout-note}", "note"],
    ["::: {.callout-warning title=\"Careful\"}", "warning"],
    ["::: {#thm-pythagoras}", "theorem"],
    ["::: {#def-norm}", "definition"],
    ["::: {#exm-two .unnumbered}", "example"],
    ["::: {.proof}", "proof"],
    [":::: {.columns}", "columns"],
    ["::: {.column width=\"50%\"}", "column"],
  ])("reads %s as %s", (opener, kind) => {
    expect(divKind(opener)).toBe(kind);
  });

  it.each(["::: {.labshelf-output}", "::: {.callout-notes}", "::: {#fig-x}", ":::", "text {.callout-note}"])("reads %s as no box", (opener) => {
    expect(divKind(opener)).toBeNull();
  });
});

describe("box bodies", () => {
  const roundTrips = [
    "Intro\n\n::: {.callout-note}\nA note with *emphasis*.\n:::\n\nAfter\n",
    "::: {#thm-a}\n## Pythagoras\n\n$$a^2 + b^2 = c^2$$ {#eq-p}\n:::\n",
    "::: {.callout-tip}\n\n\nSpaced out\n\n\n:::\n",
    ":::: {.columns}\n::: {.column width=\"50%\"}\nLeft\n:::\n\n::: {.column width=\"50%\"}\n- one\n- two\n:::\n::::\n",
    "::: {.proof}\n:::\n",
    "- item\n\n  ::: {.callout-note}\n  inside a list\n  :::\n",
  ];

  it.each(roundTrips)("writes %j back to its exact bytes", (body) => {
    expect(docToBody(bodyToDoc(body))).toBe(body);
  });

  it("reads a callout as a box holding its blocks", () => {
    const doc = bodyToDoc("::: {.callout-warning}\nFirst\n\nSecond\n:::\n");
    const box = doc.firstChild!;
    expect(box.type.name).toBe("div_block");
    expect(box.attrs.kind).toBe("warning");
    expect(box.content.content.map((child) => child.textContent)).toEqual(["First", "Second"]);
  });

  it("reads columns as a box of column boxes", () => {
    const doc = bodyToDoc(roundTrips[3]!);
    expect(doc.firstChild!.content.content.map((child) => child.attrs.kind)).toEqual(["column", "column"]);
  });

  it("keeps a box holding a code cell raw, so cells stay at the top level", () => {
    expect(types("::: {.callout-note}\n```{python}\nx = 1\n```\n:::\n")).toEqual(["raw_block"]);
  });

  it("keeps any other div raw", () => {
    expect(types("::: {.my-class}\ntext\n:::\n")).toEqual(["raw_block"]);
  });

  it("writes a box built in the editor with Quarto's fences and canonical gaps", () => {
    const { nodes } = qmdSchema;
    const box = nodes.div_block!.create({ opener: "::: {.callout-note}", close: ":::", kind: "note" }, [
      nodes.paragraph!.create(null, qmdSchema.text("One")), nodes.paragraph!.create(null, qmdSchema.text("Two")),
    ]);
    const doc = nodes.doc!.create(null, [nodes.paragraph!.create(null, qmdSchema.text("Before")), box]);
    expect(docToBody(doc)).toBe("Before\n\n::: {.callout-note}\nOne\n\nTwo\n:::\n");
  });
});
