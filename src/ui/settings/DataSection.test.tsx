// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCampaign, createEncounter, defaultSettings, emptyPlayerSheet, type Settings } from '@/core/model';
import type { StorageArea } from '@/core/model';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { TauriStorage } from '@/data/tauriStorage';
import { useAppStore } from '@/state/appStore';
import { startAutosave } from '@/state/autosave';
import { useEncounterStore } from '@/state/encounterStore';
import { resetPendingWrites } from '@/state/pendingWrites';
import { ensurePlayerData, usePlayerDataStore } from '@/sync/playerData';
import { useActiveEncounter } from '../encounter/useActiveEncounter';
import { ConfirmHost } from '../kit';
import { DataSection } from './DataSection';

/** The desktop side: a storage per folder, commands work on the current one. */
const disk = vi.hoisted(() => ({
  folders: new Map<string, unknown>(),
  current: '/old',
  picked: null as string | null,
  /** Runs inside the copy, after the files were copied. */
  duringCopy: async (): Promise<void> => undefined,
  brokenFolder: null as string | null,
  /** Whether remote DMs are kept off the data folder. */
  remotePaused: false,
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: () => Promise.resolve(disk.picked) }));
vi.mock('@tauri-apps/api/core', () => {
  const at = (path: string) => disk.folders.get(path) as MemoryStorage;
  const roots = () => ({ dataRoot: disk.current, contentRoot: '/content' });
  type Args = { area: StorageArea; path: string; text: string; from: string; to: string; paused: boolean };
  const commands: Record<string, (args: Args, options?: { headers: Record<string, string> }) => unknown> = {
    storage_roots: roots,
    storage_set_data_root: ({ path }) => {
      disk.current = path;
      return roots();
    },
    storage_copy_data_root: async ({ path }) => {
      if (path === disk.brokenFolder) throw new Error('the new folder is not empty');
      const copy = new MemoryStorage();
      at(disk.current).files.data.forEach((value, key) => copy.files.data.set(key, value));
      disk.folders.set(path, copy);
      await disk.duringCopy();
      disk.current = path;
      return roots();
    },
    storage_read_text: ({ area, path }) => at(disk.current).readText(area, path),
    storage_read_bytes: async ({ area, path }) => (await at(disk.current).readBytes(area, path)).slice().buffer,
    storage_write_text: ({ path, text }) => at(disk.current).writeText(path, text),
    storage_write_bytes: (bytes, options) =>
      at(disk.current).writeBytes(
        decodeURIComponent(options!.headers['x-storage-path']!),
        bytes as unknown as Uint8Array,
      ),
    storage_list: ({ area, path }) => {
      if (disk.current === disk.brokenFolder) throw new Error('the folder cannot be read');
      return at(disk.current).list(area, path);
    },
    storage_exists: ({ area, path }) => at(disk.current).exists(area, path),
    storage_remove: ({ path }) => at(disk.current).remove(path),
    storage_copy: ({ area, from, to }) => at(disk.current).copy(area, from, to),
    history_prune: () => undefined,
    storage_pause_remote: ({ paused }) => void (disk.remotePaused = paused),
    secrets_read: () => ({ place: 'secrets.json', text: null }),
    secrets_write: () => undefined,
  };
  return {
    isTauri: () => true,
    convertFileSrc: (path: string) => path,
    invoke: async (command: string, args: Args, options?: { headers: Record<string, string> }) =>
      commands[command]!(args, options),
  };
});

// jsdom has no layout; every rendered control counts as visible.
Element.prototype.checkVisibility ??= () => true;

const locator = { campaignId: 'saga', encounterId: 'ambush' };

/** A data folder with one campaign; both folders of a test use the same ids. */
async function dataFolder(path: string, encounterName: string, notes: string, settings: Partial<Settings> = {}) {
  const storage = new MemoryStorage();
  const repository = new Repository(storage);
  await repository.saveSettings({ ...defaultSettings(), lastEncounter: locator, ...settings });
  await repository.storeCampaign({ ...createCampaign('Saga'), id: locator.campaignId });
  await repository.storeEncounter({
    ...createEncounter(encounterName, locator.campaignId, null),
    id: locator.encounterId,
  });
  await repository.storePlayerNotes(locator.campaignId, 'thorin', notes);
  await repository.storePlayerSheet(locator.campaignId, 'thorin', emptyPlayerSheet());
  disk.folders.set(path, storage);
  return repository;
}

