import type { Patch } from 'immer';

export type HistoryEntry =
  /** `scope: 'map'` in Play's history: patches of the encounter's map instead of the encounter. */
  | { kind: 'patches'; label: string; patches: Patch[]; inverse: Patch[]; scope?: 'map' }
  | { kind: 'terrain'; label: string; before: Float32Array; after: Float32Array };

const MAX_ENTRIES = 40;

/** Bounded undo/redo stacks; pushing a new entry discards the redo branch. */
export class History {
  private past: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];

  push(entry: HistoryEntry): void {
    this.past.push(entry);
    if (this.past.length > MAX_ENTRIES) {
      this.past.shift();
    }
    this.future = [];
  }

  takeUndo(): HistoryEntry | undefined {
    const entry = this.past.pop();
    if (entry) {
      this.future.push(entry);
    }
    return entry;
  }

  takeRedo(): HistoryEntry | undefined {
    const entry = this.future.pop();
    if (entry) {
      this.past.push(entry);
    }
    return entry;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Entry the next undo reverts. */
  get newest(): HistoryEntry | undefined {
    return this.past.at(-1);
  }

  /** Drops the steps that changed the encounter's map, e.g. once another version of the map replaced it. */
  dropMapSteps(): void {
    const elsewhere = (entry: HistoryEntry) => entry.kind !== 'patches' || entry.scope !== 'map';
    this.past = this.past.filter(elsewhere);
    this.future = this.future.filter(elsewhere);
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}
