/** Pins how connect adopts the Workers labshelf.org/app deployed: found by bindings, given new owner secrets, never redeployed. */
import { connectRelayAccount, RELAY_WORKER_BUILD, type RelayCredential } from "../../src/relay/index";
import { metadataOf } from "./fakeCloudflare";
import { accountWorld, routes, type WorldOptions } from "./fakeRelayAccount";

const PASTED: RelayCredential = { kind: "token", token: "access-1" };
const SHARE = "ls-sharewrkr234";
const RELAY = "ls-abcdefgh2345";
const OTHER_RELAY = "ls-zzzzzzzzzzzz";

const shareBindings = (r2 = false) => [
  { type: "durable_object_namespace", name: "MIRROR", class_name: "Mirror" },
  { type: "kv_namespace", name: "KV", namespace_id: "kv-share" },
  ...(r2 ? [{ type: "r2_bucket", name: "MIRROR_BUCKET", bucket_name: "labshelf-mirror" }] : []),
];
const relayBindings = (shareName: string) => [
  { type: "durable_object_namespace", name: "ROOM", class_name: "Room" },
  { type: "durable_object_namespace", name: "INBOX", class_name: "Inbox" },
  { type: "durable_object_namespace", name: "MIRROR", class_name: "Mirror", script_name: shareName },
  { type: "kv_namespace", name: "KV", namespace_id: "kv-relay" },
];
const current = { v: "2.4", worker: RELAY_WORKER_BUILD, migrationTag: "v1" };

function connecting(options: WorldOptions) {
  const world = accountWorld({ relayVersion: { ...current, migrationTag: "v3" }, shareVersion: current, ...options });
  const adopted = jest.fn(async () => undefined);
  const progress = jest.fn();
  const connect = () => connectRelayAccount({
    ...world.deps, chooseCredential: async () => PASTED, chooseAccount: async () => undefined, offerToShares: async () => undefined,
    adopted, progress, script: "export default {}", shareScript: "export default {}",
  });
  return { world, adopted, progress, connect };
}

/** The Workers that received a script upload. */
const uploads = (world: ReturnType<typeof accountWorld>) => [...world.scripts.entries()].filter(([, entry]) => entry.form !== undefined);

describe("connectRelayAccount adoption", () => {
  it("adopts the share Worker and the relay bound to it, with new owner secrets and no new Worker", async () => {
    const run = connecting({ existingWorkers: [
      { name: "unrelated-worker", bindings: [] },
      { name: SHARE, bindings: shareBindings(true) },
      { name: RELAY, bindings: relayBindings(SHARE) },
    ] });
    expect(await run.connect()).toBe(`https://${RELAY}.lab.workers.dev`);
    const account = (await run.world.store.get())!;
    expect(account).toMatchObject({
      workerName: RELAY, relayUrl: `https://${RELAY}.lab.workers.dev`, kvNamespaceId: "kv-relay",
      shareWorker: { name: SHARE, url: `https://${SHARE}.lab.workers.dev`, kvNamespaceId: "kv-share", r2Bucket: "labshelf-mirror" },
    });
    expect(account.ownerSecret).toBe(run.world.scripts.get(RELAY)?.secret);
    expect(account.shareWorker.ownerSecret).toBe(run.world.scripts.get(SHARE)?.secret);
    // Current Workers: only the secrets are written, nothing is uploaded and no namespace is created.
    expect(uploads(run.world)).toEqual([]);
    expect(routes(run.world)).not.toContain("POST /accounts/<A>/storage/kv/namespaces");
    expect(run.adopted).toHaveBeenCalledTimes(1);
    expect(run.progress).toHaveBeenCalledWith("adopting");
  });

  it("updates an adopted share Worker that is older, keeping its R2 binding", async () => {
    const run = connecting({
      shareVersion: { v: "2.3", worker: "2.3.0", migrationTag: "v1" },
      existingWorkers: [{ name: SHARE, bindings: shareBindings(true) }, { name: RELAY, bindings: relayBindings(SHARE) }],
    });
    await run.connect();
    const form = run.world.scripts.get(SHARE)?.form;
    expect(form).toBeDefined();
    const metadata = await metadataOf({ method: "PUT", path: "", headers: {}, form });
    expect(metadata.bindings).toContainEqual({ type: "r2_bucket", name: "MIRROR_BUCKET", bucket_name: "labshelf-mirror" });
  });

  it("adopts the share Worker and deploys a new relay bound to it when no relay binds it", async () => {
    const run = connecting({ existingWorkers: [{ name: SHARE, bindings: shareBindings() }, { name: OTHER_RELAY, bindings: relayBindings("ls-gonegonegone") }] });
    const relayUrl = await run.connect();
    const account = (await run.world.store.get())!;
    expect(account.shareWorker.name).toBe(SHARE);
    expect(account.workerName).not.toBe(OTHER_RELAY);
    expect(relayUrl).toBe(account.relayUrl);
    const relay = await metadataOf({ method: "PUT", path: "", headers: {}, form: run.world.scripts.get(account.workerName)!.form });
    expect(relay.bindings).toContainEqual({ type: "durable_object_namespace", name: "MIRROR", class_name: "Mirror", script_name: SHARE });
    expect(run.world.scripts.get(SHARE)?.form).toBeUndefined();
    expect(run.adopted).toHaveBeenCalledTimes(1);
  });

  it("deploys both Workers as before when the account has no LabShelf Workers", async () => {
    const run = connecting({ existingWorkers: [{ name: "my-site", bindings: [] }] });
    await run.connect();
    expect(uploads(run.world)).toHaveLength(2);
    expect(run.adopted).not.toHaveBeenCalled();
    expect(run.progress).toHaveBeenCalledWith("deploying");
  });
});