function Host() {
  const loaded = useAppStore((s) => s.settings !== null);
  useActiveEncounter();
  return (
    <>
      {loaded && <DataSection />}
      <ConfirmHost />
    </>
  );
}

const openName = () => useEncounterStore.getState().encounter?.name;
const rename = (name: string) => useEncounterStore.getState().update((d) => void (d.name = name), 'Rename');
const nameIn = async (repository: Repository) =>
  (await repository.loadEncounter(locator.campaignId, locator.encounterId)).name;

async function press(button: string, confirm: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: button }));
  await user.click(await screen.findByRole('button', { name: confirm }));
}

describe('changing the data folder', () => {
  let old: Repository;
  let stop: () => Promise<void>;

  beforeEach(async () => {
    disk.current = '/old';
    disk.brokenFolder = null;
    disk.duringCopy = async () => undefined;
    old = await dataFolder('/old', 'Old ambush', 'old notes');
    useAppStore.setState({ repository: new Repository(new TauriStorage()), settings: null, notices: [] });
    await useAppStore.getState().init();
    stop = startAutosave();
    render(<Host />);
    await waitFor(() => expect(openName()).toBe('Old ambush'));
    await ensurePlayerData(locator.campaignId, 'thorin');
  });

  afterEach(async () => {
    await stop();
    cleanup();
    resetPendingWrites();
  });

  it('saves into the old folder, then works with the same ids of the new one', async () => {
    const other = await dataFolder('/new', 'New ambush', 'new notes');
    disk.picked = '/new';
    rename('Old ambush, round 2');
    await press('Choose folder…', 'Use folder');
    await waitFor(() => expect(openName()).toBe('New ambush'));
    await screen.findByText('/new');

    expect(await nameIn(old)).toBe('Old ambush, round 2');
    expect(await nameIn(other)).toBe('New ambush');
    expect(useEncounterStore.getState().canUndo).toBe(false);
    await ensurePlayerData(locator.campaignId, 'thorin');
    expect(usePlayerDataStore.getState().notes.thorin).toBe('new notes');

    rename('New ambush, round 1');
    await stop();
    expect(await nameIn(other)).toBe('New ambush, round 1');
    expect(await nameIn(old)).toBe('Old ambush, round 2');
  });

  it('copies the last changes and refuses writes while the copy runs', async () => {
    disk.picked = '/copy';
    rename('Old ambush, round 2');
    let refused: unknown = null;
    disk.duringCopy = async () => {
      expect(openName()).toBeUndefined();
      expect(screen.queryByRole('button', { name: 'Choose folder…' })).toBeNull();
      expect(disk.remotePaused).toBe(true);
      await new TauriStorage().writeText('late.txt', 'x').catch((error: unknown) => (refused = error));
    };
    await press('Copy my data to a new folder…', 'Copy and switch');
    await screen.findByText('/copy');
    await waitFor(() => expect(openName()).toBe('Old ambush, round 2'));
    expect(disk.remotePaused).toBe(false);
    expect(String(refused)).toContain('the data folder is being changed');
    expect((disk.folders.get('/copy') as MemoryStorage).files.data.has('late.txt')).toBe(false);
  });

  it('returns to the old folder with the encounter and its undo steps when the copy fails', async () => {
    disk.picked = disk.brokenFolder = '/full';
    rename('Old ambush, round 2');
    await press('Copy my data to a new folder…', 'Copy and switch');
    await waitFor(() => expect(useAppStore.getState().notices.at(-1)?.message).toContain('not empty'));
    await screen.findByText('/old');
    expect(disk.remotePaused).toBe(false);
    expect(openName()).toBe('Old ambush, round 2');
    expect(useEncounterStore.getState().undo()).toBe('Rename');
    await stop();
    expect(await nameIn(old)).toBe('Old ambush');
  });

  it('returns to the old folder when the new one cannot be read', async () => {
    await dataFolder('/new', 'New ambush', 'new notes');
    disk.picked = disk.brokenFolder = '/new';
    await press('Choose folder…', 'Use folder');
    await waitFor(() => expect(useAppStore.getState().notices.length).toBeGreaterThan(0));
    await screen.findByText('/old');
    expect(disk.current).toBe('/old');
    expect(openName()).toBe('Old ambush');
  });
});
