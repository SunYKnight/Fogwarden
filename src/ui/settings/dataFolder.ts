import { Repository } from '@/data/repository';
import type { StorageRoots } from '@/data/storage';
import { holdDataWrites, pauseRemoteFiles } from '@/data/tauriStorage';
import { useInterludeStore } from '@/sound/interlude';
import { reloadSounds } from '@/sound/soundStore';
import { useAppStore } from '@/state/appStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { flushPendingWrites, resetPendingWrites } from '@/state/pendingWrites';
import { usePlayerUploadStore } from '@/state/playerUploadStore';
import { useHandoutStore } from '@/sync/handoutStore';
import { suspendActiveEncounter } from '../encounter/useActiveEncounter';

/**
 * Runs `change`, which makes another folder the data folder, between saving everything into the old folder and
 * loading everything from the new one. Meanwhile no document is open, no page shows (`loading` stands in) and
 * writes, and any file access of a remote DM, are refused. When it fails, the app works on in the old folder as before.
 */
export async function switchDataFolder(loading: string, change: () => Promise<StorageRoots>): Promise<void> {
  await flushPendingWrites();
  // Nothing is awaited from here until writes are held: no edit slips in.
  const { repository, roots, settings } = useAppStore.getState();
  const resumeEncounter = suspendActiveEncounter();
  useEditorStore.getState().close();
  useAppStore.setState({ settings: null, loading });
  let moved = false;
  try {
    // Resolves once a remote DM's running writes landed, so a copy has them.
    await pauseRemoteFiles(true);
    const release = await holdDataWrites();
    try {
      const next = await change();
      moved = true;
      // Before writes run again: ids of the old folder may exist in the new
      // one, so nothing read there may be written here.
      resetPendingWrites();
      useAppStore.setState({ repository: new Repository(repository.storage), roots: next });
    } finally {
      release();
    }
    await useAppStore.getState().init();
    await Promise.all([useLibraryStore.getState().refreshAll(), reloadSounds()]);
    // They show files of the old folder.
    useHandoutStore.setState({ shown: null });
    useInterludeStore.setState({ interlude: null });
    usePlayerUploadStore.setState({ accepted: [] });
  } catch (error) {
    if (moved && roots) {
      await repository.storage.setDataRoot(roots.dataRoot);
      resetPendingWrites();
    }
    useAppStore.setState({ repository, roots, settings });
    resumeEncounter();
    if (moved) {
      await Promise.all([useLibraryStore.getState().refreshAll(), reloadSounds()]);
    }
    throw error;
  } finally {
    await pauseRemoteFiles(false);
  }
}
