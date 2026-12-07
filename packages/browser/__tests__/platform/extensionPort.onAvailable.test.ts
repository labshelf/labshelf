/**
 * @jest-environment jsdom
 *
 * Spec 8.5: the bridge tells its listeners once, the moment the handshake ends, so extension-only actions show without a reload.
 */
jest.mock("../../src/platform/bx", () => ({ bx: { site: true }, sendRuntime: jest.fn() }));
import { BRIDGE_EXT, createBridgePort } from "../../src/platform/extensionPort";

function answerReady(nonce: string): void {
  window.dispatchEvent(new MessageEvent("message", { source: window, data: { source: BRIDGE_EXT, nonce, type: "ready" } }));
}

describe("onAvailable", () => {
  it("8.5 fires once after the handshake, not before and not on a repeat ready", () => {
    const port = createBridgePort(window, "n1");
    const listener = jest.fn();
    port.onAvailable(listener);
    expect(listener).not.toHaveBeenCalled();
    answerReady("n1");
    answerReady("n1");
    expect(listener).toHaveBeenCalledTimes(1);
    port.close();
  });

  it("8.5 ignores a ready with another nonce", () => {
    const port = createBridgePort(window, "n2");
    const listener = jest.fn();
    port.onAvailable(listener);
    answerReady("other");
    expect(listener).not.toHaveBeenCalled();
    port.close();
  });

  it("8.5 calls a listener added after the handshake at once, and an unsubscribed one never", () => {
    const port = createBridgePort(window, "n3");
    const gone = jest.fn();
    port.onAvailable(gone)();
    answerReady("n3");
    const late = jest.fn();
    port.onAvailable(late);
    expect(late).toHaveBeenCalledTimes(1);
    expect(gone).not.toHaveBeenCalled();
    port.close();
  });
});
