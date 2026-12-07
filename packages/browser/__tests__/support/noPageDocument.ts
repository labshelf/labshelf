// Importing libraryPage boots the page, which fails without a DOM and then looks for the root element to mount the access banner. Call this right after
// that import: an empty document lets the failure end quietly instead of rejecting outside any test, and it comes after the imports because libraries
// that find a document expect a whole one. The returned function removes it again.
export function stubBootDocument(): () => void {
  const had = "document" in globalThis;
  if (!had) Object.defineProperty(globalThis, "document", { value: { getElementById: () => null }, configurable: true, writable: true });
  return () => { if (!had) delete (globalThis as { document?: unknown }).document; };
}
