/// <reference lib="dom" />
// The PDFs the LabShelf Editor webview shows, and Cite from Library's ports, as requests to the extension host (bridges.ts):
// the pdf.js assets every page shares, PDF bytes sent as base64 (a paper's, a deck's built one), the citation scope store,
// and what a paste from another application asks: a pasted image saved under figures/ and a pasted identifier's paper added.
import type { SourceEditorDeps } from "@labshelf/core/sourceEditor";
import { base64ToBytes, bytesToBase64, type CitationScopeRecord, type PaperRecord } from "@labshelf/core";
import type { HostPorts } from "./hostPorts.js";

type PdfSource = NonNullable<ReturnType<NonNullable<SourceEditorDeps["pdfOf"]>>>;
type PdfMethod = "deckPdf" | "deckStylePreview" | "paperPdf";

/** The PDF a request answers as base64; undefined when the host answers none. */
export async function requestPdfBytes(ports: Pick<HostPorts, "request">, method: PdfMethod, params: Record<string, unknown>): Promise<ArrayBuffer | undefined> {
  const data = await ports.request(method, params);
  return typeof data === "string" ? base64ToBytes(data).slice().buffer : undefined;
}

/** The pdf.js assets of the page; a host without pdf.js rejects, and nothing that needs them can open. */
export async function requestPdfAssets(ports: Pick<HostPorts, "request">): Promise<PdfSource["assets"]> {
  return await ports.request("pdfAssets", {}) as PdfSource["assets"];
}

export type CitationPorts = Required<Pick<SourceEditorDeps, "pdfOf" | "scopesOf" | "libraryCitation" | "saveAsset" | "importByIdentifier">>;

/**
 * Cite from Library and the cite hover over the host: a paper's PDF once pdf.js is known (none before), the scope records of
 * a file, read once and again after each saved scope, and the save. The host brings the cited paper into the bibliography
 * when it saves the scope, so refreshBibliography asks for nothing more. A pasted image and a pasted identifier's import go
 * to the host as they are.
 */
export function createCitationPorts(ports: Pick<HostPorts, "request">): CitationPorts {
  let assets: PdfSource["assets"] | undefined;
  void requestPdfAssets(ports).then((found) => { assets = found; }, () => undefined);
  const scopes = new Map<string, Promise<readonly CitationScopeRecord[]>>();
  return {
    pdfOf: (paper) => assets && {
      assets,
      readBytes: async () => {
        const bytes = await requestPdfBytes(ports, "paperPdf", { paperId: paper.id });
        if (!bytes) { throw new Error(`No PDF of ${paper.title}`); }
        return bytes;
      },
    },
    scopesOf: (file) => {
      let records = scopes.get(file);
      if (!records) {
        records = ports.request("citationScopes", { file }).then((value) => (Array.isArray(value) ? value as CitationScopeRecord[] : []), () => []);
        scopes.set(file, records);
      }
      return records;
    },
    libraryCitation: {
      saveScope: async (record) => {
        try {
          await ports.request("saveCitationScope", { record });
        } finally {
          scopes.delete(record.file);
        }
      },
      refreshBibliography: async () => undefined,
    },
    saveAsset: async (name, bytes) => {
      const answer = await ports.request("saveAsset", { name, base64: bytesToBase64(bytes) }) as { path?: unknown } | undefined;
      if (typeof answer?.path !== "string") { throw new Error("The host saved no image."); }
      return answer.path;
    },
    importByIdentifier: async (input) => await ports.request("importPaper", { input }) as PaperRecord,
  };
}
