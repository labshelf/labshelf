// Registers /app/sw.js from the library page; an external script because the site's CSP (script-src 'self') refuses inline ones.
if ("serviceWorker" in navigator) addEventListener("load", () => void navigator.serviceWorker.register("sw.js", { scope: "./" }));
