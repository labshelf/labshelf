// A value the host sends to the reader, kept for the features that read it and passed to subscribers when it arrives.

/** Holds the latest value and tells subscribers; undefined until the first `set`. */
export class ValueStore<T> {
  private value: T | undefined;
  private readonly listeners = new Set<(value: T) => void>();

  get current(): T | undefined { return this.value; }

  /** Calls `listener` with the value now when it is known, and again on each `set`; returns the unsubscribe. */
  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    if (this.value !== undefined) { listener(this.value); }
    return () => { this.listeners.delete(listener); };
  }

  set(value: T): void {
    this.value = value;
    for (const listener of [...this.listeners]) {
      // One failing consumer must not keep the others from the value.
      try { listener(value); } catch { /* the consumer logs its own failures */ }
    }
  }
}
