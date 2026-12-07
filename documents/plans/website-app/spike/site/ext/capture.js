// Stands in for the popup's Save: sends one capture to the background, which queues it and relays it to the site.
const bx = globalThis.browser ?? globalThis.chrome;
const q = new URLSearchParams(location.search);
const paper = { title: q.get("title") ?? "Untitled", doi: q.get("doi") ?? undefined, pdfBytes: Number(q.get("pdf") ?? 0) };
bx.runtime.sendMessage({ type: "capture", paper }).then((r) => {
  document.getElementById("out").textContent = JSON.stringify(r);
  document.title = "done";
  globalThis.__result = r;
});
