// Builds the HTML document a bundle-backed webview page loads: strict CSP, one stylesheet, one module script and the mount point.
import { cspImageSource, type CspImages } from "./cspImages.js";

export interface HtmlShellOptions {
  /** Fresh per render; the only inline script the CSP allows, also allowed for the stylesheets editors inject. Module files, including lazy chunks, load through `cspSource`. */
  nonce: string;
  /** `webview.cspSource`: scripts, styles, fonts and images load only from the extension. */
  cspSource: string;
  title: string;
  stylesheetUrl: string;
  scriptUrl: string;
  /** Which images the page may load beyond none: 'data' for pages that show thumbnails as data URIs, 'qmd' for pages that host qmd notes (also blob:, for chart export). */
  images?: CspImages;
  /** Also allow what pdf.js needs to draw PDF pages: its module worker from a blob, fetching it, WebAssembly, data fonts, and data: and blob: images. */
  pdfPages?: boolean;
  /** Also allow WebAssembly without the rest of pdfPages: the source editor's spell checker instantiates an inline wasm module. */
  wasm?: boolean;
  /** Allow inline style attributes and elements without the nonce: a page that hosts the PDF reader, whose pdf.js layers set styles inline. Drops the style nonce, since a nonce would switch 'unsafe-inline' off. */
  inlineStyles?: boolean;
  /** `data-*` attributes of the mount point, e.g. defaults the page reads before its first message. */
  rootData?: Readonly<Record<string, string>>;
}

export function renderHtmlShell(options: HtmlShellOptions): string {
  const { nonce, cspSource, images = "none", pdfPages = false, wasm: allowWasm = false, inlineStyles = false } = options;
  const imageSource = cspImageSource(cspSource, pdfPages ? "qmd" : images);
  const pdf = pdfPages ? ` worker-src ${cspSource} blob:; connect-src ${cspSource};` : "";
  const wasm = pdfPages || allowWasm ? " 'wasm-unsafe-eval'" : "";
  const fonts = pdfPages ? `${cspSource} data:` : cspSource;
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'${wasm} ${cspSource}; style-src ${inlineStyles ? "'unsafe-inline'" : `'nonce-${nonce}'`} ${cspSource};${imageSource}${pdf} font-src ${fonts};`;
  return renderShellDocument(csp, options);
}

/** The shell document around a given Content-Security-Policy; the webview shell and the deck shell differ only in their policy. */
export function renderShellDocument(csp: string, options: Pick<HtmlShellOptions, "nonce" | "title" | "stylesheetUrl" | "scriptUrl" | "rootData">): string {
  const { nonce, title, stylesheetUrl, scriptUrl } = options;
  const escape = (text: string): string => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const data = Object.entries(options.rootData ?? {}).map(([key, value]) => ` data-${key}="${escape(value)}"`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta http-equiv="Content-Security-Policy" content="${csp}"/>
<meta name="viewport" content="width=device-width,initial-scale=1.0"/>
<title>${title}</title>
<link rel="stylesheet" href="${stylesheetUrl}"/>
</head>
<body>
<div id="root"${data}></div>
<script nonce="${nonce}" type="module" src="${scriptUrl}"></script>
</body>
</html>`;
}
