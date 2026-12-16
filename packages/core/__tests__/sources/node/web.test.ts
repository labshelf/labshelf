/** Web pages: which addresses are fetched, what is stored, and what the page says about itself. */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

import { addWeb } from "../../../src/sources/node/index";
import { isForbiddenAddress, isPublicAddress } from "../../../src/sources/node/hostAddresses";
import { requestPage } from "../../../src/sources/node/pageRequest";
import { makeSourcesHarness, type SourcesHarness } from "./sourcesHarness";

let h: SourcesHarness;
let asked: string[];
let connected: string[];
const answers = new Map<string, () => Response>();

beforeEach(async () => {
  asked = [];
  connected = [];
  answers.clear();
  h = await makeSourcesHarness({
    lookup: async (host) => [{ address: host === "inside.test" ? "10.0.0.5" : "93.184.216.34", family: 4 }],
    requestPage: async (url, { addresses }) => {
      asked.push(url);
      connected.push(...addresses.map(({ address }) => address));
      return answers.get(url)?.() ?? new Response("", { status: 404 });
    },
  });
});
afterEach(() => fs.rm(h.root, { recursive: true, force: true }));

const html = (body: string, type = "text/html; charset=utf-8") => () => new Response(body, { headers: { "content-type": type } });
const redirect = (to: string) => () => new Response(null, { status: 302, headers: { location: to } });

const PAGE = `<!doctype html><html><head><title>Feature Visualization | Distill</title>
<meta property="og:title" content="Feature &amp; Visualization"><meta name="author" content="Chris Olah, Ludwig Schubert">
<meta property="article:published_time" content="2017-11-07T10:00:00Z"><meta name="description" content="How networks see."></head>
<body><nav>Menu</nav><script>steal()</script><h1>Features</h1><p>See <a href="/more">more</a> and <a href="javascript:steal()">this</a>, &lt;b&gt;.</p></body></html>`;

describe("addWeb", () => {
  it("stores the page as inert HTML and as Markdown, with the facts of its meta tags", async () => {
    answers.set("https://distill.test/pub?x=1", html(PAGE));
    const record = await h.add(addWeb(h.env, { url: "https://distill.test/pub?x=1#part" }));

    const text = await fs.readFile(path.join(record.path, "page.md"), "utf8");
    expect(text).toBe("# Features\n\nSee [more](https://distill.test/more) and this, \\&lt;b>.".replace("\\&", "&"));
    expect(await h.readMeta(record)).toMatchObject({
      kind: "web", title: "Feature & Visualization", authors: ["Chris Olah", "Ludwig Schubert"], year: 2017, description: "How networks see.", descriptionBy: "source",
      source: "distill.test", sourceIdentity: { url: "https://distill.test/pub?x=1", capturedAt: "2026-01-02T03:04:05.000Z", sha256: createHash("sha256").update(text).digest("hex") },
    });
    const stored = await fs.readFile(path.join(record.path, "page.html"), "utf8");
    expect(stored).toMatch(/^<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'/);
    expect(stored).toContain("steal()");

    expect(await addWeb(h.env, { url: "https://DISTILL.test/pub?x=1" })).toEqual({ status: "duplicate", existingId: record.id });
    expect(asked).toHaveLength(1);
  });

  it("decodes the charset the page declares, and keeps plain text as page.txt", async () => {
    answers.set("https://old.test/", () => new Response(Buffer.from("<meta charset=iso-8859-1><title>Caf\xe9 society</title><p>Caf\xe9</p>", "latin1"), { headers: { "content-type": "text/html" } }));
    answers.set("https://plain.test/a.txt", html("hello\n", "text/plain"));

    expect((await h.add(addWeb(h.env, { url: "https://old.test/" }))).title).toBe("Café society");
    const plain = await h.add(addWeb(h.env, { url: "https://plain.test/a.txt" }));
    expect((await fs.readdir(plain.path)).sort()).toEqual(["bib.bib", "metadata.yaml", "notes.qmd", "page.txt"]);
  });

  it.each(["file:///etc/passwd", "ftp://a.test/", "https://me:pw@a.test/", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "http://inside.test/"])("refuses %s without fetching", async (url) => {
    expect(await addWeb(h.env, { url })).toMatchObject({ status: "failed", code: "invalid" });
    expect(asked).toEqual([]);
  });

  it("checks every redirect", async () => {
    answers.set("https://a.test/", redirect("http://169.254.169.254/latest"));
    answers.set("https://loop.test/", redirect("https://loop.test/"));
    answers.set("https://short.test/", redirect("https://distill.test/long"));
    answers.set("https://distill.test/long", html(PAGE));

    expect(await addWeb(h.env, { url: "https://a.test/" })).toMatchObject({ status: "failed", code: "invalid" });
    expect(await addWeb(h.env, { url: "https://loop.test/" })).toMatchObject({ status: "failed", code: "origin-unreachable" });
    expect((await h.add(addWeb(h.env, { url: "https://short.test/" }))).url).toBe("https://distill.test/long");
  });

  it("connects to the address it checked when the name changes its address right after, also after a redirect", async () => {
    const turns = new Map<string, number>();
    const lookup = async (host: string) => {
      turns.set(host, (turns.get(host) ?? 0) + 1);
      return [{ address: turns.get(host) === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }];
    };
    answers.set("https://first.test/", redirect("https://second.test/"));
    answers.set("https://second.test/", html(PAGE));
    answers.set("https://back.test/", redirect("https://back.test/again"));

    await h.add(addWeb({ ...h.env, lookup }, { url: "https://first.test/" }));
    expect(connected).toEqual(["93.184.216.34", "93.184.216.34"]);
    expect([...turns.values()]).toEqual([1, 1]);
    // The second hop to the same name asks again and is refused before anything connects.
    expect(await addWeb({ ...h.env, lookup }, { url: "https://back.test/" })).toMatchObject({ status: "failed", code: "invalid" });
    expect(asked).not.toContain("https://back.test/again");
  });

  it("refuses a name with one public and one private address", async () => {
    const lookup = async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }];
    expect(await addWeb({ ...h.env, lookup }, { url: "https://mixed.test/" })).toMatchObject({ status: "failed", code: "invalid" });
    expect(asked).toEqual([]);
  });

  it("fails on a file, an error page and a page over the limit, and adds nothing", async () => {
    answers.set("https://a.test/x.pdf", html("%PDF-", "application/pdf"));
    answers.set("https://a.test/big", html("x".repeat(2000)));
    const env = { ...h.env, limits: { pageBytes: 1000 } };

    expect(await addWeb(env, { url: "https://a.test/x.pdf" })).toMatchObject({ code: "invalid" });
    expect(await addWeb(env, { url: "https://a.test/none" })).toMatchObject({ code: "origin-unreachable" });
    expect(await addWeb(env, { url: "https://a.test/big" })).toMatchObject({ code: "too-large" });
    expect(await fs.readdir(h.env.ctx.papersRoot)).toEqual([]);
  });
});

