/** The declarations a source file's outline lists, per language, and the time it takes on large and broken files. */
// CONTRACT: documents/contracts/qmd-items.md#anchors
import { outlineSymbols, type OutlineSymbol } from "@labshelf/core";

const brief = (symbols: readonly OutlineSymbol[]): string[] =>
  symbols.map((s) => `${s.kind} ${s.name} ${s.lines.start}-${s.lines.end}${s.unproved ? ` ${s.unproved}` : ""}`);
const outline = (path: string, lines: readonly string[]): string[] => brief(outlineSymbols(path, lines.join("\n")));

describe("outlineSymbols of Lean 4", () => {
  it("names declarations by their namespaces and not by their sections", () => {
    expect(outline("A.lean", [
      "namespace Foo.Bar", "section Aux", "variable (n : Nat)", "theorem one : 1 = 1 := by", "  rfl", "", "end Aux",
      "namespace Baz", "@[simp] lemma two : 2 = 2 := rfl", "end Baz", "def three := 3", "end Foo.Bar", "def four := 4",
      "namespace A", "namespace B", "end A.B", "noncomputable section", "def five := 5", "end", "theorem _root_.six : True := trivial",
    ])).toEqual([
      "theorem Foo.Bar.one 4-5", "lemma Foo.Bar.Baz.two 9-9", "def Foo.Bar.three 11-11", "def four 13-13", "def five 18-18", "theorem six 20-20",
    ]);
  });

  it("flags sorry in code only, and axioms", () => {
    expect(outline("A.lean", [
      "theorem a : P := by", "  -- sorry", "  exact h", "theorem b : P := by /- sorry /- nested -/ sorry -/ simp", "theorem c : P := by", "  sorry",
      "def d := \"sorry\"", "def e := '\"' -- \"", "theorem f : P := sorry", "theorem g : P := sorry' foo.sorry sorryAx", "axiom h : P", "/-- sorry -/", "theorem i : P := rfl", "theorem j : P := by", "  admit", "theorem k : P := by -- admit", "  exact x.admit",
    ])).toEqual([
      "theorem a 1-3", "theorem b 4-4", "theorem c 5-6 sorry", "def d 7-7", "def e 8-8", "theorem f 9-9 sorry", "theorem g 10-10", "axiom h 11-11 axiom", "theorem i 12-13", "theorem j 14-15 sorry", "theorem k 16-17",
    ]);
  });

  it("reads every kind, its modifiers, attributes and doc comment", () => {
    expect(outline("A.lean", [
      "/-- Doc", "theorem fake : x -/", "@[to_additive", "  \"text\"]", "protected noncomputable def «odd name».x.{u} : Nat := 1",
      "structure S where", "  a : Nat", "deriving Repr", "", "class C (α : Type) where", "class inductive D | a", "inductive E", "  | x", "  | y", "",
      "instance : Inhabited S where", "  default := ⟨1⟩", "instance (priority := low) named : C Nat := ⟨⟩", "abbrev N := Nat", "example : True := trivial",
      "mutual", "  def p := 1", "  def q := 2", "end", "def r' (h : P) : Q := by", "  open Foo in", "  exact h'", "#eval r'",
    ])).toEqual([
      "def «odd name».x 1-5", "structure S 6-8", "class C 10-10", "class D 11-11", "inductive E 12-14", "instance instance : Inhabited S 16-17",
      "instance named 18-18", "abbrev N 19-19", "def p 22-22", "def q 23-23", "def r' 25-27",
    ]);
  });
});

