// Chrome only: embeds the site in an iframe of the offscreen document and reports what storage the frame sees.
const bx = globalThis.chrome;
bx.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "offscreen.probe") return false;
  const frame = document.createElement("iframe");
  const origin = new URL(msg.frameUrl).origin;
  const timer = setTimeout(() => reply({ ok: false, error: "frame did not answer in 8 s" }), 8000);
  window.addEventListener("message", (e) => {
    if (e.origin !== origin || e.data?.ns !== "labshelf-frame") return;
    clearTimeout(timer);
    reply({ ok: true, frame: e.data.report });
  });
  frame.src = msg.frameUrl;
  document.body.append(frame);
  return true;
});
