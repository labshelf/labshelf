// Reads the name collaborators see until one is saved in Account: the OS account's full name, else its login.
import { execFileSync } from "node:child_process";
import * as os from "node:os";

/** What `readOsUserName` reads the system through; tests pass fakes. */
export interface OsUserSource {
  platform: NodeJS.Platform;
  /** The login name; throws for a user without a passwd entry, as in some containers. */
  login(): string;
  /** Runs a command and returns its standard output; throws when it fails. */
  run(command: string, args: string[]): string;
}

const systemUserSource: OsUserSource = {
  platform: process.platform,
  login: () => os.userInfo().username,
  run: (command, args) => execFileSync(command, args, { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }),
};

/** The account's full name (macOS `id -F`, the passwd GECOS field elsewhere on Unix); undefined where none is set or readable. */
function readFullName(source: OsUserSource, login: string): string | undefined {
  try {
    if (source.platform === "darwin") { return source.run("id", ["-F"]).trim() || undefined; }
    if (source.platform === "win32") { return undefined; }
    const gecos = source.run("getent", ["passwd", login]).trim().split(":")[4] ?? "";
    return gecos.split(",")[0]?.trim() || undefined;
  } catch {
    return undefined;
  }
}

/** The name collaborators see until one is saved in Account: the OS full name, else the login, else "LabShelf user". */
export function readOsUserName(source: OsUserSource = systemUserSource): string {
  let login: string;
  try {
    login = source.login();
  } catch {
    return "LabShelf user";
  }
  return readFullName(source, login) ?? login;
}
