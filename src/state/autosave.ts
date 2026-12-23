import type { BattleMap, DocRef, Region } from '@/core/model';
import { sameValue } from '@/core/sameValue';
import { serialQueue } from '@/ui/library/serialQueue';
import { useAppStore } from './appStore';
import { useEditorStore } from './editorStore';
import { useEncounterStore } from './encounterStore';
import { useLibraryStore } from './libraryStore';
import { registerPendingWrite } from './pendingWrites';

const DELAY_MS = 800;

// Saves run one after another. Overlapping saves of one document could pair
// one save's terrain with the other's heightmap scale, or delete a fog mask
// the newer save just wrote. The map editor's and Play's maps share a queue:
// both may write the same map.
const inMapQueue = serialQueue();
const inEncounterQueue = serialQueue();

/** Saves pending map edits now, e.g. before leaving the editor; resolves after earlier saves. */
export function flushMap(): Promise<void> {
  return inMapQueue(async () => {
    const editor = useEditorStore.getState();
    const revision = editor.revision;
    if (editor.map && revision !== editor.savedRevision) {
      await useAppStore.getState().repository.save('map', editor.snapshot());
      useEditorStore.getState().markSaved(revision);
    }
  });
}

/** Saves pending encounter changes now; resolves after earlier saves. */
export function flushEncounter(): Promise<void> {
  return inEncounterQueue(async () => {
    const state = useEncounterStore.getState();
    const revision = state.revision;
    if (state.encounter && revision !== state.savedRevision) {
      await useAppStore.getState().repository.saveEncounter(state.encounter);
      useEncounterStore.getState().markSaved(revision);
    }
  });
}

/** The map document once every earlier map save has landed. */
export function loadMap(ref: DocRef): Promise<BattleMap> {
  return inMapQueue(() => useAppStore.getState().repository.load('map', ref));
}

/** What Play changed on a map: its copy of the stored map (`before`) and the changed one. */
interface PlayMapChange {
  ref: DocRef;
  before: BattleMap;
  after: BattleMap;
}

// Changes still to save by map id. Kept here, not read from the store when
// their turn comes: the encounter may be closed by then.
const playMapChanges = new Map<string, PlayMapChange>();

/** Same content; the time stamp alone differs after every save. */
function sameMap(a: BattleMap, b: BattleMap): boolean {
  return sameValue({ ...a, updatedAt: '' }, { ...b, updatedAt: '' });
}

/** `stored` with the regions added, changed and removed between `before` and `after`. */
function mergeRegions(stored: Region[], before: Region[], after: Region[]): Region[] {
  const known = new Map(before.map((r) => [r.id, r]));
  const kept = new Set(after.map((r) => r.id));
  const changed = new Map(after.filter((r) => !sameValue(r, known.get(r.id))).map((r) => [r.id, r]));
  const present = new Set(stored.map((r) => r.id));
  return [
    ...stored.filter((r) => kept.has(r.id) || !known.has(r.id)).map((r) => changed.get(r.id) ?? r),
    ...[...changed.values()].filter((r) => !present.has(r.id)),
  ];
}

/**
 * Puts Play's region changes into the stored map, which the map editor or a remote DM may have changed since Play
 * loaded it; Play then shows that map.
 */
async function savePlayMap(change: PlayMapChange): Promise<void> {
  const { repository } = useAppStore.getState();
  const { ref, before, after } = change;
  let stored: BattleMap;
  try {
    stored = await repository.load('map', ref);
  } catch (error) {
    // Deleted, or its pack was switched off: no retry can save it.
    if ((await repository.sourceOf('map', ref.id)) === null) playMapChanges.delete(ref.id);
    throw error;
  }
  const regions = sameValue(stored.regions, before.regions)
    ? after.regions
    : mergeRegions(stored.regions, before.regions, after.regions);
  const saved = await repository.save('map', { ...stored, regions });
  const newer = playMapChanges.get(ref.id);
  if (newer === change) {
    playMapChanges.delete(ref.id);
  } else if (newer) {
    newer.before = after;
  }
  const play = useEncounterStore.getState();
  if (play.map === after && !sameMap(stored, before)) {
    play.replaceMap(saved);
  }
}

