import { convertFileSrc, invoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core';
import type { AssetRef, StorageArea } from '@/core/model';
import type { HistoryListing, RestoreFile } from './history';
import type { DirEntry, SecretStore, Storage, StorageRoots } from './storage';

const PATH_HEADER = 'x-storage-path';

// Rust resolves every path against the data root of the moment, so a write
// during a switch could land in either folder.
let held = false;
const running = new Set<Promise<unknown>>();

const changeHandlers = new Set<(path: string) => void>();

/**
 * Calls `handler` with every data file or folder this app wrote or removed, once that is done; '' means any file
 * may have changed. Returns the unsubscribe function.
 */
export function watchDataFiles(handler: (path: string) => void): () => void {
  changeHandlers.add(handler);
  return () => changeHandlers.delete(handler);
}

/** Tells `watchDataFiles` handlers about files that changed without a write of this window. */
export function dataFilesChanged(path: string): void {
  for (const handler of changeHandlers) {
    handler(path);
  }
}

/**
 * Runs a command that changes the files or folders `paths` of the data folder, unless a switch to another folder
 * holds writes back.
 */
async function write(paths: string[], command: string, args: InvokeArgs, options?: InvokeOptions): Promise<void> {
  if (held) {
    throw new Error('Not saved: the data folder is being changed. Try again in a moment.');
  }
  const run = invoke<void>(command, args, options);
  running.add(run);
  try {
    await run;
  } finally {
    running.delete(run);
  }
  paths.forEach(dataFilesChanged);
}

/** `roots` of the data folder the app just moved to. */
async function moved(roots: Promise<StorageRoots>): Promise<StorageRoots> {
  const next = await roots;
  dataFilesChanged('');
  return next;
}

/**
 * Refuses every write into the data folder from now on, until the returned function is called; resolves once the
 * writes already running have ended.
 */
export async function holdDataWrites(): Promise<() => void> {
  held = true;
  await Promise.allSettled(running);
  return () => {
    held = false;
  };
}

export class TauriStorage implements Storage {
  readonly kind = 'tauri' as const;
  // Commands of the DM window; the player window reads no secrets.
  readonly secrets: SecretStore = {
    read: () => invoke('secrets_read'),
    write: (text) => invoke('secrets_write', { text }),
  };

  roots(): Promise<StorageRoots> {
    return invoke<StorageRoots>('storage_roots');
  }

  setDataRoot(absolutePath: string): Promise<StorageRoots> {
    return moved(invoke('storage_set_data_root', { path: absolutePath }));
  }

  readText(area: StorageArea, path: string): Promise<string> {
    return invoke<string>('storage_read_text', { area, path });
  }

  async readBytes(area: StorageArea, path: string): Promise<Uint8Array> {
    return new Uint8Array(await invoke<ArrayBuffer>('storage_read_bytes', { area, path }));
  }

  writeText(path: string, text: string): Promise<void> {
    return write([path], 'storage_write_text', { path, text });
  }

  // Raw IPC body avoids JSON-encoding image bytes; the path rides a header.
  writeBytes(path: string, bytes: Uint8Array): Promise<void> {
    return write([path], 'storage_write_bytes', bytes, { headers: { [PATH_HEADER]: encodeURIComponent(path) } });
  }

  list(area: StorageArea, dir: string): Promise<DirEntry[]> {
    return invoke<DirEntry[]>('storage_list', { area, path: dir });
  }

  exists(area: StorageArea, path: string): Promise<boolean> {
    return invoke<boolean>('storage_exists', { area, path });
  }

  remove(path: string): Promise<void> {
    return write([path], 'storage_remove', { path });
  }

  copy(area: StorageArea, from: string, to: string): Promise<void> {
    return write([to], 'storage_copy', { area, from, to });
  }

  async assetUrl(ref: AssetRef): Promise<string> {
    const absolute = await invoke<string>('storage_asset_path', { area: ref.area, path: ref.path });
    return convertFileSrc(absolute);
  }
}

/** Copies the data root into the existing empty folder `absolutePath` and switches to it (desktop only). */
export function copyDataRootTo(absolutePath: string): Promise<StorageRoots> {
  return moved(invoke('storage_copy_data_root', { path: absolutePath }));
}

/** Shows the data root in the OS file manager (desktop only). */
export function openDataRootFolder(): Promise<void> {
  return invoke<void>('storage_open_data_root');
}

/** Keeps remote DMs off the data folder, reads too, while this app saves, copies and switches it (desktop only). */
export function pauseRemoteFiles(paused: boolean): Promise<void> {
  return invoke<void>('storage_pause_remote', { paused });
}

/** Keeps a folder picked in a dialog reachable after a restart; others need a new pick then (desktop only). */
export function rememberFolder(absolutePath: string): Promise<void> {
  return invoke<void>('storage_remember_folder', { path: absolutePath });
}

/** Entries of a folder the user picked, outside the storage roots (desktop only). */
export function listFolder(absolutePath: string): Promise<DirEntry[]> {
  return invoke<DirEntry[]>('storage_list_folder', { path: absolutePath });
}

/** Copies the picked file `absolutePath` into the data area at `to` (desktop only). */
export function importFile(absolutePath: string, to: string): Promise<void> {
  return write([to], 'storage_import_file', { from: absolutePath, to });
}

/** Text of the picked file `absolutePath` (desktop only). */
export function readFileText(absolutePath: string): Promise<string> {
  return invoke<string>('storage_read_file_text', { path: absolutePath });
}

/** Whether `absolutePath` is an existing file (desktop only). */
export function isFile(absolutePath: string): Promise<boolean> {
  return invoke<boolean>('storage_is_file', { path: absolutePath });
}

/** Bytes of the picked file `absolutePath` (desktop only). */
export async function readFileBytes(absolutePath: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await invoke<ArrayBuffer>('storage_read_file_bytes', { path: absolutePath }));
}

/**
 * Writes `bytes` to `absolutePath`, a file the user picked in a save dialog (desktop only). Refused
 * inside the data and content roots and system folders and for other types than .glb, .dd2vtt,
 * .png and .zip.
 */
export function writeFileBytes(absolutePath: string, bytes: Uint8Array): Promise<void> {
  return invoke<void>('storage_write_file_bytes', bytes, {
    headers: { [PATH_HEADER]: encodeURIComponent(absolutePath) },
  });
}

/** Every version kept in the data root's history (desktop only). */
export function listHistory(): Promise<HistoryListing> {
  return invoke<HistoryListing>('history_list');
}

/** Drops history folders older than 30 days, then the oldest beyond 2 GiB (desktop only). */
export function pruneHistory(): Promise<void> {
  return invoke<void>('history_prune');
}

/** Drops the versions kept more than `olderThanDays` days ago (desktop only). */
export function cleanHistory(olderThanDays: number): Promise<void> {
  return invoke<void>('history_clean', { olderThanDays });
}

/** Writes kept versions back; what they replace stays in the history (desktop only). */
export function restoreHistory(files: RestoreFile[]): Promise<void> {
  return write(
    files.map((file) => file.path),
    'history_restore',
    { files },
  );
}

/** Shows the history folder in the OS file manager (desktop only). */
export function openHistoryFolder(): Promise<void> {
  return invoke<void>('history_open_folder');
}
