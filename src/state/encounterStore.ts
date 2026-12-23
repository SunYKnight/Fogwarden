import { applyPatches, enablePatches, produceWithPatches, type Draft, type Patch } from 'immer';
import { create } from 'zustand';
import type { BattleMap, Encounter } from '@/core/model';
import { HeightField } from '@/core/terrain/heightfield';
import { settleAreas } from './areaLifetime';
import { History } from './history';

enablePatches();

// The log records what happened, chat what was said and fog what players have
// seen; undoing a move must neither erase its log line nor re-fog explored
// ground. Updates touching only these fields (dice rolls, notes, chat, fog
// tracking, fog brush) leave no step.
const UNTRACKED: Record<string, boolean> = { log: true, fog: true, chat: true };

/** True for a patch that is part of an undo step: outside the log, chat and fog. */
export function isTrackedPatch(patch: Patch): boolean {
  return !UNTRACKED[String(patch.path[0])];
}

let history = new History();

/** Where a remote DM's store sends its changes: the desktop app applies them and owns the undo history. */
export interface EncounterRemote {
  /** Whether the desktop takes changes now; tells the DM when it does not. */
  accepts(): boolean;
  /** `patches` were applied to the store already, ahead of the desktop. */
  update(patches: Patch[], label: string): void;
  undo(): void;
  redo(): void;
}

/**
 * A change of the open encounter; `from` and `to` are store revisions. `patches` is null when `open` or
 * `close` replaced the encounter (and its map) as a whole, or the map changed.
 */
export interface EncounterChange {
  patches: Patch[] | null;
  from: number;
  to: number;
}

let remote: EncounterRemote | null = null;
const changeListeners = new Set<(change: EncounterChange) => void>();

/**
 * Runs the store as a remote DM's: changes go to `next` instead of the local history, and since the store
 * marks them saved at once, autosave never writes the encounter. Null runs the store locally again.
 */
export function setEncounterRemote(next: EncounterRemote | null): void {
  remote = next;
  history.clear();
}

