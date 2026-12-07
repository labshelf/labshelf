/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions": ["node", "node-addons"]}
 */
import type { ILogger } from "@labshelf/core";
import { installWebGlobals } from "../support/webBx";

jest.mock("../../src/platform/bx", () => jest.requireActual("../../src/platform/bx.web"));

import { attachPaperLinkHandling, registerPaperLinkHandler } from "../../src/libraryUi/paperLink";

beforeAll(() => installWebGlobals("https://labshelf.org/app/"));

const makeLog = (): ILogger => ({ log: jest.fn(), error: jest.fn() } as unknown as ILogger);

describe("6.1c the protocol handler", () => {
  it("registers web+labshelf on the app URL when the page attaches its link handling", () => {
    const register = jest.fn();
    Object.defineProperty(navigator, "registerProtocolHandler", { value: register, configurable: true });
    attachPaperLinkHandling(makeLog());
    expect(register).toHaveBeenCalledWith("web+labshelf", "https://labshelf.org/app/?link=%s");
  });

  it("logs a refusal with its context and does not throw", () => {
    const log = makeLog();
    const handlerUrl = "https://labshelf.org/app/?link=%s";
    registerPaperLinkHandler({ handlerUrl, register: () => { throw new DOMException("denied", "SecurityError"); }, log });
    expect(log.log).toHaveBeenCalledWith("WARN", "library-link", expect.any(String), expect.objectContaining({ url: handlerUrl, error: "SecurityError: denied" }));
  });
});
