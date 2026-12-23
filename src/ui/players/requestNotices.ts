import { useAppStore } from '@/state/appStore';
import { usePlayerUploadStore, viewName } from '@/state/playerUploadStore';
import { usePlayerDataStore } from '@/sync/playerData';
import { requestNotice } from './requests';

/**
 * Tells the DM once about each player request that arrives (a sheet edit waiting for approval, a picture), on the
 * desktop and on a remote DM alike; edits waiting since the last run count as arriving when they are read.
 */
export function startRequestNotices(): () => void {
  const told = new Set<string>();
  let checking = false;
  let stopped = false;
  const check = () => {
    checking = false;
    const edits = usePlayerDataStore.getState().pending.filter((e) => !told.has(e.id));
    const uploads = usePlayerUploadStore.getState().pending.filter((u) => !told.has(u.id));
    for (const { id } of [...edits, ...uploads]) {
      told.add(id);
    }
    const text = stopped ? null : requestNotice(edits, uploads, viewName);
    if (text !== null) useAppStore.getState().notify(text, 'info');
  };
  // A remote DM's inbox frame sets both stores at once: one notice for both.
  const schedule = () => {
    if (!checking) queueMicrotask(check);
    checking = true;
  };
  const unsubscribers = [usePlayerDataStore.subscribe(schedule), usePlayerUploadStore.subscribe(schedule)];
  check();
  return () => {
    stopped = true;
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}
