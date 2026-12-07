// Spike 1.2: OPFS sync access handle in a dedicated worker (the only place createSyncAccessHandle exists).
self.onmessage = async () => {
  const report = {};
  try {
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle("sync-probe.bin", { create: true });
    report.hasCreateSyncAccessHandle = typeof fh.createSyncAccessHandle === "function";
    report.hasCreateWritableInWorker = typeof fh.createWritable === "function";
    const h = await fh.createSyncAccessHandle();
    const data = new Uint8Array(1024 * 1024).fill(7);
    const t0 = performance.now();
    h.truncate(0); h.write(data, { at: 0 }); h.flush();
    report.syncWrite1MBms = +(performance.now() - t0).toFixed(2);
    report.syncSize = h.getSize();
    h.close();
    await root.removeEntry("sync-probe.bin");
  } catch (err) { report.error = `${err.name}: ${err.message}`; }
  self.postMessage(report);
};
