import {
  emptySoundLibrary,
  mergeSoundLibraries,
  soundLibraryFileSchema,
  type SoundLibrary,
  type SoundLibraryFile,
  type SoundSource,
} from '@/core/atmosphere/soundLibrary';
import { errorMessage } from '@/core/errors';
import type { StorageArea } from '@/core/model';
import { MY_CONTENT, MY_CONTENT_SOURCE } from './packs';
import { DataError, type Repository } from './repository';
import { safeFileName } from './storage';

const SOUNDS_DIR = 'sounds';
/** The data root's sound folder: imported audio files and the user's `sounds.json`. */
const USER_SOUNDS_DIR = `${MY_CONTENT_SOURCE.root}/${SOUNDS_DIR}`;
const SOUNDS_FILE = 'sounds.json';

async function readSoundFile(repository: Repository, area: StorageArea, dir: string): Promise<SoundLibraryFile> {
  const path = `${dir}/${SOUNDS_FILE}`;
  const text = (await repository.storage.exists(area, path)) ? await repository.storage.readText(area, path) : null;
  let file = emptySoundLibrary();
  try {
    file = text === null ? file : soundLibraryFileSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new DataError(errorMessage(error), area, path);
  }
  return file;
}

/** The user's own `sounds.json` as it is now, for an edit; fails while it cannot be read. */
export function loadMySounds(repository: Repository): Promise<SoundLibraryFile> {
  return readSoundFile(repository, 'data', USER_SOUNDS_DIR);
}

/**
 * Moods and sound board of the `sounds` folders of My content and every enabled pack; pack entries are locked.
 * A folder whose `sounds.json` cannot be read is left out and reported in `problems`.
 */
export async function loadSounds(repository: Repository): Promise<{ library: SoundLibrary; problems: DataError[] }> {
  const problems: DataError[] = [];
  const sources = await Promise.all(
    (await repository.librarySources()).map(async ({ pack, area, root }): Promise<SoundSource[]> => {
      const dir = `${root}/${SOUNDS_DIR}`;
      const found: SoundSource[] = [];
      try {
        found.push({ area, dir, locked: pack !== MY_CONTENT, file: await readSoundFile(repository, area, dir) });
      } catch (error) {
        problems.push(error instanceof DataError ? error : new DataError(errorMessage(error), area, dir));
      }
      return found;
    }),
  );
  return { library: mergeSoundLibraries(sources.flat()), problems };
}

/** Writes the user's `sounds.json`, pretty-printed for hand edits. */
export function saveMySounds(repository: Repository, file: SoundLibraryFile): Promise<void> {
  return repository.storage.writeText(`${USER_SOUNDS_DIR}/${SOUNDS_FILE}`, `${JSON.stringify(file, null, 2)}\n`);
}

/** Copies an audio file into the user's sound folder under a free name; returns that name. */
export async function importSoundFile(repository: Repository, file: File): Promise<string> {
  const safe = safeFileName(file.name);
  const dot = safe.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ''];
  let name = safe;
  for (let n = 2; await repository.storage.exists('data', `${USER_SOUNDS_DIR}/${name}`); n++) {
    name = `${stem}-${n}${extension}`;
  }
  await repository.storage.writeBytes(`${USER_SOUNDS_DIR}/${name}`, new Uint8Array(await file.arrayBuffer()));
  return name;
}
