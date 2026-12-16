// Shows the share-link dialogs: share a folder, import a link, manage the links made, and the shared failure reporter.
import { askInputBox, openProgressDialog, openSharePanel, pickQuickEntry, showDialog, showToast } from "../../ui/dom/index.js";
import { SHARING_GUIDE_URL, type ShareHost, type ShareLinkImportResult, type ShareLinkView, type ShareProgress } from "../index.js";
import { parseShareLink } from "../shareLink.js";
import {
  SHARE_STAGE_TEXT,
  describeCopiedShareLink, describeRefusedShareLink, describeRevokeShareNotice, describeRevokeShareOutcome,
  describeLeftOut, describeShareFailure, describeShareRightsNotice,
} from "../folderShare.js";

/** Shows an informational dialog with a single OK button. */
export async function showNoticeDialog(title: string, message: string, severity: "info" | "warning" = "info"): Promise<void> {
  await showDialog({ title, message, severity, buttons: [{ id: "ok", label: "OK", primary: true }] });
}

/** Runs a sharing action and shows any rejection as an error toast. `action` completes "LabShelf could not …", for example "share the project". */
export async function reportFailure(action: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    showToast(describeShareFailure(action, error), "error");
  }
}

// Share a folder: the share dialog makes the link, with or without the annotations, and shows it to copy.

export function runShareFolderDialog(host: ShareHost, path: string): Promise<void> {
  return reportFailure("share the folder", async () => {
    const folder = await host.shareableFolder(path);
    if (!folder) { showToast("This folder holds no papers or books to share.", "info"); return; }
    const notice = describeShareRightsNotice(folder);
    const leftOut = describeLeftOut(folder.leftOut);
    await openSharePanel({
      title: `Share "${folder.label}"`,
      link: {
        heading: "Share link",
        off: { title: "No link yet", detail: `${folder.count} ${folder.count === 1 ? "paper" : "papers"}, read-only, until you revoke the link.${leftOut && ` ${leftOut}`}` },
        on: { title: "Anyone with the link", detail: `Can open these papers and download their PDFs, until you revoke it.${leftOut && ` ${leftOut}`}` },
        turnOnLabel: "Create link",
        busyText: "Creating the link…",
        option: { label: "Include my annotations", checked: true },
        turnOn: async (_signal, withAnnotations, progress) => {
          const result = await host.shareFolder(path, withAnnotations, (p: ShareProgress) => {
            if ("stage" in p) progress(SHARE_STAGE_TEXT[p.stage].replace(/^./, (first) => first.toUpperCase()));
          });
          return result.kind === "shared" ? { link: result.link } : { notice: { tone: "warning", text: "Share links live on your Cloudflare relay. Connect Cloudflare to share a folder." } };
        },
        copy: (link) => host.copyText(link),
      },
      footnote: { text: `${notice.message} The link lives encrypted on your Cloudflare relay.`, learnMore: { label: "How sharing works", url: SHARING_GUIDE_URL } },
      openLink: (url) => void host.openLink(url),
      footerAction: { label: "Manage shared links…", run: () => void runManageShareLinksDialog(host) },
    });
  });
}

// Import a link: asks for the link, shows progress, then offers the new folder.

export function runImportShareLinkDialog(host: ShareHost, link?: string): Promise<void> {
  return reportFailure("import the shared link", async () => {
    const text = link ?? await askInputBox({
      title: "Import Shared Link",
      prompt: "Paste a share link",
      validate: linkProblem,
    });
    if (!text) return;
    const progress = openProgressDialog({ title: "Importing shared papers", message: "Importing shared papers…" });
    let result: ShareLinkImportResult;
    try {
      result = await host.importLink(text, (p) => {
        if ("done" in p) progress.update(`Importing shared papers: ${p.done} of ${p.total}`);
      });
    } finally {
      progress.close();
    }
    if (result.kind === "failed") { await showNoticeDialog("Could not import the link", result.message, "warning"); return; }
    if (!result.folder) { showToast(result.summary, "info"); return; }
    const folder = result.folder;
    const choice = await showDialog({
      title: "Imported the shared papers",
      message: result.summary,
      severity: "info",
      buttons: [{ id: "open", label: "Open Folder", primary: true }],
    });
    if (choice === "open") await host.openFolder(folder);
  });
}

function linkProblem(text: string): string | null {
  if (text.trim() === "") return "Paste a share link";
  const parsed = parseShareLink(text);
  return parsed.ok ? null : describeRefusedShareLink(parsed.error);
}

// Manage links: lists the links this host made and lets the user copy, open or revoke one.

type LinkAction = "copy" | "open" | "revoke";

export function runManageShareLinksDialog(host: ShareHost): Promise<void> {
  return reportFailure("manage the shared links", async () => {
    const links = await host.sharedLinks();
    if (links.length === 0) { showToast(`Nothing of this library is shared as a link from ${host.place}.`, "info"); return; }
    const link = await pickQuickEntry(
      links.map((l) => ({ label: l.kind === "deck" ? `Deck · ${l.folder}` : l.folder, description: `${new Date(l.createdAt).toLocaleString()} · ${l.relayHost}`, icon: "link" as const, value: l })),
      { title: "Shared Links", placeholder: "Pick a shared link" },
    );
    if (!link) return;
    const action = await pickQuickEntry<LinkAction>([
      { label: "Copy Link", icon: "copy", value: "copy" },
      { label: "Open Link", icon: "external", value: "open" },
      { label: "Revoke Link…", icon: "trash", value: "revoke" },
    ], { title: `"${link.folder}"` });
    if (action === "copy") {
      const copied = await host.copyText(link.link);
      showToast(copied ? describeCopiedShareLink(link.folder) : "The clipboard refused the copy; select the link and copy it.", copied ? "ok" : "error");
    } else if (action === "open") await host.openLink(link.link);
    else if (action === "revoke") await revoke(host, link);
  });
}

async function revoke(host: ShareHost, link: ShareLinkView): Promise<void> {
  const notice = describeRevokeShareNotice(link.folder);
  const choice = await showDialog({
    title: notice.message,
    message: notice.detail,
    severity: "danger",
    buttons: [{ id: "revoke", label: "Revoke Link", primary: true, danger: true }],
  });
  if (choice !== "revoke") return;
  const progress = openProgressDialog({ title: "Revoking link", message: `Revoking the link to "${link.folder}"…` });
  let revoked: boolean;
  try {
    revoked = await host.revokeLink(link.id);
  } finally {
    progress.close();
  }
  showToast(describeRevokeShareOutcome(link.folder, revoked, host.place), "ok");
}
