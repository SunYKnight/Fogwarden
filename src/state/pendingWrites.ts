/** A place that holds changes the data folder does not have yet: an open document, a queue, a text draft. */
export interface PendingWrite {
  /** Whether a change is unsaved or on its way to its file; false again once `flush` resolved. */
  pending(): boolean;
  /**
   * Writes every change now and resolves once it and the writes already running landed; rejects when one failed.
   * May hand the change to another registered place, e.g. a draft to its open encounter.
   */
  flush(): Promise<void>;
  /** Forgets what was read from the data folder; called once the app works with another one. */
  reset?(): void;
}

const places = new Set<PendingWrite>();

/**
 * Makes window close, the updater and the data folder switch wait for `place`. Returns the function that takes it
 * off again, for places that go away (a component's effect cleanup).
 */
export function registerPendingWrite(place: PendingWrite): () => void {
  places.add(place);
  return () => {
    places.delete(place);
  };
}

/**
 * Registers a place for running writes: the returned function counts a write as pending until it settles.
 * `reset` as in `PendingWrite`.
 */
export function trackWrites(reset?: () => void): <R>(write: Promise<R>) => Promise<R> {
  const running = new Set<Promise<unknown>>();
  registerPendingWrite({
    pending: () => running.size > 0,
    flush: async () => void (await Promise.all(running)),
    reset,
  });
  return (write) => {
    running.add(write);
    const settled = () => void running.delete(write);
    write.then(settled, settled);
    return write;
  };
}

export function hasPendingWrites(): boolean {
  return [...places].some((place) => place.pending());
}

/** Resolves once no registered place has anything left to write; rejects with the first failure. */
export async function flushPendingWrites(): Promise<void> {
  // Again until nothing is left: a flushed draft leaves its document unsaved.
  while (hasPendingWrites()) {
    const due = [...places].filter((place) => place.pending());
    // One failing place must not keep the others from saving.
    const results = await Promise.allSettled(due.map((place) => place.flush()));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) {
      throw failed.reason;
    }
  }
}

/** Lets every registered place forget the previous data folder. */
export function resetPendingWrites(): void {
  for (const place of places) {
    place.reset?.();
  }
}
