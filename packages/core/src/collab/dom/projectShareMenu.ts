// Builds the share entries of a project's context menu from what the host offers.
import type { MenuEntry } from "../../ui/dom/index.js";
import type { ShareHost } from "../../share/index.js";
import { reportFailure } from "../../share/dom/index.js";
import { copyInvite, runLeaveProjectDialog, runShareProjectDialog } from "./collabDialogs.js";

export function createProjectShareMenuEntries(host: ShareHost, project: { id: string; shared: boolean }): MenuEntry[] {
  if (!host.offers().projects) return [];
  if (!project.shared) return [{ label: "Share Project…", icon: "link", onSelect: () => void runShareProjectDialog(host, project.id) }];
  const copy = (): void => void reportFailure("copy the invite link", async () => {
    const name = (await host.projects()).find((p) => p.id === project.id)?.name ?? "the project";
    await copyInvite(host, name, await host.inviteLink(project.id));
  });
  return [
    { label: "Share…", icon: "users", onSelect: () => void runShareProjectDialog(host, project.id) },
    { label: "Copy Invite Link", icon: "copy", onSelect: copy },
    { label: "Stop Sharing on This Device…", icon: "trash", danger: true, onSelect: () => void runLeaveProjectDialog(host, project.id) },
  ];
}
