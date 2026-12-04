// The Account category of Settings: its source over the desktop's relay and a device-local user name, and labshelf.account, which opens Settings on it.
import * as vscode from "vscode";
import { createAccountSource, type AccountCloudflare, type AccountInvitations, type AccountRemote, type AccountSource, type ILogger } from "@labshelf/core";

const ACCOUNT_COMMAND = "labshelf.account";

// The one user name of this VS Code: Settings, Account saves it here and shares, presence, comments, suggestions and discussions read it.
const USER_NAME_KEY = "labshelf.account.userName";

/** The saved user name over global state; a blank one counts as unset and `fallback` (the OS user name) answers instead. */
export function createUserNameStore(state: vscode.Memento, fallback: () => string): { read(): string; write(name: string): Promise<void>; onDidChange: vscode.Event<string> } {
  const changes = new vscode.EventEmitter<string>();
  const read = (): string => {
    const saved = state.get<string>(USER_NAME_KEY)?.trim();
    return saved ? saved : fallback();
  };
  return {
    read,
    write: async (name) => {
      await state.update(USER_NAME_KEY, name.trim());
      changes.fire(read());
    },
    onDidChange: changes.event,
  };
}

const PRESENCE_USER_KEY = "labshelf.collab.presenceUser";

/** The random id this VS Code's windows publish in presence, so collaborators count this user once; made on first use. */
export function readPresenceUser(state: vscode.Memento): string {
  const saved = state.get<string>(PRESENCE_USER_KEY);
  if (saved) { return saved; }
  const made = globalThis.crypto.randomUUID();
  void state.update(PRESENCE_USER_KEY, made);
  return made;
}

/** What only the desktop gives the Account category: its Cloudflare relay and the name its shares use until one is saved. */
export interface AccountDesktop {
  cloudflare: AccountCloudflare;
  defaultUserName: string;
  /** The Remote access switch of the open library; undefined with no library open. */
  remoteAccess?: (() => AccountRemote | undefined) | undefined;
  /** The invitations by email switch of the open library; undefined with no library open. */
  invitations?: (() => AccountInvitations | undefined) | undefined;
}

// Set where the platform registers the relay (the desktop); elsewhere Account shows Connect disabled and an empty name.
let desktop: AccountDesktop | undefined;

/** Lets Account connect and disconnect Cloudflare; pass undefined to take it away. */
export function provideAccountDesktop(next: AccountDesktop | undefined): void {
  desktop = next;
}

/** The Account source the Settings tab's Account category reads: the saved user name, and the desktop's relay, remote access and invitations. */
export function createVscodeAccountSource(context: vscode.ExtensionContext, logger: ILogger | undefined): AccountSource {
  const names = createUserNameStore(context.globalState, () => desktop?.defaultUserName ?? "");
  return createAccountSource({
    readUserName: async () => names.read(),
    writeUserName: (name) => names.write(name),
    cloudflare: () => desktop?.cloudflare,
    remoteAccess: () => desktop?.remoteAccess?.(),
    invitations: () => desktop?.invitations?.(),
    ...(logger ? { logger } : {}),
  });
}

/** labshelf.account opens Settings on its Account category. */
export function registerAccountCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(vscode.commands.registerCommand(ACCOUNT_COMMAND, () => vscode.commands.executeCommand("labshelf.settings", "account")));
}
