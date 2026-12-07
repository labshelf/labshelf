/** Pins the site socket's messages (helper.md#transport): strict readers for siteHello, pairRequest, siteAuth, unpair and their replies. */
import { PROTOCOL_VERSION, SITE_CAPABILITY } from "../../src/helper/helperMessages";
import { parseHelperMessage } from "../../src/helper/parseHelperMessage";
import { MAX_PAIR_LABEL_LENGTH, SITE_PORTS } from "../../src/helper/siteMessages";

const ENV = { v: PROTOCOL_VERSION, id: "1" };
const SECRET = "A".repeat(43);
const code = (raw: unknown, direction: "toHelper" | "toPage") => {
  const result = parseHelperMessage(raw, direction);
  return result.ok ? "ok" : result.code;
};

describe("site messages", () => {
  it("2.1a names the fixed port with its fallback range and the site capability", () => {
    expect(SITE_PORTS).toEqual([27183, 27184, 27185, 27186, 27187, 27188, 27189, 27190]);
    expect(SITE_CAPABILITY).toBe("site");
  });

  it("2.1b reads siteHello and pairRequest strictly", () => {
    expect(parseHelperMessage({ ...ENV, type: "siteHello" }, "toHelper")).toEqual({ ok: true, message: { ...ENV, type: "siteHello" } });
    expect(parseHelperMessage({ ...ENV, type: "pairRequest", label: "Firefox" }, "toHelper")).toEqual({ ok: true, message: { ...ENV, type: "pairRequest", label: "Firefox" } });
    expect(code({ ...ENV, type: "siteHello", extra: 1 }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairRequest" }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairRequest", label: "" }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairRequest", label: "x".repeat(MAX_PAIR_LABEL_LENGTH + 1) }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairRequest", label: "a\nb" }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairRequest", label: "Chrome", origin: "https://evil.example" }, "toHelper")).toBe("invalid-field");
  });

  it("2.1b reads pairResult as a secret or a named refusal", () => {
    expect(code({ ...ENV, type: "pairResult", ok: true, pairingId: "p1", secret: SECRET }, "toPage")).toBe("ok");
    for (const reason of ["refused", "busy", "rate_limited"]) {
      expect(code({ ...ENV, type: "pairResult", ok: false, reason }, "toPage")).toBe("ok");
    }
    expect(code({ ...ENV, type: "pairResult", ok: false, reason: "other" }, "toPage")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairResult", ok: false, reason: "refused", secret: SECRET }, "toPage")).toBe("invalid-field");
    expect(code({ ...ENV, type: "pairResult", ok: true, pairingId: "p1", secret: "short" }, "toPage")).toBe("invalid-field");
  });

  it("2.1c reads siteAuth, unpair and the replies strictly", () => {
    expect(parseHelperMessage({ ...ENV, type: "siteAuth", pairingId: "p1", secret: SECRET }, "toHelper"))
      .toEqual({ ok: true, message: { ...ENV, type: "siteAuth", pairingId: "p1", secret: SECRET } });
    expect(code({ ...ENV, type: "siteAuth", pairingId: "p1", secret: `${SECRET}=` }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "siteAuth", pairingId: "p/1", secret: SECRET }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "siteAuth", secret: SECRET }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "unpair" }, "toHelper")).toBe("ok");
    expect(code({ ...ENV, type: "unpair", pairingId: "p1" }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV, type: "siteAuthResult", ok: true }, "toPage")).toBe("ok");
    expect(code({ ...ENV, type: "siteAuthResult", ok: false }, "toPage")).toBe("invalid-field");
    expect(parseHelperMessage({ ...ENV, type: "siteHelloReply", helperId: "h1", version: "0.7.0" }, "toPage"))
      .toEqual({ ok: true, message: { ...ENV, type: "siteHelloReply", helperId: "h1", version: "0.7.0" } });
    expect(code({ ...ENV, type: "siteHelloReply", helperId: "h1", version: "0.7.0", paired: true }, "toPage")).toBe("invalid-field");
  });
});
