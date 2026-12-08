// Wires the owner's Cloudflare relay on the desktop: the connect and disconnect commands and the update on start.
import * as vscode from "vscode";

import { removeRelayAccount, readRelayWorkerScript, repairOwnRelay, updateOwnRelay, type RelayRepair } from "@labshelf/core";
import { createLazyProgress, openRelayLifecycleLock } from "./accounts.js";
import {
  connectRelay,
  CONNECT_RELAY_COMMAND,
  createRelayAccountDeps,
  reportRelayFailure,
  type ConnectDeps,
} from "./connect.js";
import { createRotationDeps, registerRotation, retireRotatedOutRelay, type RotateDeps } from "./rotate.js";

/** Tells the owner what the start-up repair changed; a healthy or merely unreachable relay shows nothing. */
function reportRepair(repair: RelayRepair | undefined): void {
  if (repair === "reEnabled") {
    void vscode.window.showInformationMessage("LabShelf turned your relay back on.");
  } else if (repair === "rotated") {
    void vscode.window.showInformationMessage(
      "LabShelf set up a new relay because Cloudflare no longer had the old one; your shared projects and remote library moved to it.",
    );
  } else if (repair === "shareWorkerMissing") {
    // Connect refuses while an account is stored, so the way out starts with Disconnect.
    const disconnect = "Disconnect Cloudflare";
    void vscode.window.showWarningMessage(
      "Cloudflare no longer has your relay or your remote library. Disconnect Cloudflare, then connect it again to set them up anew.",
      disconnect,
    ).then((answer) => { if (answer === disconnect) { void vscode.commands.executeCommand(DISCONNECT_RELAY_COMMAND); } });
  }
}

async function updateRelayOnStart(deps: RotateDeps): Promise<void> {
  let repair: RelayRepair | undefined;
  try {
    await deps.withLock(async () => {
      // One lock for both: the repair runs inside it, so the version update reads a relay that answers.
      repair = await repairOwnRelay({ ...createRotationDeps(deps), withLock: (run) => run() });
      if (repair === "shareWorkerMissing") { return; }
      await updateOwnRelay({ ...createRelayAccountDeps(deps), script: readRelayWorkerScript() });
    });
  } catch (error) {
    reportRelayFailure(deps.logger, repair === undefined ? "repair your relay" : "update your relay", error);
  }
  // A repair that finished is reported even when the version update after it failed.
  reportRepair(repair);
}

/** After the repair, the directory row follows the stored relay, so labshelf.org/app finds it; a failure is retried on the next start. */
async function syncDirectoryOnStart(deps: RegisterRelayDeps): Promise<void> {
  if (!deps.syncDirectory || !(await deps.accounts.get())) { return; }
  // Silent: the owner did not ask for it, and the next start tries again.
  await deps.syncDirectory().catch((error: unknown) => deps.logger.error("relay", error, { action: "move the directory row to the relay" }));
}

export const DISCONNECT_RELAY_COMMAND = "labshelf.relay.disconnect";

interface DisconnectDeps extends ConnectDeps {
  /** Takes the relay out of the relay lists and stored invites of the shared projects on this device. */
  withdrawFromShares(relayUrl: string): Promise<void>;
}

export interface RegisterRelayDeps extends DisconnectDeps {
  /** True while a share is open in this window; the hourly abuse check runs only then. */
  hasOpenShare(): boolean;
  /** Moves the directory registration and the cards to the new relay after a rotation (the invitations' `updateAfterRotation`). */
  updateRegistration?(change: { previousUrl: string; relayUrl: string }): Promise<void>;
  /** Moves a directory row left on another relay to the current one (the invitations' `syncDirectory`); never throws. */
  syncDirectory?(): Promise<void>;
}

async function confirmDisconnect(relayUrl: string): Promise<boolean> {
  const disconnect = "Disconnect";
  const answer = await vscode.window.showWarningMessage("Disconnect Cloudflare and delete your relay?", {
    modal: true,
    detail: `LabShelf deletes the relay at ${relayUrl} from your Cloudflare account, with the encrypted edits it keeps, and takes it out of your shared projects. `
      + "Shared projects that list no other relay stop syncing until someone offers one.",
  }, disconnect);
  return answer === disconnect;
}

async function disconnectRelay(deps: DisconnectDeps): Promise<void> {
  const account = await deps.accounts.get();
  if (!account) {
    void vscode.window.showInformationMessage("Cloudflare is not connected.");
    return;
  }
  if (!(await confirmDisconnect(account.relayUrl))) { return; }
  try {
    const progress = createLazyProgress("Deleting your relay from Cloudflare");
    try {
      await removeRelayAccount({ ...createRelayAccountDeps(deps), withdrawFromShares: deps.withdrawFromShares, progress: () => progress.report("") });
    } finally {
      progress.close();
    }
    void vscode.window.showInformationMessage("Cloudflare disconnected, and your relay is deleted.");
  } catch (error) {
    reportRelayFailure(deps.logger, "disconnect Cloudflare", error);
  }
}

export function registerRelay(context: vscode.ExtensionContext, deps: RegisterRelayDeps): void {
  const rotateDeps: RotateDeps = { ...deps, withLock: openRelayLifecycleLock(context.secrets) };
  context.subscriptions.push(
    vscode.commands.registerCommand(CONNECT_RELAY_COMMAND, () => connectRelay(deps)),
    vscode.commands.registerCommand(DISCONNECT_RELAY_COMMAND, () => disconnectRelay(deps)),
  );
  registerRotation(context, rotateDeps);
  // Never awaited: activation does not wait on the network.
  void updateRelayOnStart(rotateDeps).then(() => syncDirectoryOnStart(deps)).then(() => retireRotatedOutRelay(rotateDeps));
}