/** Saves the map changes made in Play now; resolves after earlier map saves. */
export function flushPlayMap(): Promise<void> {
  return inMapQueue(async () => {
    for (const change of [...playMapChanges.values()]) {
      await savePlayMap(change);
    }
  });
}

/** Shows the stored map in Play when it is no longer the one Play holds. */
export function refreshPlayMap(): Promise<void> {
  return inMapQueue(async () => {
    const { encounter, map } = useEncounterStore.getState();
    const { repository } = useAppStore.getState();
    const ref = encounter?.map;
    // A remote DM's Play shows the desktop's map, and a change still to save
    // brings the stored map with it.
    if (ref && repository.storage.kind !== 'remote-dm' && !playMapChanges.has(ref.id)) {
      const stored = await repository.load('map', ref);
      // Opened while its map was missing: its fog can only be read now.
      const fog = encounter.fog.unread
        ? (await repository.loadEncounter(encounter.campaignId, encounter.id)).fog
        : null;
      const now = useEncounterStore.getState();
      const same = now.encounter?.id === encounter.id && now.map === map;
      if (same && fog) {
        now.update((draft) => void (draft.fog = fog));
      }
      if (same && !(map && sameMap(stored, map))) {
        now.replaceMap(stored);
      }
    }
  });
}

registerPendingWrite({
  pending: () => {
    const { map, revision, savedRevision } = useEditorStore.getState();
    return map !== null && revision !== savedRevision;
  },
  flush: flushMap,
  reset: () => useEditorStore.getState().close(),
});
registerPendingWrite({
  pending: () => {
    const { encounter, revision, savedRevision } = useEncounterStore.getState();
    return encounter !== null && revision !== savedRevision;
  },
  flush: flushEncounter,
  reset: () => useEncounterStore.getState().close(),
});
registerPendingWrite({
  pending: () => playMapChanges.size > 0,
  flush: flushPlayMap,
  reset: () => playMapChanges.clear(),
});

/**
 * Saves the open map and encounter a short while after the last change, and the map Play plays on at once
 * when Play changes it. Play follows its map whenever a library reload finds another version of it: edited,
 * restored, imported or written by a remote DM. Returns a function that stops autosaving after flushing pending
 * changes.
 */
export function startAutosave(): () => Promise<void> {
  let mapTimer: number | undefined;
  let encounterTimer: number | undefined;
  const { reportError } = useAppStore.getState();

  const stopEditor = useEditorStore.subscribe((s, prev) => {
    if (s.revision !== prev.revision) {
      window.clearTimeout(mapTimer);
      mapTimer = window.setTimeout(() => flushMap().catch(reportError), DELAY_MS);
    }
  });

  const stopEncounter = useEncounterStore.subscribe((s, prev) => {
    if (s.revision !== prev.revision) {
      window.clearTimeout(encounterTimer);
      encounterTimer = window.setTimeout(() => flushEncounter().catch(reportError), DELAY_MS);
    }
  });

  const stopPlayMap = useEncounterStore.subscribe((s, prev) => {
    const ref = s.encounter?.map;
    if (s.mapRevision !== prev.mapRevision && ref && s.map && prev.map) {
      const before = playMapChanges.get(ref.id)?.before ?? prev.map;
      playMapChanges.set(ref.id, { ref, before, after: s.map });
      flushPlayMap().catch(reportError);
    }
  });

  const stopLibrary = useLibraryStore.subscribe((s, prev) => {
    const { encounter, map } = useEncounterStore.getState();
    const listed =
      encounter?.map && s.listings.map !== prev.listings.map
        ? s.listings.map.entries.find((e) => e.ref.id === encounter.map!.id)
        : undefined;
    if (listed && !(map && sameMap(listed.doc, map))) refreshPlayMap().catch(reportError);
  });

  return async () => {
    stopEditor();
    stopEncounter();
    stopPlayMap();
    stopLibrary();
    window.clearTimeout(mapTimer);
    window.clearTimeout(encounterTimer);
    await Promise.all([flushMap(), flushEncounter(), flushPlayMap()]);
  };
}
