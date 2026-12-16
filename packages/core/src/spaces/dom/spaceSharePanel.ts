// Opens the share dialog of a Space page: the invite link the host makes (or reads, for a Space shared already) and Stop sharing on this device.
import { askDialog, openSharePanel, type ShareLinkOutcome } from "../../ui/dom/index.js";
import { describeLeftOut, LIVE_SHARE_FOOTNOTE } from "../../share/folderShare.js";
import { isShareableItem } from "../../sources/index.js";
import type { PapersTree } from "../spaceViews.js";
import type { SpaceShareOutcome, SpaceShareView, SpacesTransport } from "../spacesProtocol.js";

let shareRequests = 0;

/** Asks the host to share the Space and waits for its answer; aborting tells the host to stop and resolves at once. */
function requestShare(end: SpacesTransport, id: string, signal: AbortSignal): Promise<SpaceShareOutcome> {
  const requestId = `share-${Date.now().toString(36)}-${++shareRequests}`;
  return new Promise((resolve) => {
    const stop = end.subscribe((message) => {
      if (message.type !== "spaceShareResult" || message.requestId !== requestId) return;
      done();
      resolve(message.result);
    });
    const onAbort = (): void => {
      done();
      end.post({ type: "cancelShareSpace", requestId });
      resolve({ kind: "failed", message: "Cancelled." });
    };
    const done = (): void => { stop(); signal.removeEventListener("abort", onAbort); };
    signal.addEventListener("abort", onAbort, { once: true });
    end.post({ type: "shareSpace", id, requestId });
  });
}

function toLinkOutcome(result: SpaceShareOutcome): ShareLinkOutcome {
  switch (result.kind) {
    case "shared": return { link: result.invite };
    case "noRelay": return { notice: { tone: "warning", text: "Sharing needs a Cloudflare relay: every edit travels through it, end-to-end encrypted. Connect Cloudflare to share." } };
    case "noKey": return { notice: { tone: "warning", text: "The Space is shared, but its invite is not on this device. Paste the invite with Join Shared Project to reconnect it." } };
    case "failed": return { notice: { tone: "error", text: `Could not share the Space: ${result.message}` } };
  }
}

/** False when the page cannot write the clipboard; the dialog then selects the link to copy by hand. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface SpaceShareTarget {
  end: SpacesTransport;
  id: string;
  name: string;
  share: SpaceShareView | undefined;
  papers: PapersTree;
}

function countLeftOut(tree: Pick<PapersTree, "folders" | "papers">): number {
  const here = tree.papers.filter((paper) => !paper.missing && !isShareableItem(paper)).length;
  return tree.folders.reduce((count, folder) => count + countLeftOut(folder), here);
}

export function openSpaceSharePanel({ end, id, name, share, papers }: SpaceShareTarget): Promise<void> {
  const shared = share?.shared === true;
  const leftOut = describeLeftOut(countLeftOut(papers));
  const problem = shared ? share?.problem : undefined;
  return openSharePanel({
    title: `Share "${name}"`,
    ...(problem === undefined ? {} : { notice: { tone: "warning" as const, text: problem } }),
    link: {
      startOn: shared,
      heading: "General access",
      off: { title: "Link sharing is off", detail: `Nobody else can open this Space yet.${leftOut && ` ${leftOut}`}` },
      on: { title: "Anyone with the link", detail: `Can read and edit its notes, papers and projects, and pass the link on.${leftOut && ` ${leftOut}`}` },
      turnOnLabel: "Turn on",
      busyText: shared ? "Reading the invite link…" : "Turning on link sharing…",
      turnOn: async (signal) => toLinkOutcome(await requestShare(end, id, signal)),
      copy: copyText,
    },
    footnote: LIVE_SHARE_FOOTNOTE,
    footerAction: {
      label: "Stop sharing on this device…", danger: true, whenOn: true,
      run: () => {
        void askDialog("Stop sharing this Space?", `"${name}" stays on this device with all its files, but changes no longer sync with the others.`, "Stop sharing", true)
          .then((ok) => { if (ok) end.post({ type: "leaveSpace", id }); });
      },
    },
  });
}
