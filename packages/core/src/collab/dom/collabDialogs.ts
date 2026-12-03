// Runs the project-sharing dialogs: the share dialog (invite by email, the invite link), join from an invite and stop sharing.
import {
  askInputBox, openProgressDialog, openSharePanel, pickQuickEntry, showDialog, showToast, type ComboboxSuggestion, type ShareLinkOutcome,
} from "../../ui/dom/index.js";
import type { ContactView, JoinProjectResult, ShareHost, ShareProject, ShareProjectResult } from "../../share/index.js";
import { reportFailure, showNoticeDialog } from "../../share/dom/index.js";

/** `onlyShared` lists just the projects this device shares. Undefined when nothing was chosen. */
async function pickProject(host: ShareHost, projectId: string | undefined, onlyShared: boolean, title: string): Promise<ShareProject | undefined> {
  const all = await host.projects();
  if (projectId !== undefined) {
    const found = all.find((p) => p.id === projectId);
    if (!found) showToast("That project is not available here.", "info");
    return found;
  }
  const candidates = onlyShared ? all.filter((p) => p.shared) : all;
  if (candidates.length === 0) {
    showToast(onlyShared ? "No project is shared on this device." : "There are no projects to share.", "info");
    return undefined;
  }
  return pickQuickEntry(
    candidates.map((p) => ({ label: p.name, ...(p.shared ? { description: "shared" } : {}), icon: "link" as const, value: p })),
    { title, placeholder: "Pick a project" },
  );
}

const COPY_REFUSED_TEXT = "The clipboard refused the copy; select the link and copy it.";

/** Copies the invite for a project and tells the user how it went; true when the clipboard took it. */
export async function copyInvite(host: ShareHost, name: string, invite: string): Promise<boolean> {
  const copied = await host.copyText(invite);
  showToast(copied ? `Copied the invite link for "${name}".` : COPY_REFUSED_TEXT, copied ? "ok" : "error");
  return copied;
}

/** Contacts without an email cannot be invited this way, so they are not suggested. */
const contactSuggestions = (contacts: ContactView[]): ComboboxSuggestion[] =>
  contacts.flatMap((c) => (c.email === undefined ? [] : [{ label: c.name, detail: c.email, value: c.email }]));

const NO_RELAY_TEXT = "Sharing needs a Cloudflare relay: every edit travels through it, end-to-end encrypted. Connect Cloudflare to share.";

/** What sharing gave, as the share dialog shows it: the invite, or why there is none (with Join to reconnect a share whose key is gone). */
function toLinkOutcome(host: ShareHost, result: ShareProjectResult): ShareLinkOutcome {
  if (result.kind === "shared") return { link: result.invite };
  if (result.kind === "noRelay") return { notice: { tone: "warning", text: NO_RELAY_TEXT } };
  return {
    notice: {
      tone: "warning",
      text: "The project is shared, but its invite is not on this device. Paste it with Join Shared Project to reconnect.",
      action: { label: "Join Shared Project…", run: () => void runJoinProjectDialog(host) },
    },
  };
}

/** The share dialog of one project: invite by email, the invite link to copy (turning sharing on first when it is off) and Stop sharing on this device. */
async function openProjectSharePanel(host: ShareHost, project: ShareProject): Promise<void> {
  const status = await host.projectStatus(project.id);
  if (status.kind === "ineligible") { await showNoticeDialog(`"${project.name}" cannot be shared`, status.reason, "warning"); return; }
  const shared = status.kind === "shared";
  const current = shared ? await host.inviteLink(project.id) : undefined;
  const problem = shared ? status.problem : undefined;
  await openSharePanel({
    title: `Share "${project.name}"`,
    ...(problem === undefined ? {} : { notice: { tone: "warning" as const, text: problem } }),
    email: {
      hint: "They receive the invitation in LabShelf. People you already share with are suggested as you type.",
      suggestions: async () => contactSuggestions(await host.contacts().catch((): ContactView[] => [])),
      send: async (email) => {
        const result = await host.inviteByEmail(project.id, email);
        if ("fallback" in result) return { tone: "warning", text: `${result.message} The invite link is below.` };
        return { tone: "ok", text: result.sent === "direct" ? `Sent the invitation to ${email}.` : `Sent the invitation to ${email} through the directory.` };
      },
    },
    link: {
      ...(current === undefined ? {} : { current }),
      heading: "Invite link",
      offText: "Link sharing is off.",
      turnOnLabel: "Turn on link sharing",
      busyText: `Sharing "${project.name}"…`,
      hint: "Anyone with the link can read and edit this project and pass the link on, so send it only to collaborators. Edits travel through your Cloudflare relay, end-to-end encrypted.",
      turnOn: async (signal) => toLinkOutcome(host, await host.shareProject(project.id, signal)),
      copy: (link) => host.copyText(link),
    },
    footerAction: { label: "Stop sharing on this device…", danger: true, whenOn: true, run: () => void runLeaveProjectDialog(host, project.id) },
  });
}

export function runJoinProjectDialog(host: ShareHost, invite?: string): Promise<void> {
  return reportFailure("join the shared project", async () => {
    const text = invite ?? await askInputBox({
      title: "Join Shared Project",
      prompt: "Paste the invite link a collaborator sent you",
      placeholder: "labshelf://join#…",
      validate: (v) => (v.trim() === "" ? "Paste an invite link" : null),
    });
    if (!text) return;
    const progress = openProgressDialog({
      title: "Join Shared Project",
      message: "Joining the shared project: waiting for a member to answer",
      cancellable: true,
    });
    let result: JoinProjectResult;
    try {
      result = await host.joinProject(text, progress.signal);
    } catch (error) {
      if (progress.signal.aborted) return;
      throw error;
    } finally {
      progress.close();
    }
    if (progress.signal.aborted) return;
    if (result.kind === "refused") { await showNoticeDialog("Could not join the project", result.problem, "warning"); return; }
    if (result.kind === "active") { showToast("This shared project is already connected on this device.", "info"); return; }
    const joined = result;
    if (joined.place === "space") {
      await showNoticeDialog(`Joined the Space "${joined.name}".`, "It is in Spaces, with its notes, threads and projects.", "info");
      return;
    }
    const choice = await showDialog({
      title: `Joined "${joined.name}".`,
      severity: "info",
      buttons: [{ id: "open", label: "Open Project", primary: true }],
    });
    if (choice === "open") await host.openProject(joined.id);
  });
}

export function runLeaveProjectDialog(host: ShareHost, projectId?: string): Promise<void> {
  return reportFailure("stop sharing the project", async () => {
    const project = await pickProject(host, projectId, true, "Stop Sharing on This Device");
    if (!project) return;
    const choice = await showDialog({
      title: `Stop sharing "${project.name}" on this device?`,
      message: "The files stay, and the others keep editing their copies. To come back, paste the invite again, which joins it as a new project.",
      severity: "danger",
      buttons: [{ id: "leave", label: "Stop Sharing", primary: true, danger: true }],
    });
    if (choice !== "leave") return;
    await host.leaveProject(project.id);
    showToast(`"${project.name}" is no longer shared on this device. Its files stay.`, "ok");
  });
}

export function runShareProjectDialog(host: ShareHost, projectId?: string): Promise<void> {
  return reportFailure("share the project", async () => {
    const project = await pickProject(host, projectId, false, "Share Project");
    if (project) await openProjectSharePanel(host, project);
  });
}
