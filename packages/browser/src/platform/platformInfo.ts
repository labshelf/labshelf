// Reads the operating system from the page, so the website needs no extension API for it.

/**
 * The operating system in the words of `runtime.getPlatformInfo()` ("mac", "win", "linux", else "other"), read from the page so the
 * website needs no extension API. `navigator.userAgentData` answers where it exists (Chromium); Firefox and Safari fall back to the user agent.
 */
export function readPlatformInfo(nav: Navigator): { os: string } {
  const platform = (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? "";
  const text = `${platform} ${platform ? "" : nav.userAgent}`;
  if (/mac/i.test(text) && !/iphone|ipad/i.test(text)) return { os: "mac" };
  if (/win/i.test(text) && !/darwin/i.test(text)) return { os: "win" };
  if (/linux|x11|cros/i.test(text) && !/android/i.test(text)) return { os: "linux" };
  return { os: "other" };
}