describe("requestPage", () => {
  let server: Server;
  let base: string;
  beforeEach(async () => {
    server = createServer((request, response) => {
      switch (request.url) {
        case "/zip": response.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(`host ${request.headers.host}`)); break;
        case "/move": response.writeHead(302, { location: "/zip", "set-cookie": "a=1" }).end(); break;
        case "/odd": response.writeHead(999).end("no"); break;
        case "/cut": response.writeHead(200, { "content-length": "100" }); response.write("part"); setTimeout(() => request.socket.destroy(), 20); break;
        default: break;
      }
    });
    await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
    base = `http://name-that-does-not-exist.invalid:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => { server.closeAllConnections(); server.close(); });
  const options = { addresses: [{ address: "127.0.0.1", family: 4 }], signal: AbortSignal.timeout(5000) };

  it("connects to the given address without resolving the name, and decompresses", async () => {
    const answer = await requestPage(`${base}/zip`, options);
    expect(answer.status).toBe(200);
    expect(await new Response(answer.body).text()).toBe(`host ${new URL(base).host}`);
  });

  it("hands a redirect and an unusual status over as they are", async () => {
    const moved = await requestPage(`${base}/move`, options);
    expect([moved.status, moved.headers.get("location"), moved.headers.get("set-cookie")]).toEqual([302, "/zip", null]);
    await moved.body?.cancel();
    expect((await requestPage(`${base}/odd`, options)).status).toBe(999);
  });

  it("fails on a body that breaks off, and stops when aborted", async () => {
    const answer = await requestPage(`${base}/cut`, options);
    await expect(new Response(answer.body).text()).rejects.toThrow();
    const stop = new AbortController();
    const pending = requestPage(`${base}/silent`, { ...options, signal: stop.signal });
    stop.abort();
    await expect(pending).rejects.toThrow(/abort/i);
  });
});

it("knows which addresses nothing is downloaded from", () => {
  expect(["127.0.0.1", "127.8.8.8", "0.0.0.0", "169.254.169.254", "100.100.100.200", "::", "::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:a9fe:a9fe", "fd00:ec2::254", "2002:7f00:1::", "nonsense"].filter((address) => !isForbiddenAddress(address))).toEqual([]);
  expect(["10.1.2.3", "192.168.1.1", "172.16.0.1", "fd12::1", "8.8.8.8", "2606:4700::1111"].filter(isForbiddenAddress)).toEqual([]);
});

it("knows which addresses are public", () => {
  expect(["8.8.8.8", "2606:4700::1111"].every(isPublicAddress)).toBe(true);
  expect(["192.168.1.1", "100.64.0.1", "fe80::1", "fd00::1", "::ffff:8.8.8.8", "203.0.113.1", "2001:db8::1", "2002:a00:1::", "nonsense"].some(isPublicAddress)).toBe(false);
});
