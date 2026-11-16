// Holds what collaboration tells the All projects list of each share (owner, last edit), which it provides where projects can be shared.
import * as vscode from "vscode";
import type { ProjectShareFactsSource, ProjectSharesPort } from "@labshelf/core";

let source: ProjectShareFactsSource | undefined;
let stopForwarding: (() => void) | undefined;
const changed = new vscode.EventEmitter<void>();

/** The port the project library reads; no facts while collaboration has provided none, as on the web. */
export const projectShareFacts: ProjectSharesPort & { onDidChange: vscode.Event<void> } = {
  facts: async (shareId) => source?.facts(shareId),
  onDidChange: changed.event,
};

/** Called by collaboration once it runs; the returned disposable withdraws the source and disposes it. */
export function provideProjectShareFacts(next: ProjectShareFactsSource): vscode.Disposable {
  stopForwarding?.();
  source = next;
  stopForwarding = next.onChange(() => changed.fire());
  changed.fire();
  return new vscode.Disposable(() => {
    next.dispose();
    if (source !== next) { return; }
    stopForwarding?.();
    source = undefined;
    stopForwarding = undefined;
    changed.fire();
  });
}
