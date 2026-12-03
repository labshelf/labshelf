/** Converts bytes to and from canonical padded base64 on any runtime that has btoa and atob. */

const CHARS_PER_CALL = 0x8000;

// Padded, standard alphabet, and the bits a pad hides are zero, so every byte string has exactly one encoding.
// PLATFORM: a repeated group like (?:[...]{4})* overflows V8's regex stack on a multi-megabyte string, so the body is a flat class and the padded last quad is checked alone.
const BASE64_BODY = /^[A-Za-z0-9+/]*$/;
const PADDED_QUAD = /^(?:[A-Za-z0-9+/][AQgw]==|[A-Za-z0-9+/]{2}[AEIMQUYcgkosw048]=)$/;

export function isCanonicalBase64(text: string): boolean {
  if (text.length % 4 !== 0) return false;
  if (!text.endsWith("=")) return BASE64_BODY.test(text);
  return BASE64_BODY.test(text.slice(0, -4)) && PADDED_QUAD.test(text.slice(-4));
}

/** Gives the binary string, one char code per byte, that btoa and the Latin-1 web APIs take. */
export function bytesToBinary(bytes: Uint8Array): string {
  let binary = "";
  // PLATFORM: String.fromCharCode spreads its arguments on the stack, so large buffers convert in slices.
  for (let i = 0; i < bytes.length; i += CHARS_PER_CALL) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHARS_PER_CALL));
  }
  return binary;
}

export function bytesToBase64(bytes: Uint8Array): string {
  return btoa(bytesToBinary(bytes));
}

/** Throws when `text` is not canonical padded base64; atob alone accepts unpadded and non-zero pad bits. */
export function base64ToBytes(text: string): Uint8Array {
  if (!isCanonicalBase64(text)) { throw new Error(`Not canonical base64 (${text.length} characters)`); }
  return decodeCheckedBase64(text);
}

/** Decodes base64 a caller already checked (flat character class, length a multiple of 4); unlike base64ToBytes it skips the canonical-form check. */
export function decodeCheckedBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) { bytes[i] = binary.charCodeAt(i); }
  return bytes;
}
