import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BitSet } from '@/core/binary';
import { createEncounter, createMap, type BattleMap, type Encounter, type Region } from '@/core/model';
import { fogSize } from '@/core/vision/fog';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from './appStore';
import { flushEncounter, flushMap, flushPlayMap, refreshPlayMap, startAutosave } from './autosave';
import { useEditorStore } from './editorStore';
import { addLog } from './encounterActions';
import { useEncounterStore } from './encounterStore';
import { useLibraryStore } from './libraryStore';
import { flushPendingWrites, hasPendingWrites } from './pendingWrites';

/** A repository whose encounter saves finish only when the test says so. */
function heldSaves() {
  const repository = new Repository(new MemoryStorage());
  const started: string[] = [];
  const finish: (() => void)[] = [];
  vi.spyOn(repository, 'saveEncounter').mockImplementation((encounter: Encounter) => {
    started.push(encounter.name);
    const { promise, resolve } = Promise.withResolvers<Encounter>();
    finish.push(() => resolve(encounter));
    return promise;
  });
  useAppStore.setState({ repository });
  return { started, finish };
}

function note(text: string): void {
  useEncounterStore.getState().update((d) => addLog(d, 'note', text));
}

describe('autosave', () => {
  it('starts a save only after the one before it finished', async () => {
    const { started, finish } = heldSaves();
    useEncounterStore.getState().open(createEncounter('Ambush', 'c', null), null);
    note('first');
    const first = flushEncounter();
    await vi.waitFor(() => expect(started).toHaveLength(1));
    note('second');
    const second = flushEncounter();
    await Promise.resolve();
    expect(started).toHaveLength(1);
    finish[0]!();
    await vi.waitFor(() => expect(started).toHaveLength(2));
    finish[1]!();
    await Promise.all([first, second]);
    const state = useEncounterStore.getState();
    expect(state.savedRevision).toBe(state.revision);
  });

  it('never counts edits of the next encounter as saved by a late save of the previous one', async () => {
    const { started, finish } = heldSaves();
    useEncounterStore.getState().open(createEncounter('Ambush', 'c', null), null);
    note('ambush');
    const late = flushEncounter();
    await vi.waitFor(() => expect(started).toEqual(['Ambush']));
    useEncounterStore.getState().open(createEncounter('Siege', 'c', null), null);
    note('siege');
    finish[0]!();
    await late;
    const state = useEncounterStore.getState();
    expect(state.encounter!.name).toBe('Siege');
    expect(state.savedRevision).not.toBe(state.revision);
  });
});

const region = (id: string): Region => ({
  id,
  name: id,
  polygon: [
    { x: 0, y: 0 },
    { x: 5, y: 0 },
    { x: 5, y: 5 },
  ],
  kind: 'obscured',
  light: null,
  color: '#808080',
  hiddenFromPlayers: false,
  notes: '',
  sound: null,
});
const ref = { area: 'data', id: 'chapel' } as const;

