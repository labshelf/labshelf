// Spike 1.2: serves page/ under /app/ on http://localhost:8780 and, given a cert, https on 8743 (mapped to labshelf.org).
// Usage: node server.mjs [certDir]. Throwaway.
import { createServer } from "node:http";
import { createServer as createHttps } from "node:https";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = join(import.meta.dirname, "page");
const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json" };
async function serve(req, res) {
  const path = new URL(req.url, "http://x").pathname;
  if (path === "/other") { res.writeHead(200, { "content-type": "text/html" }); return res.end("<script>console.log('[page] outside /app/', location.href)</script>"); }
  if (!path.startsWith("/app/")) { res.writeHead(302, { location: "/app/" }); return res.end(); }
  const rel = normalize(path.slice(5) || "index.html").replace(/^(\.\.[/\\])+/, "");
  try {
    const body = await readFile(join(root, rel.endsWith("/") || rel === "." ? "index.html" : rel));
    res.writeHead(200, { "content-type": types[extname(rel)] ?? "text/html", "cache-control": "no-store" });
    res.end(body);
  } catch { res.writeHead(404); res.end("not found"); }
}
createServer(serve).listen(8780, "127.0.0.1", () => console.log("http on 8780"));
const certDir = process.argv[2];
if (certDir) {
  const [key, cert] = await Promise.all([readFile(join(certDir, "key.pem")), readFile(join(certDir, "cert.pem"))]);
  createHttps({ key, cert }, serve).listen(8743, "127.0.0.1", () => console.log("https on 8743"));
}
