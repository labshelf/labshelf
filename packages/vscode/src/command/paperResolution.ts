// Finds a paper for a command, or guards the command when none is selected; every registration group calls it.
import * as vscode from "vscode";

import { type PaperRecord, type PaperService, isPaperItem, isReadAsPdf, isSafeExternalUrl, derivePaperUrl } from "@labshelf/core";
import { createPaperPickItem } from "./createPaperPickItem.js";
import type { ActiveServices } from "./commandContext.js";

const LOG_MODULE = "command";

/**
 * Guards every "open the PDF" entry point. When the paper has no paper.pdf it
 * reconciles the possibly stale flag, warns the user immediately (the VS Code
 * form of the "instant popup" asked for), offers the article page when a DOI or
 * URL is known, and returns false so the caller opens nothing.
 * @returns true when the PDF is present and the reader may open
 */
export async function ensurePaperPdf(services: ActiveServices, paper: PaperRecord): Promise<boolean> {
  const reconciled = await services.paperService.reconcilePdf(paper.id);
  const current = reconciled?.paper ?? paper;
  const hasPdf = reconciled ? reconciled.hasPdf : paper.hasPdf !== false;
  if (hasPdf) {
    return true;
  }
  await services.logger.log("INFO", LOG_MODULE, "Paper has no PDF; reader not opened", { paperId: current.id });
  const link = articleLink(current);
  const choice = await vscode.window.showWarningMessage(
    `LabShelf: "${current.title}" has no PDF yet.`,
    ...(link ? ["Open Link"] : []),
  );
  if (choice === "Open Link" && link) {
    await vscode.env.openExternal(vscode.Uri.parse(link));
  }
  return false;
}

// The article's own page: its DOI resolver first, else a stored http(s) URL.
// Only safe web schemes are offered, so a hand-edited record cannot smuggle a
// file: or command: link into an openExternal call.
function articleLink(paper: PaperRecord): string | undefined {
  const candidate = derivePaperUrl(paper);
  return candidate && isSafeExternalUrl(candidate) ? candidate : undefined;
}

/** The items a command works on, and what the user reads when the library has none of them. */
export interface PaperChoice { includes(paper: PaperRecord): boolean; none: string }

export const PAPERS_ONLY: PaperChoice = { includes: isPaperItem, none: "You have no papers yet." };
export const WITH_PDF: PaperChoice = { includes: (paper) => isReadAsPdf(paper) && paper.hasPdf !== false, none: "No paper or book has a PDF yet." };

/**
 * Returns the paper matching paperId if given, or presents a quick-pick for the user to choose from.
 * @param choice limits the quick-pick; an item named by its id is returned whatever it is
 */
export async function resolvePaper(
  paperService: PaperService,
  paperId: string | undefined,
  placeholder: string,
  choice?: PaperChoice,
): Promise<PaperRecord | undefined> {
  const papers = await paperService.listPapers();
  if (papers.length === 0) {
    await vscode.window.showInformationMessage("You have no sources yet.");
    return undefined;
  }

  const direct = paperId ? papers.find((paper) => paper.id === paperId) : undefined;
  if (direct) { return direct; }

  const offered = choice ? papers.filter((paper) => choice.includes(paper)) : papers;
  if (choice && offered.length === 0) {
    await vscode.window.showInformationMessage(choice.none);
    return undefined;
  }
  const items = offered.map(createPaperPickItem);
  const picked = await vscode.window.showQuickPick(items, { placeHolder: placeholder, matchOnDescription: true });
  return picked?.paper;
}
