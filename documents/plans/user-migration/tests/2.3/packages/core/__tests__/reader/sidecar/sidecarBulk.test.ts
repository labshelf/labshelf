/** PaperSidecarStore.importAnnotations: validated highlights with explicit dates, appended in one write. */
import { PaperSidecarStore, type ImportedAnnotation } from "../../../src/reader/sidecar/sidecarStore";
import type { SidecarPort } from "../../../src/ports/index";

function memoryPort(seed: Record<string, string> = {}): SidecarPort & { files: Record<string, string>; writes: number } {
  const port = {
    files: { ...seed },
    writes: 0,
    async read(id: string) { return port.files[id] ?? null; },
    async write(id: string, text: string) { port.writes++; port.files[id] = text; },
  };
  return port;
}

let seq = 0;
const store = (port: SidecarPort) => new PaperSidecarStore(port, { now: () => "2026-10-07T12:00:00.000Z", newId: () => `bulk-${++seq}` });

const BOX = { x: 0.1, y: 0.2, width: 0.4, height: 0.03 };

function entry(over: Partial<ImportedAnnotation> = {}): ImportedAnnotation {
  return {
    pageNumber: 1, content: "Some text", color: "yellow", position: BOX,
    createdAt: "2021-03-04T05:06:07.000Z", updatedAt: "2022-04-05T06:07:08.000Z", ...over,
  };
}

type Stored = Record<string, unknown>;
const stored = (port: { files: Record<string, string> }, id: string): Stored[] =>
  (JSON.parse(port.files[id]!) as { annotations: Stored[] }).annotations;

describe("PaperSidecarStore.importAnnotations", () => {
  it("2.3a writes several highlights in one data.json write", async () => {
    const port = memoryPort();

    await store(port).importAnnotations("p", [entry(), entry({ pageNumber: 2, content: "Second", color: "green" }), entry({ pageNumber: 5, content: "Third", color: "pink" })]);

    expect(port.writes).toBe(1);
    expect(stored(port, "p")).toHaveLength(3);
  });

  it("2.3a keeps the given createdAt and updatedAt of each entry", async () => {
    const port = memoryPort();
    const a = entry({ createdAt: "2019-01-01T00:00:00.000Z", updatedAt: "2019-02-02T00:00:00.000Z" });
    const b = entry({ content: "B", createdAt: "2020-05-05T00:00:00.000Z", updatedAt: "2020-06-06T00:00:00.000Z" });

    const result = await store(port).importAnnotations("p", [a, b]);

    expect(result.map((r) => [r.createdAt, r.updatedAt])).toEqual([
      ["2019-01-01T00:00:00.000Z", "2019-02-02T00:00:00.000Z"],
      ["2020-05-05T00:00:00.000Z", "2020-06-06T00:00:00.000Z"],
    ]);
    expect(stored(port, "p").map((r) => [r["createdAt"], r["updatedAt"]])).toEqual([
      ["2019-01-01T00:00:00.000Z", "2019-02-02T00:00:00.000Z"],
      ["2020-05-05T00:00:00.000Z", "2020-06-06T00:00:00.000Z"],
    ]);
  });

  it("2.3a returns type highlight annotations with new distinct ids in input order", async () => {
    const result = await store(memoryPort()).importAnnotations("p", [entry({ content: "one" }), entry({ content: "two", pageNumber: 3 }), entry({ content: "three" })]);

    expect(result.map((r) => r.content)).toEqual(["one", "two", "three"]);
    expect(result.every((r) => r.type === "highlight" && r.paperId === "p")).toBe(true);
    expect(new Set(result.map((r) => r.id)).size).toBe(3);
    expect(result[1]).toMatchObject({ pageNumber: 3, color: "yellow", position: BOX });
  });

  it("2.3a writes each annotation in the on-disk key order of a single highlight", async () => {
    const port = memoryPort();

    await store(port).importAnnotations("p", [entry({ style: "underline" })]);

    expect(Object.keys(stored(port, "p")[0]!)).toEqual(["id", "paperId", "type", "pageNumber", "content", "color", "position", "style", "createdAt", "updatedAt"]);
  });

  it("2.3a omits position and style when the entry has none", async () => {
    const port = memoryPort();

    await store(port).importAnnotations("p", [entry({ position: undefined })]);

    const written = stored(port, "p")[0]!;
    expect(written).not.toHaveProperty("position");
    expect(written).not.toHaveProperty("style");
  });

  it("2.3a leaves the annotations already in the sidecar untouched and appends after them", async () => {
    const existing = { id: "old", paperId: "p", type: "highlight", pageNumber: 9, content: "old text", color: "blue", createdAt: "2020-01-01T00:00:00.000Z", updatedAt: "2020-01-01T00:00:00.000Z" };
    const port = memoryPort({ p: JSON.stringify({ annotations: [existing], theme: "sepia" }) });

    await store(port).importAnnotations("p", [entry()]);

    const written = JSON.parse(port.files["p"]!) as { annotations: Stored[]; theme: string };
    expect(written.annotations).toHaveLength(2);
    expect(written.annotations[0]).toEqual(existing);
    expect(written.theme).toBe("sepia");
  });

  it("2.3a makes the imported highlights readable through getAnnotations", async () => {
    const s = store(memoryPort());

    await s.importAnnotations("p", [entry({ pageNumber: 4, content: "four" }), entry({ pageNumber: 2, content: "two" })]);

    expect((await s.getAnnotations("p")).map((a) => a.content)).toEqual(["two", "four"]);
  });

  it("2.3a with no entries writes nothing and returns an empty list", async () => {
    const port = memoryPort();

    expect(await store(port).importAnnotations("p", [])).toEqual([]);

    expect(port.writes).toBe(0);
  });

  it("2.3a rejects an unknown colour like addHighlight", async () => {
    const port = memoryPort();

    await expect(store(port).importAnnotations("p", [entry({ color: "purple" })])).rejects.toThrow("Invalid annotation color");
    expect(port.writes).toBe(0);
  });

  it("2.3a rejects a page that is not a positive integer", async () => {
    const port = memoryPort();

    await expect(store(port).importAnnotations("p", [entry({ pageNumber: 0 })])).rejects.toThrow("Invalid page number");
    await expect(store(port).importAnnotations("p", [entry({ pageNumber: 1.5 })])).rejects.toThrow("Invalid page number");
    expect(port.writes).toBe(0);
  });

  it("2.3a rejects empty content", async () => {
    const port = memoryPort();

    await expect(store(port).importAnnotations("p", [entry({ content: "   " })])).rejects.toThrow("cannot be empty");
    expect(port.writes).toBe(0);
  });

  it("2.3a rejects an invalid position", async () => {
    const port = memoryPort();

    await expect(store(port).importAnnotations("p", [entry({ position: { x: 2, y: 0, width: 1, height: 1 } })])).rejects.toThrow();
    expect(port.writes).toBe(0);
  });

  it("2.3a writes nothing when only a later entry is invalid", async () => {
    const port = memoryPort();

    await expect(store(port).importAnnotations("p", [entry(), entry({ content: "ok" }), entry({ color: "teal" })])).rejects.toThrow("Invalid annotation color");

    expect(port.writes).toBe(0);
    expect(port.files["p"]).toBeUndefined();
  });
});
