import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ILogger } from "@labshelf/core";
import { registerPaperLinkHandler } from "../../src/libraryUi/paperLink";

const url = "chrome-extension://abc/libraryPage/index.html?link=%s";

function setup(register = jest.fn()) {
  const log = { log: jest.fn() } as unknown as ILogger;
  registerPaperLinkHandler({ handlerUrl: url, register, log });
  return { register, log };
}

describe("registerPaperLinkHandler", () => {
  it("registers the page for web+labshelf", () => {
    expect(setup().register).toHaveBeenCalledWith("web+labshelf", url);
  });
  it("logs a refusal with its context and does not throw", () => {
    const { log } = setup(jest.fn(() => { throw new DOMException("denied", "SecurityError"); }));
    expect(log.log).toHaveBeenCalledWith("WARN", "library-link", expect.any(String), expect.objectContaining({ url, error: "SecurityError: denied" }));
  });
});

describe("manifests", () => {
  const read = (name: string) => JSON.parse(readFileSync(join(__dirname, "../..", name), "utf8")) as Record<string, unknown>;
  it("Firefox has no protocol_handlers any more: the site registers web+labshelf itself", () => {
    expect(read("manifest.firefox.json").protocol_handlers).toBeUndefined();
  });
  it("Chrome has no manifest key for it, so the page registers itself", () => {
    expect(read("manifest.chrome.json").protocol_handlers).toBeUndefined();
  });
});
