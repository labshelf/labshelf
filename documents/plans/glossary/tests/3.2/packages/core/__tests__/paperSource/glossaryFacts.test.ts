import { gzipSync } from "node:zlib";
import type { EprintCache } from "../../src/equations/arxivSource.js";
import { collectGlossaryFacts, type SourceGlossaryFacts } from "../../src/paperSource/glossaryFacts.js";
import { createPaperSourceFacts, parsePaperSource, SOURCE_FACTS_VERSION } from "../../src/paperSource/index.js";

type Entry = SourceGlossaryFacts["entries"][number];

const bare = (text: string | undefined): string => (text ?? "").replace(/\$/g, "").trim();
const plain = (text: string | undefined): string => (text ?? "").trim().replace(/[.\s]+$/, "");
const ofKind = (facts: SourceGlossaryFacts, kind: Entry["kind"]): Entry[] => facts.entries.filter((entry) => entry.kind === kind);

describe("collectGlossaryFacts", () => {
  it("3.2a reads \\nomenclature{sym}{desc} as a nomenclature entry with symbol and plain definition", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
\nomenclature{$\eta$}{learning rate}
\end{document}`);
    const [entry, ...rest] = ofKind(facts, "nomenclature");
    expect(rest).toEqual([]);
    expect(bare(entry!.symbol)).toBe("\\eta");
    expect(plain(entry!.definition)).toBe("learning rate");
  });

  it("3.2a reads \\newacronym{key}{short}{long} as an acronym entry with term and definition", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
\newacronym{moe}{MoE}{Mixture of Experts}
\end{document}`);
    const [entry, ...rest] = ofKind(facts, "acronym");
    expect(rest).toEqual([]);
    expect(entry!.term).toBe("MoE");
    expect(plain(entry!.definition)).toBe("Mixture of Experts");
  });

  it("3.2a reads \\newglossaryentry name, description and symbol", () => {
    const facts = collectGlossaryFacts(String.raw`\newglossaryentry{lr}{name={learning rate}, description={step size of the optimizer}, symbol={$\eta$}}
\begin{document}
Text.
\end{document}`);
    const [entry, ...rest] = ofKind(facts, "glossaryentry");
    expect(rest).toEqual([]);
    expect(entry!.term).toBe("learning rate");
    expect(plain(entry!.definition)).toBe("step size of the optimizer");
    expect(bare(entry!.symbol)).toBe("\\eta");
  });

  it("3.2b reads 'where $d$ is the hidden size' as a where entry with symbol and plain definition", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
The width is $w = 4d$, where $d$ is the hidden size.
\end{document}`);
    const entry = ofKind(facts, "where").find((candidate) => bare(candidate.symbol) === "d");
    expect(entry).toBeDefined();
    expect(plain(entry!.definition)).toBe("the hidden size");
  });

  it("3.2b reads 'Let $x$ be the input' as a let entry with symbol and plain definition", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
Let $x$ be the input. Then we proceed.
\end{document}`);
    const entry = ofKind(facts, "let").find((candidate) => bare(candidate.symbol) === "x");
    expect(entry).toBeDefined();
    expect(plain(entry!.definition)).toBe("the input");
  });

  it("3.2b ignores commented-out lines", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
% where $z$ is the hidden size
% Let $y$ be the input.
%\nomenclature{$\theta$}{parameters}
%\newacronym{ghost}{GH}{Ghost Entry}
Let $x$ be the input.
\end{document}`);
    const symbols = facts.entries.map((entry) => bare(entry.symbol));
    expect(symbols).toContain("x");
    expect(symbols).not.toContain("z");
    expect(symbols).not.toContain("y");
    expect(symbols).not.toContain("\\theta");
    expect(facts.entries.map((entry) => entry.term)).not.toContain("GH");
  });

  it("3.2b keeps an escaped percent sign inside a definition, since it is not a comment", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
Let $p$ be the drop rate in \% of tokens.
\end{document}`);
    const entry = ofKind(facts, "let").find((candidate) => bare(candidate.symbol) === "p");
    expect(entry).toBeDefined();
    expect(entry!.definition).toContain("of tokens");
  });

  it("3.2a reads \\newcommand and \\DeclareMathOperator macros, marking operators", () => {
    const facts = collectGlossaryFacts(String.raw`\newcommand{\R}{\mathbb{R}}
\DeclareMathOperator{\Tr}{Tr}
\begin{document}
Text.
\end{document}`);
    const real = facts.macros.find((macro) => macro.name === "R");
    const trace = facts.macros.find((macro) => macro.name === "Tr");
    expect(real).toMatchObject({ operator: false });
    expect(real!.body).toContain("mathbb");
    expect(trace).toMatchObject({ body: "Tr", operator: true });
  });

  it("3.2b reads a defining formula whose left side is a single symbol, followed by prose in the same sentence", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
We write $N := 12$ for the number of layers in the model.
\end{document}`);
    const entry = ofKind(facts, "formula").find((candidate) => bare(candidate.symbol) === "N");
    expect(entry).toBeDefined();
    expect(entry!.definition.length).toBeGreaterThan(0);
  });

  it("3.2b reads a sub/superscripted left side as a defining formula symbol", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
Here $h_t = 2$ is the state at step one.
\end{document}`);
    const symbols = ofKind(facts, "formula").map((entry) => bare(entry.symbol).replace(/[{}]/g, ""));
    expect(symbols).toContain("h_t");
  });

  it("3.2b does not read a formula whose left side is not a single symbol", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
Note that $f(x) + g(x) = 3$ for all points in the plane.
\end{document}`);
    expect(ofKind(facts, "formula")).toEqual([]);
  });

  it("3.2b keeps every definition at 300 characters or fewer", () => {
    const long = "very ".repeat(120);
    const facts = collectGlossaryFacts(`\\begin{document}\nwhere $d$ is the ${long}hidden size.\n\\end{document}`);
    const entry = ofKind(facts, "where").find((candidate) => bare(candidate.symbol) === "d");
    expect(entry).toBeDefined();
    expect(entry!.definition.length).toBeLessThanOrEqual(300);
  });

  it("3.2b turns LaTeX markup of a definition into plain text", () => {
    const facts = collectGlossaryFacts(String.raw`\begin{document}
Let $x$ be the \emph{input} vector.
\end{document}`);
    const entry = ofKind(facts, "let").find((candidate) => bare(candidate.symbol) === "x");
    expect(entry).toBeDefined();
    expect(entry!.definition).not.toContain("\\emph");
    expect(entry!.definition).toContain("input");
  });

  it("3.2b returns empty facts for a source without glossary content", () => {
    expect(collectGlossaryFacts("\\begin{document}Nothing to see.\\end{document}")).toEqual({ macros: [], entries: [] });
  });
});

describe("parsePaperSource glossary facts", () => {
  const MAIN = String.raw`\documentclass{article}
\newcommand{\R}{\mathbb{R}}
\begin{document}
\section{Intro}
\nomenclature{$\eta$}{learning rate}
Let $x$ be the input.
% where $z$ is hidden
\end{document}`;

  it("3.2c carries glossary facts in the parsed output", () => {
    const facts = parsePaperSource(new Map([["main.tex", MAIN]]));
    expect(facts.glossary).toBeDefined();
    expect(facts.glossary!.macros.map((macro) => macro.name)).toContain("R");
    expect(ofKind(facts.glossary!, "nomenclature")).toHaveLength(1);
    expect(ofKind(facts.glossary!, "let").map((entry) => bare(entry.symbol))).toEqual(["x"]);
    expect(facts.sections).toEqual([{ title: "Intro", level: 1 }]);
  });

  it("3.2c finds glossary facts of an \\input file through the flattened source", () => {
    const facts = parsePaperSource(new Map([
      ["main.tex", "\\documentclass{article}\\begin{document}\\input{more}\\end{document}"],
      ["more.tex", "\\newacronym{moe}{MoE}{Mixture of Experts}\n"],
    ]));
    expect(ofKind(facts.glossary!, "acronym").map((entry) => entry.term)).toEqual(["MoE"]);
  });
});

describe("SOURCE_FACTS_VERSION", () => {
  it("3.2c is 2", () => {
    expect(SOURCE_FACTS_VERSION).toBe(2);
  });

  it("3.2c re-parses facts cached with version 1 from the cached e-print, without a download", async () => {
    const cache = (): EprintCache & { data: Map<string, Uint8Array> } => {
      const store = new Map<string, Uint8Array>();
      return { data: store, read: async (id) => store.get(id), write: async (id, bytes) => { store.set(id, bytes); } };
    };
    const eprints = cache();
    const factsCache = cache();
    const urls: string[] = [];
    const logger = { log: async () => {}, error: async () => {} } as never;
    const tex = String.raw`\documentclass{article}\begin{document}\section{Intro}Let $x$ be the input.\end{document}`;
    const port = createPaperSourceFacts({
      fetch: async (url) => { urls.push(url); return new Response(gzipSync(Buffer.from(tex))); },
      eprints, facts: factsCache, logger, now: () => 1_000,
    });
    const record = { url: "https://arxiv.org/abs/2612.02522v1" };
    const first = await port.factsOf(record);
    expect(first?.glossary).toBeDefined();
    expect(urls).toHaveLength(1);

    const stale = { v: 1, kind: "facts", facts: { sections: [{ title: "Intro", level: 1 }], bibliography: [], anchors: [], labels: [] } };
    factsCache.data.set("2612.02522v1", new TextEncoder().encode(JSON.stringify(stale)));
    const second = await createPaperSourceFacts({
      fetch: async (url) => { urls.push(url); return new Response("x", { status: 500 }); },
      eprints, facts: factsCache, logger, now: () => 2_000,
    }).factsOf(record);
    expect(urls).toHaveLength(1);
    expect(second?.glossary).toBeDefined();
    expect(ofKind(second!.glossary!, "let").map((entry) => bare(entry.symbol))).toEqual(["x"]);
  });
});
