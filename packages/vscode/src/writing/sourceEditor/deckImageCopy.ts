// Copies an image picked outside a deck into a folder of it (an HTML deck's assets/, a LaTeX or Typst deck's figures/), named by core's planFolderCopy.
import * as vscode from "vscode";

import { planFolderCopy } from "@labshelf/core";

type CopyFiles = Pick<typeof vscode.workspace.fs, "readFile" | "writeFile" | "createDirectory">;

/**
 * Copies `source` into `folder` (created when missing) and gives the copy's file name: the source's name made safe, numbered when a
 * different file holds it; a file of the folder that already has the same bytes is reused and nothing is written.
 */
export async function copyImageIntoFolder(source: vscode.Uri, folder: vscode.Uri, files: CopyFiles = vscode.workspace.fs): Promise<string> {
  const bytes = await files.readFile(source);
  const plan = await planFolderCopy(source.path, bytes, async (name) => {
    // A file that cannot be read counts as missing; the write that follows then reports the real failure.
    try { return await files.readFile(vscode.Uri.joinPath(folder, name)); } catch { return undefined; }
  });
  if (plan.write) {
    await files.createDirectory(folder);
    await files.writeFile(vscode.Uri.joinPath(folder, plan.name), bytes);
  }
  return plan.name;
}
