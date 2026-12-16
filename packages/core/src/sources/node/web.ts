/** Adds a web page as it is now: its HTML kept as data, its readable text, and what it says about itself. */
// CONTRACT: documents/contracts/library-format.md#files-of-each-kind
import { deriveTextSha256Hex } from "../../hash/index.js";
import { hostOf } from "../../url/index.js";
import type { WebSource } from "../details.js";
import { SourceError, createItem, runAdd, type AddSourceOptions, type AddSourceOutcome, type SourcesEnv } from "./env.js";
import { fetchPublicPage } from "./webFetch.js";
import { createInertHtml, decodePage, derivePageMarkdown, deriveWebPageFacts, type WebPageFacts } from "./webText.js";

export interface AddWebInput extends AddSourceOptions {
  /** An http or https address on the public internet. */
  url: string;
  /** Replaces the title the page states. */
  title?: string | undefined;
}

const PAGE_HTML_FILE = "page.html";
const PAGE_MARKDOWN_FILE = "page.md";
const PAGE_TEXT_FILE = "page.txt";

interface Page { facts: WebPageFacts; textFile: string; text: string; html?: string }

function readPage(bytes: Uint8Array, contentType: string, url: string): Page {
  const decoded = decodePage(bytes, contentType);
  const type = contentType.split(";", 1)[0]!.trim().toLowerCase();
  if (type.includes("html") || (type === "" && /<html|<!doctype html/i.test(decoded.slice(0, 1024)))) {
    return { facts: deriveWebPageFacts(decoded, url), textFile: PAGE_MARKDOWN_FILE, text: derivePageMarkdown(decoded, url), html: createInertHtml(decoded) };
  }
  if (!type.startsWith("text/")) { throw new SourceError("invalid", `The address leads to a file (${type || "unknown type"}), not a web page`); }
  return { facts: {}, textFile: PAGE_TEXT_FILE, text: decoded };
}

export function addWeb(env: SourcesEnv, input: AddWebInput): Promise<AddSourceOutcome> {
  return runAdd(env, "web", async () => {
    const address = input.url.trim();
    const asked = env.deps.findPaper({ kind: "web", url: address });
    if (asked) { return { status: "duplicate", existingId: asked }; }
    const { url, contentType, bytes } = await fetchPublicPage(env, address, input.signal);
    const landed = env.deps.findPaper({ kind: "web", url });
    if (landed) { return { status: "duplicate", existingId: landed }; }
    const { facts: { title, description, ...facts }, textFile, text, html } = readPage(bytes, contentType, url);
    const source: WebSource = { kind: "web", url, capturedAt: env.ctx.now?.() ?? new Date().toISOString(), sha256: await deriveTextSha256Hex(text) };
    const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
    const record = await createItem(env, input, {
      kind: "web", source, sourceName: hostOf(url), foundDescription: description,
      fields: { title: input.title?.trim() || title || hostOf(url), url, ...facts },
      attachments: [...(html === undefined ? [] : [{ name: PAGE_HTML_FILE, bytes: encode(html) }]), { name: textFile, bytes: encode(text) }],
    });
    return { status: "added", record, notices: text.trim() ? [] : ["The page shows its text only through scripts, so no readable text was kept"] };
  });
}