/** Calls `listener` after every change by `update`, `undo`, `redo`, `open` and `close`; returns the unsubscribe. */
export function onEncounterChange(listener: (change: EncounterChange) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function notify(change: EncounterChange): void {
  for (const listener of changeListeners) {
    listener(change);
  }
}

function changed(next: Encounter, patches: Patch[]): void {
  const from = useEncounterStore.getState().revision;
  useEncounterStore.setState({
    encounter: next,
    revision: from + 1,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  });
  notify({ patches, from, to: from + 1 });
}

/** Play changed the map: autosave writes it, and remote DMs get it like a newly opened one. */
function mapChanged(next: BattleMap): void {
  useEncounterStore.setState((s) => ({
    map: next,
    mapRevision: s.mapRevision + 1,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  }));
  const { revision } = useEncounterStore.getState();
  notify({ patches: null, from: revision, to: revision });
}

interface EncounterState {
  encounter: Encounter | null;
  /** Map the encounter plays on; play changes door and light states in the encounter and only regions here. */
  map: BattleMap | null;
  terrain: HeightField | null;
  /**
   * Incremented on every encounter change; autosave and player sync watch it. Never reset, so a
   * late save of the previous encounter cannot mark this one's edits saved.
   */
  revision: number;
  savedRevision: number;
  /** Incremented when Play changes the map (`updateMap` and its undo); autosave writes the map then. */
  mapRevision: number;
  selectedCombatantId: string | null;
  canUndo: boolean;
  canRedo: boolean;

  open(encounter: Encounter, map: BattleMap | null): void;
  close(): void;
  /** Applies `recipe`; changes outside the log and fog become one undo step named `label`. */
  update(recipe: (draft: Draft<Encounter>) => void, label?: string): void;
  /**
   * Changes the map itself from Play, for effects that are part of the place (regions); one undo step named
   * `label`, saved into the map document at once. Walls, terrain and the grid are the map editor's to change.
   */
  updateMap(recipe: (draft: Draft<BattleMap>) => void, label: string): void;
  /**
   * Another version of the encounter's map document, e.g. from the map editor, takes the map's place. The
   * encounter with its undo steps and explored fog stays; steps that changed the old map go.
   */
  replaceMap(map: BattleMap): void;
  /** Reverts the last undo step; returns its label, null when there was none. */
  undo(): string | null;
  redo(): string | null;
  select(combatantId: string | null): void;
  markSaved(revision: number): void;
}

export const useEncounterStore = create<EncounterState>((set, get) => ({
  encounter: null,
  map: null,
  terrain: null,
  revision: 0,
  savedRevision: 0,
  mapRevision: 0,
  selectedCombatantId: null,
  canUndo: false,
  canRedo: false,

  open: (encounter, map) => {
    history.clear();
    set((s) => ({
      encounter,
      map,
      terrain: map ? HeightField.fromMap(map) : null,
      savedRevision: s.revision,
      selectedCombatantId: null,
      canUndo: false,
      canRedo: false,
    }));
    notify({ patches: null, from: get().revision, to: get().revision });
  },

  close: () => {
    history.clear();
    set({ encounter: null, map: null, terrain: null, selectedCombatantId: null, canUndo: false, canRedo: false });
    notify({ patches: null, from: get().revision, to: get().revision });
  },

  update: (recipe, label = 'Change') => {
    const { encounter } = get();
    if (!encounter) {
      throw new Error('No encounter is open');
    }
    // Areas follow their casters whatever the change was: lost concentration,
    // a failed save, a removed combatant.
    const accepted = !remote || remote.accepts();
    const [next, patches, inverse] = produceWithPatches(encounter, (draft) => {
      if (accepted) {
        recipe(draft);
        settleAreas(draft);
      }
    });
    const undoable = patches.filter(isTrackedPatch);
    if (remote && next !== encounter) {
      set((s) => ({ encounter: next, revision: s.revision + 1, savedRevision: s.revision + 1 }));
      remote.update(patches, label);
    } else if (!remote && next !== encounter) {
      if (undoable.length > 0) {
        history.push({ kind: 'patches', label, patches: undoable, inverse: inverse.filter(isTrackedPatch) });
      }
      changed(next, patches);
    }
  },

  updateMap: (recipe, label) => {
    const { map } = get();
    if (!map || remote) {
      throw new Error(remote ? 'Only the desktop app can change the map' : 'The encounter has no map');
    }
    const [next, patches, inverse] = produceWithPatches(map, recipe);
    if (next !== map) {
      history.push({ kind: 'patches', label, patches, inverse, scope: 'map' });
      mapChanged(next);
    }
  },

  replaceMap: (map) => {
    history.dropMapSteps();
    set({ map, terrain: HeightField.fromMap(map), canUndo: history.canUndo, canRedo: history.canRedo });
    notify({ patches: null, from: get().revision, to: get().revision });
  },

  // A remote DM's step comes back with the desktop's patches; its label is
  // the desktop's to show.
  undo: () => {
    remote?.undo();
    return remote ? null : applyHistoryStep('undo');
  },
  redo: () => {
    remote?.redo();
    return remote ? null : applyHistoryStep('redo');
  },

  select: (selectedCombatantId) => set({ selectedCombatantId }),
  markSaved: (revision) => set((s) => ({ savedRevision: Math.max(s.savedRevision, revision) })),
}));

/**
 * Closes the open encounter so that it can come back exactly as it was. Returns the function that puts it back
 * with its map, selection and undo steps; flush it first, since a closed encounter is not saved.
 */
export function setAsideEncounter(): () => void {
  const { encounter, map, terrain, selectedCombatantId } = useEncounterStore.getState();
  const steps = history;
  history = new History();
  useEncounterStore.getState().close();
  return () => {
    history = steps;
    useEncounterStore.setState((s) => ({
      encounter,
      map,
      terrain,
      selectedCombatantId,
      savedRevision: s.revision,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
    }));
    const { revision } = useEncounterStore.getState();
    notify({ patches: null, from: revision, to: revision });
  };
}

function applyHistoryStep(direction: 'undo' | 'redo'): string | null {
  const { encounter, map } = useEncounterStore.getState();
  const entry = encounter ? (direction === 'undo' ? history.takeUndo() : history.takeRedo()) : undefined;
  const patches = entry?.kind === 'patches' ? (direction === 'undo' ? entry.inverse : entry.patches) : null;
  if (map && patches && entry?.kind === 'patches' && entry.scope === 'map') {
    mapChanged(applyPatches(map, patches));
  } else if (encounter && patches) {
    changed(applyPatches(encounter, patches), patches);
  }
  return entry?.label ?? null;
}