describe('the map Play and the map editor share', () => {
  let repository: Repository;
  let stop: () => Promise<void>;

  beforeEach(async () => {
    vi.stubGlobal('window', globalThis);
    repository = new Repository(new MemoryStorage());
    useAppStore.setState({ repository, notices: [] });
    const map = await repository.save('map', {
      ...createMap({ name: 'Chapel', image: null, squaresX: 4, squaresY: 4, pxPerSquare: 70 }),
      id: ref.id,
    });
    useEncounterStore.getState().open({ ...createEncounter('Ambush', 'c', ref), id: 'ambush' }, map);
    useEditorStore.getState().open(map);
    stop = startAutosave();
  });

  afterEach(async () => {
    await stop();
    useEditorStore.getState().close();
    useEncounterStore.getState().close();
    vi.unstubAllGlobals();
  });

  const playRegions = () => useEncounterStore.getState().map!.regions.map((r) => r.id);
  const storedMap = (): Promise<BattleMap> => repository.load('map', ref);
  const editName = (name: string) => useEditorStore.getState().edit('Rename', (d) => void (d.name = name));

  it('keeps what the editor saved when Play then changes a region', async () => {
    useEditorStore.getState().edit('Prepare', (d) => {
      d.name = 'Chapel with a new wall';
      d.regions.push(region('pit'));
    });
    await flushMap();
    useEncounterStore.getState().updateMap((d) => void d.regions.push(region('fog')), 'Add fog');
    await flushPlayMap();

    const stored = await storedMap();
    expect(stored.name).toBe('Chapel with a new wall');
    expect(stored.regions.map((r) => r.id)).toEqual(['pit', 'fog']);
    // Play shows the merged map from then on.
    expect(useEncounterStore.getState().map!.name).toBe('Chapel with a new wall');
    expect(playRegions()).toEqual(['pit', 'fog']);
  });

  it('keeps Play undo and redo while nobody else changes the map', async () => {
    const { updateMap, undo, redo } = useEncounterStore.getState();
    updateMap((d) => void d.regions.push(region('fog'), region('ice')), 'Add areas');
    updateMap((d) => void d.regions.splice(0, 1), 'Remove fog');
    await flushPlayMap();
    undo();
    await flushPlayMap();
    expect((await storedMap()).regions.map((r) => r.id)).toEqual(['fog', 'ice']);
    expect(redo()).toBe('Remove fog');
    await flushPlayMap();
    expect((await storedMap()).regions.map((r) => r.id)).toEqual(['ice']);
  });

  it('shows the edited map in Play without touching the fight, its fog or its undo steps', async () => {
    const { update } = useEncounterStore.getState();
    update((d) => void (d.name = 'Ambush at dusk'), 'Rename');
    update((d) => void (d.fog.exploredBy.thorin = 'AAAA'));
    editName('Chapel, rebuilt');
    await flushMap();
    await refreshPlayMap();

    const play = useEncounterStore.getState();
    expect(play.map!.name).toBe('Chapel, rebuilt');
    expect(play.encounter).toMatchObject({ name: 'Ambush at dusk', fog: { exploredBy: { thorin: 'AAAA' } } });
    expect(play.revision).not.toBe(play.savedRevision);
    expect(play.undo()).toBe('Rename');
  });

  it('follows a map that a remote DM or a restore wrote, once the library is read again', async () => {
    await repository.save('map', { ...(await storedMap()), name: 'Chapel, from the laptop' });
    await useLibraryStore.getState().refresh('map');
    await vi.waitFor(() => expect(useEncounterStore.getState().map!.name).toBe('Chapel, from the laptop'));
  });

  it('reports a region change of a deleted map once and does not write the map again', async () => {
    await repository.remove('map', ref.id);
    useEncounterStore.getState().updateMap((d) => void d.regions.push(region('fog')), 'Add fog');
    await flushPendingWrites();
    expect(useAppStore.getState().notices.map((n) => n.message)).toEqual([expect.stringContaining('No map "chapel"')]);
    expect(hasPendingWrites()).toBe(false);
    expect(await repository.sourceOf('map', ref.id)).toBeNull();
  });

  it('brings the explored fog back with a map that was missing when the encounter was opened', async () => {
    const files = (repository.storage as MemoryStorage).files.data;
    const map = await storedMap();
    const encounter = createEncounter('Tracker', 'c', ref);
    const { cellsX, cellsY } = fogSize(map.grid, encounter.fog.cellsPerSquare);
    const bits = new BitSet(cellsX * cellsY);
    bits.set(1, true);
    const exploredBy = { thorin: bits.toBase64() };
    await repository.saveEncounter({ ...encounter, fog: { ...encounter.fog, exploredBy } });
    const mapFiles = [...files].filter(([path]) => path.startsWith('library/maps/'));
    await repository.remove('map', ref.id);
    useEncounterStore.getState().open(await repository.loadEncounter('c', encounter.id), null);
    note('played as a tracker');
    await flushEncounter();

    mapFiles.forEach(([path, bytes]) => files.set(path, bytes));
    await useLibraryStore.getState().refresh('map');
    await vi.waitFor(() => expect(useEncounterStore.getState().map?.name).toBe(map.name));
    expect(useEncounterStore.getState().encounter!.fog.exploredBy).toEqual(exploredBy);
    await flushEncounter();
    expect((await repository.loadEncounter('c', encounter.id)).fog.exploredBy).toEqual(exploredBy);
  });
});
