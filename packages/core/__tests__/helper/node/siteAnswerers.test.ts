/** Pins createSiteAnswerers (helper.md#transport): one helper session per authenticated site socket, torn down when that socket closes. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PROTOCOL_VERSION } from "../../../src/helper/helperMessages.js";
import type { HelperHostOptions } from "../../../src/helper/node/runHelperHost.js";

const closeAlls: jest.Mock[] = [];
jest.mock("../../../src/helper/node/helperProjects.js", () => {
  const actual = jest.requireActual("../../../src/helper/node/helperProjects.js");
  return {
    ...actual,
    createLibraryProjects: (...args: unknown[]) => {
      const projects = actual.createLibraryProjects(...args);
      const closeAll = jest.fn(() => projects.closeAll());
      closeAlls.push(closeAll);
      return { ...projects, closeAll };
    },
  };
});

import { createSiteAnswerers } from "../../../src/helper/node/runHelperHost.js";

const logger = { log: jest.fn(async () => {}), error: jest.fn(async () => {}), redact: jest.fn() } as unknown as HelperHostOptions["logger"];
let dataDir: string;
const options = (): HelperHostOptions => ({ dataDir, logger, helperVersion: "0.2.0", host: "helper", args: [], typstWasm: async () => new Uint8Array() });

/** Sends an unknown message type, which the dispatcher answers with an error frame; resolves with the reply. */
function probe(answerer: { handle: (envelope: Record<string, unknown>, payload: Uint8Array, send: (message: Record<string, unknown>) => void) => void }): Promise<Record<string, unknown>> {
  return new Promise((resolve) => answerer.handle({ v: PROTOCOL_VERSION, id: "probe", type: "nonsense" }, new Uint8Array(), resolve));
}

beforeEach(async () => {
  closeAlls.length = 0;
  dataDir = await mkdtemp(join(tmpdir(), "site-answerers-"));
});
afterEach(() => rm(dataDir, { recursive: true, force: true }));

describe("createSiteAnswerers", () => {
  it("2.3a builds one session per answerer and closes only the closed socket's session", async () => {
    const sockets = createSiteAnswerers(options());
    const first = sockets.answerer();
    const second = sockets.answerer();
    expect(closeAlls).toHaveLength(2);
    await first.close?.();
    expect(closeAlls[0]).toHaveBeenCalledTimes(1);
    expect(closeAlls[1]).not.toHaveBeenCalled();
    expect(await probe(second)).toMatchObject({ id: "probe", type: "error" });
    await sockets.dispose();
    expect(closeAlls[0]).toHaveBeenCalledTimes(1);
    expect(closeAlls[1]).toHaveBeenCalledTimes(1);
  });

  it("2.3a closing an answerer twice tears its session down once", async () => {
    const sockets = createSiteAnswerers(options());
    const answerer = sockets.answerer();
    await answerer.close?.();
    await answerer.close?.();
    expect(closeAlls[0]).toHaveBeenCalledTimes(1);
    await sockets.dispose();
  });

  it("2.3a builds no session before the first socket authenticates, and dispose with none live does nothing", async () => {
    const sockets = createSiteAnswerers(options());
    await sockets.dispose();
    expect(closeAlls).toHaveLength(0);
  });
});
