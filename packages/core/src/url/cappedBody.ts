/** Reads a response body up to a size limit, so a server cannot fill the memory. */
import { joinBytes } from "../encoding/index.js";

/** @returns the whole body, or undefined when it declares or sends more than `maxBytes` (the rest is cancelled) */
export async function readCappedBody(response: Pick<Response, "headers" | "body">, maxBytes: number): Promise<Uint8Array | undefined> {
  const reader = response.body?.getReader();
  if (Number(response.headers.get("content-length") ?? "0") > maxBytes) {
    void reader?.cancel().catch(() => undefined);
    return undefined;
  }
  if (!reader) { return new Uint8Array(0); }
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) { return joinBytes(parts); }
    total += value.length;
    if (total > maxBytes) {
      void reader.cancel().catch(() => undefined);
      return undefined;
    }
    parts.push(value);
  }
}
