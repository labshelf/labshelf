/**
 * Mounts the Invitations block above the All projects list: the inbox's pending invitations with Accept and Decline. The block shows only
 * while there is one; the "Receive invitations by email" switch lives in the Account tab. Both apps get it through mountAllProjects.
 */
import type { InvitationView, ShareHost } from "../../../share/index.js";
import { reportFailure, showNoticeDialog } from "../../../share/dom/index.js";
import { renderElement, showToast } from "../../../ui/dom/index.js";

export interface InvitationsBlock {
  root: HTMLElement;
  /** Stops following the host's offers and invitations and removes the block. */
  dispose(): void;
}

/** The sender as the row names them: name, else email, else the card's fingerprint. */
const senderOf = (invitation: InvitationView): string => invitation.from.name ?? invitation.from.email ?? invitation.from.fingerprint;

async function acceptOne(sharing: ShareHost, invitation: InvitationView): Promise<void> {
  const result = await sharing.acceptInvitation(invitation.id, new AbortController().signal);
  if (result.kind === "refused") { await showNoticeDialog(`Could not accept the invitation to "${invitation.title}"`, result.problem, "warning"); return; }
  if (result.kind === "active") { showToast(`"${invitation.title}" is already connected here.`, "info"); return; }
  showToast(`Joined "${result.name}".`, "ok");
}

/** Wraps an accept or decline so the row's buttons stay disabled while it runs and a second click is ignored. */
function guardedAction(busy: Set<string>, id: string, buttons: HTMLButtonElement[], action: string, task: () => Promise<void>): () => Promise<void> {
  const setDisabled = (disabled: boolean): void => { for (const button of buttons) button.disabled = disabled; };
  return async () => {
    if (busy.has(id)) return;
    busy.add(id);
    setDisabled(true);
    try {
      await reportFailure(action, task);
    } finally {
      busy.delete(id);
      setDisabled(false);
    }
  };
}

function renderRow(sharing: ShareHost, busy: Set<string>, invitation: InvitationView): HTMLElement {
  const accept = renderElement("button", { class: "ls-btn ls-btn-primary", type: "button", text: "Accept" });
  const decline = renderElement("button", { class: "ls-btn", type: "button", text: "Decline" });
  accept.disabled = decline.disabled = busy.has(invitation.id);
  const guard = (action: string, task: () => Promise<void>) => guardedAction(busy, invitation.id, [accept, decline], action, task);
  accept.addEventListener("click", () => void guard("accept the invitation", () => acceptOne(sharing, invitation))());
  decline.addEventListener("click", () => void guard("decline the invitation", () => sharing.declineInvitation(invitation.id))());
  return renderElement("div", { class: "ls-invitation-row", role: "listitem", "data-id": invitation.id },
    renderElement("span", { class: "ls-invitation-title", text: invitation.title }),
    renderElement("span", { class: "ls-invitation-from", text: senderOf(invitation) }),
    renderElement("span", { class: "ls-invitation-actions" }, accept, decline));
}

export function mountInvitations(sharing: ShareHost): InvitationsBlock {
  const list = renderElement("div", { class: "ls-invitations-list", role: "list", "aria-label": "Invitations" });
  const root = renderElement("section", { class: "ls-invitations", "aria-label": "Invitations" }, list);
  let offered = false;
  // The switch lives in the Account tab, so it is read again with each list rather than followed.
  let enabled = false;
  let invitations: InvitationView[] = [];
  // Ids with an accept or decline in flight, so a re-render during the call keeps their buttons disabled.
  const busy = new Set<string>();
  let loaded = false;

  // With no invitation the block takes no room, so the list starts right under the page header as the Library's does.
  const renderList = (): void => {
    list.replaceChildren(...(offered && enabled ? invitations.map((invitation) => renderRow(sharing, busy, invitation)) : []));
    root.hidden = list.childElementCount === 0;
  };
  const readEnabled = (): Promise<void> => reportFailure("read the invitations setting", async () => {
    enabled = await sharing.invitationsEnabled();
    renderList();
  });
  const readInvitations = (): Promise<void> => reportFailure("read the invitations", async () => {
    await readEnabled();
    invitations = await sharing.invitations();
    renderList();
  });

  const follow = (): void => {
    offered = sharing.offers().projects;
    renderList();
    if (offered && !loaded) { loaded = true; void readInvitations(); }
  };
  const stopOffers = sharing.onOffersChange(follow);
  const stopInvitations = sharing.onInvitationsChange((next) => { invitations = next; renderList(); void readEnabled(); });
  follow();
  return { root, dispose() { stopOffers(); stopInvitations(); root.remove(); } };
}
