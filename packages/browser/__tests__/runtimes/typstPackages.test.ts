// Pins how Typst Universe packages reach the page's compiler: each one downloaded once, with the packages it imports, and a failure told by package.
import { gzipSync } from "node:zlib";

import { createTypstPackages } from "../../src/runtimes/typstPackages";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A ustar archive of text files. */
function tar(files: Record<string, string>): Uint8Array {
  const blocks = Object.entries(files).flatMap(([name, text]) => {
    const header = Buffer.alloc(512);
    header.write(name, 0);
    header.write(`${bytes(text).length.toString(8).padStart(11, "0")} `, 124);
    header.write("0", 156);
    header.write("ustar", 257);
    const body = Buffer.alloc(Math.ceil(bytes(text).length / 512) * 512);
    body.write(text);
    return [header, body];
  });
  return new Uint8Array(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

function serve(packages: Record<string, Record<string, string>>): string[] {
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    const found = packages[String(input).split("/").pop()!.replace(".tar.gz", "")];
    return found ? new Response(gzipSync(tar(found))) : new Response("no", { status: 404 });
  }) as typeof fetch;
  return urls;
}

it("downloads what a project imports and what those packages import, once", async () => {
  const urls = serve({ "cetz-0.3.4": { "lib.typ": '#import "@preview/oxifmt:0.2.1": strfmt' }, "oxifmt-0.2.1": { "lib.typ": "#let strfmt = 1" } });
  const packages = createTypstPackages();
  const files = new Map([["main.typ", bytes('#import "@preview/cetz:0.3.4": canvas')]]);
  expect(await packages.load(files)).toEqual(new Map());
  await packages.load(files);
  expect(urls).toEqual(["https://packages.typst.org/preview/cetz-0.3.4.tar.gz", "https://packages.typst.org/preview/oxifmt-0.2.1.tar.gz"]);
  expect([...packages.get({ namespace: "preview", name: "oxifmt", version: "0.2.1" })!.keys()]).toEqual(["lib.typ"]);
  expect(packages.get({ namespace: "local", name: "oxifmt", version: "0.2.1" })).toBeUndefined();
});

it("says why a project's package could not be read, and leaves a package's own missing imports to the compiler", async () => {
  serve({ "cetz-0.3.4": { "manual.typ": '#import "@preview/gone:1.0.0": x' } });
  const failures = await createTypstPackages().load(new Map([["main.typ", bytes('#import "@preview/cetz:0.3.4": a\n#import "@preview/nope:9.9.9": b')]]));
  expect(failures).toEqual(new Map([["nope:9.9.9", "it is not on Typst Universe"]]));
});
