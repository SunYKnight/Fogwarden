import { beforeEach, describe, expect, it } from 'vitest';
import type { SoundLibraryFile } from '@/core/atmosphere/soundLibrary';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { addMood, addTracks, reloadSounds, useSoundStore } from './soundStore';

const MINE = 'library/sounds/sounds.json';

function soundFile(...names: string[]): string {
  const moods = names.map((name) => ({ id: name.toLowerCase(), name, tracks: [] }));
  return JSON.stringify({ schema: 'sounds', version: 1, moods, effects: [] });
}

describe('sound library', () => {
  let storage: MemoryStorage;
  const mine = () => JSON.parse(storage.files.data.get(MINE) as string) as SoundLibraryFile;
  const moods = () => useSoundStore.getState().library.moods.map((m) => m.name);
  const errors = () => useAppStore.getState().notices.map((n) => n.message);

  beforeEach(() => {
    storage = new MemoryStorage();
    for (const pack of ['good', 'broken']) {
      storage.files.data.set(`packs/${pack}/pack.json`, JSON.stringify({ id: pack, name: pack }));
    }
    storage.files.data.set('packs/good/sounds/sounds.json', soundFile('Harbour'));
    storage.files.data.set('packs/broken/sounds/sounds.json', '{ "moods": ');
    storage.files.data.set(MINE, soundFile('Rain'));
    useAppStore.setState({ repository: new Repository(storage), notices: [] });
    useSoundStore.setState({ problems: [] });
  });

  it('loads the other folders beside a broken one, which it reports once', async () => {
    await reloadSounds();
    expect(moods()).toEqual(expect.arrayContaining(['Rain', 'Harbour']));
    await addMood('Storm');
    expect(mine().moods.map((m) => m.name)).toEqual(['Rain', 'Storm']);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]).toContain('packs/broken/sounds/sounds.json');
  });

  it('never replaces an own file it cannot read', async () => {
    storage.files.data.set(MINE, '{ "moods": [ my work');
    await reloadSounds();
    expect(moods()).toContain('Harbour');
    await expect(addMood('Storm')).rejects.toThrow(MINE);
    await expect(addTracks('tavern', [new File(['x'], 'a.mp3')])).rejects.toThrow(MINE);
    expect(storage.files.data.get(MINE)).toBe('{ "moods": [ my work');
    expect(storage.files.data.has('library/sounds/a.mp3')).toBe(false);
  });

  it('keeps every one of several edits made at once, and what was written by hand since the last load', async () => {
    await reloadSounds();
    storage.files.data.set(MINE, soundFile('Rain', 'By hand'));
    const track = () => new File(['x'], 'song.mp3');
    await Promise.all([addMood('Storm'), addMood('Storm'), addTracks('rain', [track()]), addTracks('rain', [track()])]);
    expect(mine().moods.map((m) => m.id)).toEqual(['rain', 'by hand', 'storm', 'storm-2']);
    expect(mine().moods[0]!.tracks).toEqual(['song.mp3', 'song-2.mp3']);
  });
});