describe("outlineSymbols of other languages", () => {
  it("reads Python", () => {
    expect(outline("a.py", ["class A:", "    @property", "    def f(self):", "        return 1", "", "def g(): pass"]))
      .toEqual(["class A 1-4", "function A.f 2-4", "function g 6-6"]);
  });

  it("reads R", () => {
    expect(outline("a.R", ["f <- function(x, y = \"}\") {", "  # }", "  g <- function(z) z", "  g(x)", "}", "h = \\(x)", "  x +", "  1", "k <- 3"]))
      .toEqual(["function f 1-5", "function f.g 3-3", "function h 6-8"]);
  });

  it("reads Julia, with transposes, indexing by end and short definitions", () => {
    expect(outline("a.jl", [
      "module M", "const K = 3", "struct P{T}", "  x::T", "end", "function f(a)", "  b = a'", "  if b[end] == 1", "    return b'", "  end", "end",
      "g(x::T) where {T<:Real} = x^2", "h(x) == 3", "abstract type Q end", "Base.show(io::IO, p::P) = begin", "  print(io, \"end\")", "end", "end",
    ])).toEqual([
      "module M 1-18", "variable M.K 2-2", "struct M.P 3-5", "function M.f 6-11", "function M.g 12-12", "type M.Q 14-14", "function M.Base.show 15-17",
    ]);
  });

  it("reads Mathematica", () => {
    expect(outline("a.wl", [
      "BeginPackage[\"P`\"]", "f::usage = \"f[x_] := 1\";", "(* g[x_] := 1 (* nested *) *)", "f[x_, y_] := Module[{a = 1},", "  a + x;", "  y", "];",
      "f[x_] /; x == 2 := 3", "c = 5;", "sq = #^2 &", "g[x_] =", "  x + 1", "If[a == b, d = 1]", "EndPackage[]",
    ])).toEqual(["function f 4-7", "function f 8-8", "variable c 9-9", "variable sq 10-10", "function g 11-12"]);
  });

  it("reads TypeScript", () => {
    expect(outline("a.ts", [
      "export interface I { a: string }", "export type T =", "  | \"a\"", "  | \"b\";", "export class C<X> extends D<{ a: X }> {", "  private n = 1;", "  constructor(private a: X) {", "    super();", "  }",
      "  async run(): Promise<{ b: X }> {", "    const inner = 1;", "    if (inner) { return `}${`{${inner}`}`; }", "  }", "  arrow = () => {", "  };", "}",
      "export const f = async (x: number): Promise<void> => {", "  return g(/[}/]\"/);", "};", "const n = 1", "let later", "export default async function* main() {", "  function nested() {}", "}", "const enum Z { A }",
    ])).toEqual([
      "interface I 1-1", "type T 2-4", "class C 5-16", "method C.constructor 7-9", "method C.run 10-13", "method C.arrow 14-15", "function f 17-19",
      "variable n 20-20", "variable later 21-21", "function main 22-24", "function main.nested 23-23", "enum Z 25-25",
    ]);
  });

  it("reads Markdown headings with their sections", () => {
    expect(outline("a.md", ["---", "# not: a heading", "---", "# One #", "text", "## C#", "```sh", "# comment", "```", "Two", "===", "end"]))
      .toEqual(["heading One 4-9", "heading C# 6-9", "heading Two 10-12"]);
  });

  it("has nothing for an unknown language or an empty file, and reads CRLF and a byte order mark", () => {
    expect(outlineSymbols("a.txt", "def f(): pass")).toEqual([]);
    expect(outlineSymbols("Makefile", "def f(): pass")).toEqual([]);
    for (const extension of ["lean", "py", "r", "jl", "wl", "ts", "md"]) { expect(outlineSymbols(`a.${extension}`, "")).toEqual([]); }
    expect(brief(outlineSymbols("A.lean", "\uFEFFtheorem a : P := by\r\n  sorry\r\ndef b := 1\r\n"))).toEqual(["theorem a 1-2 sorry", "def b 3-3"]);
  });
});

describe("outlineSymbols on 2 MB", () => {
  const SIZE = 2_000_000;
  const fill = (unit: string): string => unit.repeat(Math.ceil(SIZE / unit.length));
  const cases: [string, string][] = [
    ["a.lean", "/-- d -/\n@[simp] theorem a (x : Nat) : x = x := by\n  sorry\n\n"], ["b.lean", "/- \" "], ["c.lean", "@["], ["d.lean", "theorem "], ["e.lean", "namespace a\n"],
    ["a.py", "def f(x):\n    return x\n"], ["b.py", "def f(x:\n"], ["a.r", "f <- function(x) {\n  x\n}\n"], ["b.r", "f <- function(x) {\n"], ["c.r", "f <- function(\n"], ["d.r", "\"'\\"],
    ["a.jl", "function f(x)\n  x'\nend\n"], ["b.jl", "function f(x)\n"], ["c.jl", "f(a) where "], ["d.jl", "f(x) =\n"], ["a.wl", "f[x_] := x;\n"], ["b.wl", "f[x_ := \n"], ["c.wl", "f[x_] /; "],
    ["a.ts", "class A {\n  f(x) { return /a/; }\n}\n"], ["b.ts", "class A {\n  f(x) {\n"], ["c.ts", "(/[\\'"], ["d.ts", "`${"], ["e.ts", "const a =\n"], ["f.ts", "a".repeat(50)], ["g.ts", " "], ["h.ts", "{};"],
    ["a.md", "# a\n\ntext\n"], ["b.md", "#"], ["c.md", "```\n"], ["d.md", "a\n---\n"],
  ];
  it.each(cases)("stays linear for %s", (path, unit) => {
    const started = performance.now();
    outlineSymbols(path, fill(unit));
    expect(performance.now() - started).toBeLessThan(4000);
  });
});
