// SPIKE (throwaway): serves the test page as https://labshelf.org on 127.0.0.1:8443 with the throwaway cert,
// plus a CONNECT proxy on 127.0.0.1:8444 that tunnels labshelf.org:443 to it (Firefox has no host-resolver-rules with a port).
import { createServer as createHttps } from "node:https";
import { createServer as createHttp } from "node:http";
import { connect } from "node:net";
import { readFileSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const LOG = process.argv[2];
const log = (o) => { const l = JSON.stringify({ t: new Date().toISOString(), ...o }); console.log(l); if (LOG) appendFileSync(LOG, l + "\n"); };
const files = {
  "/spike/helper/": ["page.html", "text/html"],
  "/spike/helper/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/spike/helper/sw.js": ["sw.js", "text/javascript"],
  "/spike/helper/icon.svg": ["icon.svg", "image/svg+xml"],
};
createHttps({ key: readFileSync(here + "cert/key.pem"), cert: readFileSync(here + "cert/cert.pem") }, (req, res) => {
  const path = req.url.split("?")[0];
  log({ event: "get", path, host: req.headers.host });
  const f = files[path];
  if (!f) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": f[1], "cache-control": "no-store" }).end(readFileSync(here + f[0]));
}).listen(8443, "127.0.0.1", () => log({ event: "site listening", port: 8443 }));

createHttp((_q, res) => res.writeHead(400).end()).on("connect", (req, client, head) => {
  log({ event: "proxy CONNECT", target: req.url });
  if (req.url !== "labshelf.org:443") { client.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
  const upstream = connect(8443, "127.0.0.1", () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head); upstream.pipe(client); client.pipe(upstream);
  });
  upstream.on("error", () => client.destroy()); client.on("error", () => upstream.destroy());
}).listen(8444, "127.0.0.1", () => log({ event: "proxy listening", port: 8444 }));
