// Pins the helper's AI key record messages: the strict parsers (no field beyond provider, app and date), the capability, the handlers over a
// temp records file (missing file, normalized read, atomic write) and the client methods over a fake helper.
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ILogger } from "../../../src/ports/index.js";
import { AI_KEY_RECORDS_CAPABILITY, PROTOCOL_VERSION, type ToHelperMessage, type ToPageMessage } from "../../../src/helper/helperMessages.js";
import { parseHelperMessage } from "../../../src/helper/parseHelperMessage.js";
import { helperCanKeepAiKeyRecords } from "../../../src/helper/helperPaths.js";
import { createNativeLatexHelper } from "../../../src/helper/helperClient.js";
import { HELPER_CAPABILITIES } from "../../../src/helper/node/helperHandlers.js";
import { createAiKeyRecordHandlers } from "../../../src/helper/node/aiKeyRecordHandlers.js";
import { FakeHelper, fakeLogger, type FakeSocket } from "../fakeHelperClient.js";

const ENV = (id: string) => ({ v: PROTOCOL_VERSION, id });
const logger: ILogger = { log: async () => undefined, error: async () => undefined };
const RECORD = { provider: "anthropic", app: "vscode", addedOn: "2026-12-04" } as const;
const code = (raw: unknown, direction: "toHelper" | "toPage") => {
  const result = parseHelperMessage(raw, direction);
  return result.ok ? "ok" : result.code;
};

describe("AI key record message parsing", () => {
  it("accepts a read and a write of records with provider, app and date only", () => {
    expect(code({ ...ENV("1"), type: "aiKeyRecordsRead" }, "toHelper")).toBe("ok");
    expect(parseHelperMessage({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [RECORD], hidden: { browser: ["openai"] } }, "toHelper"))
      .toEqual({ ok: true, message: { ...ENV("1"), type: "aiKeyRecordsWrite", records: [RECORD], hidden: { browser: ["openai"] } } });
    expect(parseHelperMessage({ ...ENV("2"), type: "aiKeyRecords", records: [] }, "toPage")).toEqual({ ok: true, message: { ...ENV("2"), type: "aiKeyRecords", records: [] } });
  });

  it("refuses any field that could carry a key, and malformed records", () => {
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [{ ...RECORD, key: "sk-ant-secret" }] }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [RECORD], key: "sk-ant-secret" }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [RECORD], hidden: { browser: ["openai"], secret: [] } }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [{ ...RECORD, addedOn: "sk-ant-secret" }] }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [{ ...RECORD, provider: "nope" }] }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [{ ...RECORD, app: "terminal" }] }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite" }, "toHelper")).toBe("invalid-field");
    expect(code({ ...ENV("1"), type: "aiKeyRecordsWrite", records: Array.from({ length: 65 }, () => RECORD) }, "toHelper")).toBe("limit");
    expect(code({ ...ENV("1"), type: "aiKeyRecords", records: [{ ...RECORD, hash: "abc" }] }, "toPage")).toBe("invalid-field");
  });

  it("announces aiKeyRecords in every ready", () => {
    expect(HELPER_CAPABILITIES).toContain(AI_KEY_RECORDS_CAPABILITY);
    const ready = { state: "ready" as const, helperVersion: "1", host: "helper" as const, tex: { source: "none" as const, complete: false } };
    expect(helperCanKeepAiKeyRecords({ ...ready, capabilities: [AI_KEY_RECORDS_CAPABILITY] })).toBe(true);
    expect(helperCanKeepAiKeyRecords(ready)).toBe(false);
  });
});

