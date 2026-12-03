/** Keeps the paper's LaTeX source facts the host sends (`sourceFacts`) for the reader's features, and tells subscribers when they arrive. */
import type { PaperSourceFacts } from "../../paperSource/types.js";
import type { HostBridge } from "./readerSession.js";
import type { OutlineSourceEntry } from "../textOutline.js";

export type SourceFactsListener = (facts: PaperSourceFacts) => void;

/** The source facts of the open paper: undefined until the host sends them, which may be never (no arXiv source). */
export class SourceFactsStore {
  private value: PaperSourceFacts | undefined;
  private readonly listeners = new Set<SourceFactsListener>();

  get current(): PaperSourceFacts | undefined { return this.value; }

  /** Calls `listener` with the facts now when they are known, and again each time the host sends them; returns the unsubscribe. */
  subscribe(listener: SourceFactsListener): () => void {
    this.listeners.add(listener);
    if (this.value) { listener(this.value); }
    return () => { this.listeners.delete(listener); };
  }

  set(facts: PaperSourceFacts): void {
    this.value = facts;
    for (const listener of [...this.listeners]) {
      // One failing consumer must not keep the others from the facts.
      try { listener(facts); } catch { /* the consumer logs its own failures */ }
    }
  }
}

/** A store fed by the host's `sourceFacts` messages. */
export function attachSourceFacts(host: HostBridge): SourceFactsStore {
  const store = new SourceFactsStore();
  host.on("sourceFacts", (msg) => store.set(msg.facts));
  return store;
}

/** Feeds the source's headings to the outline as they arrive; a \part (level -1) shows at the chapter level. Returns the unsubscribe. */
export function attachSourceOutline(store: SourceFactsStore | undefined, outline: { setOutlineSource(entries: readonly OutlineSourceEntry[]): void }): () => void {
  if (!store) { return () => undefined; }
  return store.subscribe((facts) => {
    outline.setOutlineSource(facts.sections.map((section) => ({ title: section.title, level: Math.max(0, section.level) })));
  });
}
