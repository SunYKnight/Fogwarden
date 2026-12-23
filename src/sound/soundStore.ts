import { create } from 'zustand';
import { chooseMood, nextTrack, setPlaying, SILENCE, type MusicState } from '@/core/atmosphere/playlist';
import {
  mergeSoundLibraries,
  type LoadedEffect,
  type SoundLibrary,
  type SoundEffect,
  type SoundLibraryFile,
  type Track,
} from '@/core/atmosphere/soundLibrary';
import { freeDocumentId } from '@/core/import/ids';
import type { AssetRef } from '@/core/model';
import { importSoundFile, loadMySounds, loadSounds, saveMySounds } from '@/data/soundFiles';
import type { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { trackWrites } from '@/state/pendingWrites';
import { serialQueue } from '@/ui/library/serialQueue';

interface SoundState {
  /** Moods and effects of every sound folder. */
  library: SoundLibrary;
  /** Messages of the `sounds.json` files that could not be read, each reported once. */
  problems: string[];
  music: MusicState;
}

/** The DM's sound library and music; the scene's moods live in `encounter.atmosphere`. */
export const useSoundStore = create<SoundState>(() => ({
  library: mergeSoundLibraries([]),
  problems: [],
  music: SILENCE,
}));

type EffectListener = (asset: AssetRef, volume: number) => void;
const effectListeners = new Set<EffectListener>();

/** Calls `listener` for every sound board effect the DM plays; returns the unsubscribe function. */
export function onSoundEffect(listener: EffectListener): () => void {
  effectListeners.add(listener);
  return () => effectListeners.delete(listener);
}

export function currentTrack(state: Pick<SoundState, 'library' | 'music'>): Track | null {
  const mood = state.library.moods.find((m) => m.id === state.music.moodId);
  return mood?.tracks[state.music.trackIndex] ?? null;
}

/** Reads every sound folder again; a broken `sounds.json` is reported and the others still load. */
export async function reloadSounds(): Promise<void> {
  const { repository, reportError } = useAppStore.getState();
  const { library, problems } = await loadSounds(repository);
  const reported = new Set(useSoundStore.getState().problems);
  useSoundStore.setState({ library, problems: problems.map((p) => p.message) });
  problems.filter((p) => !reported.has(p.message)).forEach(reportError);
}

const inSoundQueue = serialQueue();
const track = trackWrites();

/**
 * Changes the user's `sounds.json`, the only one the app edits, from its current content. Edits run one after
 * another; while the file cannot be read, none is made, so it is never replaced.
 */
function editMySounds(
  change: (mine: SoundLibraryFile, repository: Repository) => SoundLibraryFile | Promise<SoundLibraryFile>,
): Promise<void> {
  return track(
    inSoundQueue(async () => {
      const { repository } = useAppStore.getState();
      await saveMySounds(repository, await change(await loadMySounds(repository), repository));
      await reloadSounds();
    }),
  );
}

/** Plays `moodId` in the current phase (combat or not) of the running encounter; undoable. */
export function selectMood(moodId: string | null): void {
  const { update } = useEncounterStore.getState();
  update((draft) => {
    draft.atmosphere = chooseMood(draft.atmosphere, draft.round > 0, moodId);
  }, 'Change mood');
}

export function setCombatMood(moodId: string | null): void {
  useEncounterStore.getState().update((draft) => void (draft.atmosphere.combatMood = moodId), 'Combat mood');
}

export function togglePlaying(): void {
  const { music } = useSoundStore.getState();
  useSoundStore.setState({ music: setPlaying(music, !music.playing, Date.now()) });
}

export function skipTrack(): void {
  const { music, library } = useSoundStore.getState();
  const count = library.moods.find((m) => m.id === music.moodId)?.tracks.length ?? 0;
  useSoundStore.setState({ music: nextTrack(music, count, Date.now()) });
}

export function playEffect(effect: LoadedEffect): void {
  for (const listener of effectListeners) {
    listener(effect.asset, effect.volume);
  }
}

/** Copies audio files into the sound folder and appends them to a mood (created when it is a default one). */
export function addTracks(moodId: string, files: readonly File[]): Promise<void> {
  return editMySounds(async (mine, repository) => {
    const names: string[] = [];
    for (const file of files) {
      names.push(await importSoundFile(repository, file));
    }
    const name = useSoundStore.getState().library.moods.find((m) => m.id === moodId)?.name ?? moodId;
    return {
      ...mine,
      moods: mine.moods.some((m) => m.id === moodId)
        ? mine.moods.map((m) => (m.id === moodId ? { ...m, tracks: [...m.tracks, ...names] } : m))
        : [...mine.moods, { id: moodId, name, tracks: names }],
    };
  });
}

/** Takes a track out of a mood; the audio file stays in the sound folder. */
export function removeTrack(moodId: string, track: string): Promise<void> {
  return editMySounds((mine) => ({
    ...mine,
    moods: mine.moods.map((m) => (m.id === moodId ? { ...m, tracks: m.tracks.filter((t) => t !== track) } : m)),
  }));
}

export async function addMood(name: string): Promise<string> {
  let id = '';
  await editMySounds((mine) => {
    const known = [...useSoundStore.getState().library.moods, ...mine.moods];
    id = freeDocumentId(name, 'mood', new Set(known.map((m) => m.id)));
    return { ...mine, moods: [...mine.moods, { id, name, tracks: [] }] };
  });
  return id;
}

export function addEffects(files: readonly File[]): Promise<void> {
  return editMySounds(async (mine, repository) => {
    const known = [...useSoundStore.getState().library.effects, ...mine.effects];
    const taken = new Set(known.map((e) => e.id));
    const effects: SoundEffect[] = [];
    for (const file of files) {
      const fileName = await importSoundFile(repository, file);
      const name = file.name.replace(/\.[^.]*$/, '');
      const id = freeDocumentId(name, 'effect', taken);
      taken.add(id);
      effects.push({ id, name, file: fileName, volume: 1 });
    }
    return { ...mine, effects: [...mine.effects, ...effects] };
  });
}

/** Takes an effect off the sound board; the audio file stays in the sound folder. */
export function removeEffect(id: string): Promise<void> {
  return editMySounds((mine) => ({ ...mine, effects: mine.effects.filter((e) => e.id !== id) }));
}