describe("AI key record handlers", () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "ls-ai-records-"));
    file = path.join(dir, "state", "ai-key-records.json");
  });
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

  const call = async (message: ToHelperMessage) => {
    const sent: ToPageMessage[] = [];
    const handlers = createAiKeyRecordHandlers({ file, logger });
    await handlers[message.type as keyof typeof handlers]!(message, (reply) => { sent.push(reply); });
    return sent;
  };

  it("reads no records when the file is missing or not JSON", async () => {
    expect(await call({ ...ENV("1"), type: "aiKeyRecordsRead" })).toEqual([{ ...ENV("1"), type: "aiKeyRecords", records: [] }]);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "{not json");
    expect(await call({ ...ENV("2"), type: "aiKeyRecordsRead" })).toEqual([{ ...ENV("2"), type: "aiKeyRecords", records: [] }]);
  });

  it("normalizes what it reads, dropping malformed entries", async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ records: [RECORD, { provider: "x" }], hidden: { browser: ["openai", "bogus"] } }));
    expect(await call({ ...ENV("1"), type: "aiKeyRecordsRead" })).toEqual([{ ...ENV("1"), type: "aiKeyRecords", records: [RECORD], hidden: { browser: ["openai"] } }]);
  });

  it("writes the records, creating the folder, and replies what it stored", async () => {
    const reply = await call({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [RECORD], hidden: { vscode: ["openai"] } });
    expect(reply).toEqual([{ ...ENV("1"), type: "aiKeyRecords", records: [RECORD], hidden: { vscode: ["openai"] } }]);
    expect(JSON.parse(await fs.readFile(file, "utf8"))).toEqual({ records: [RECORD], hidden: { vscode: ["openai"] } });
    expect((await fs.readdir(path.dirname(file))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("answers an error when the file cannot be written", async () => {
    await fs.writeFile(path.join(dir, "state"), "a file where the folder should be");
    const [reply] = await call({ ...ENV("1"), type: "aiKeyRecordsWrite", records: [RECORD] });
    expect(reply).toMatchObject({ type: "error", code: "ai-key-records-failed" });
  });
});

type Envelope = Record<string, any>;

/** A FakeHelper that keeps the records in memory as a helper with the capability does. */
class RecordsFakeHelper extends FakeHelper {
  stored: Envelope = { records: [] };

  override answer(socket: FakeSocket, m: Envelope, payload: Uint8Array = new Uint8Array(0)): void {
    super.answer(socket, m, payload);
    queueMicrotask(() => {
      if (m.type === "aiKeyRecordsWrite") { this.stored = { records: m.records, ...(m.hidden ? { hidden: m.hidden } : {}) }; }
      if (m.type === "aiKeyRecordsRead" || m.type === "aiKeyRecordsWrite") { socket.deliver({ id: m.id, type: "aiKeyRecords", ...this.stored }); }
    });
  }
}

function clientSetup(capabilities: string[]) {
  const fake = new RecordsFakeHelper();
  fake.capabilities = capabilities;
  const helper = createNativeLatexHelper({
    logger: fakeLogger(), extensionVersion: "0.1.0", origin: "chrome-extension://abc", connectNative: () => fake, openSocket: fake.openSocket,
  });
  return { fake, helper };
}

describe("AI key records on the client", () => {
  it("writes the records over the socket and reads them back", async () => {
    const { fake, helper } = clientSetup([AI_KEY_RECORDS_CAPABILITY]);
    await helper.connect();
    expect(await helper.aiKeyRecordsRead()).toEqual({ records: [] });
    expect(await helper.aiKeyRecordsWrite({ records: [RECORD], hidden: { browser: ["gemini"] } })).toEqual({ records: [RECORD], hidden: { browser: ["gemini"] } });
    const sent = fake.sockets.flatMap((s) => s.sent).filter((s) => s.message.type === "aiKeyRecordsWrite");
    expect(sent[0]!.message).toMatchObject({ type: "aiKeyRecordsWrite", records: [RECORD], hidden: { browser: ["gemini"] } });
    expect(await helper.aiKeyRecordsRead()).toEqual({ records: [RECORD], hidden: { browser: ["gemini"] } });
  });

  it("refuses with an update sentence when the helper lacks the capability", async () => {
    const { helper } = clientSetup(["ocr"]);
    await helper.connect();
    await expect(helper.aiKeyRecordsRead()).rejects.toThrow("Update LabShelf Helper");
  });
});
