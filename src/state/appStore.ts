import { isTauri } from '@tauri-apps/api/core';
import { create } from 'zustand';
import { errorMessage } from '@/core/errors';
import { defaultSettings, type CreatureKind, type DocRef, type EncounterLocator, type Settings } from '@/core/model';
import { BrowserStorage } from '@/data/browserStorage';
import { migrateDataRoot } from '@/data/layoutMigration';
import { migrateToPacks } from '@/data/packMigration';
import { Repository } from '@/data/repository';
import type { StorageRoots } from '@/data/storage';
import { pruneHistory, TauriStorage } from '@/data/tauriStorage';
import { useEncounterStore } from './encounterStore';
import { flushPendingWrites, trackWrites } from './pendingWrites';

export type CompendiumTab = 'creatures' | 'players' | 'items' | 'spells' | 'markers' | 'tables';

export type SettingsSection = 'data' | 'players' | 'graphics' | 'audio' | 'rules' | 'content' | 'about';

export type CampaignTab = 'encounters' | 'party' | 'journal' | 'cast' | 'quests' | 'calendar';

export type Route =
  | { page: 'home' }
  | { page: 'maps' }
  | { page: 'map-editor'; map: DocRef }
  | { page: 'compendium'; tab: CompendiumTab; /** Entry shown selected, e.g. picked in Ctrl+K. */ entryId?: string }
  | {
      page: 'campaigns';
      campaignId: string | null;
      /** Tab shown first; else the campaign page picks. */ tab?: CampaignTab;
    }
  | { page: 'play' }
  | { page: 'settings'; section?: SettingsSection }
  /** `ref` null starts a new creature of `kind` (default monster). */
  | { page: 'creature-editor'; ref: DocRef | null; kind?: CreatureKind };

export type NoticeKind = 'error' | 'success' | 'info';

export interface Notice {
  id: number;
  kind: NoticeKind;
  message: string;
}

interface AppState {
  repository: Repository;
  roots: StorageRoots | null;
  /** Null while a data folder loads: at the start and during a switch to another one. No page shows then. */
  settings: Settings | null;
  /** What the app waits for while `settings` is null. */
  loading: string;
  route: Route;
  notices: Notice[];
  /** Asked before leaving the page, e.g. to keep unsaved edits; resolves true to leave. */
  leaveGuard: (() => Promise<boolean>) | null;
  navigate(route: Route): void;
  setLeaveGuard(guard: (() => Promise<boolean>) | null): void;
  /** Makes the encounter the one on the Play screen and shows it. */
  openEncounter(locator: EncounterLocator): Promise<void>;
  /**
   * Takes the encounter (or any of the campaign) off the Play screen before its files are removed or replaced;
   * resolves once every pending change is written, so nothing lands in the folder afterwards.
   */
  forgetEncounter(match: { campaignId: string; encounterId?: string }): Promise<void>;
  reportError(error: unknown): void;
  notify(message: string, kind?: NoticeKind): void;
  dismissNotice(id: number): void;
  setSettings(settings: Settings): Promise<void>;
  init(): Promise<void>;
}

let nextNoticeId = 1;
// Errors stay until dismissed; confirmations fade on their own.
const NOTICE_MS = 4000;
// Settings writes run one after another so the file ends with the last edit.
let settingsWrites: Promise<unknown> = Promise.resolve();
const trackSettings = trackWrites();

const CLOSE_TIMEOUT_MS = 10_000;

/** Resolves once the store holds no encounter matching `matches`; who loads encounters closes it. */
async function encounterClosed(matches: (locator: EncounterLocator) => boolean): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const check = () => {
    const { encounter } = useEncounterStore.getState();
    if (!encounter || !matches({ campaignId: encounter.campaignId, encounterId: encounter.id })) resolve();
  };
  const stop = useEncounterStore.subscribe(check);
  // On a remote DM the desktop closes it, which a lost connection prevents.
  const timer = setTimeout(
    () => reject(new Error('The encounter is still open on the Play screen; its files were left as they are')),
    CLOSE_TIMEOUT_MS,
  );
  check();
  try {
    await promise;
  } finally {
    clearTimeout(timer);
    stop();
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  repository: new Repository(isTauri() ? new TauriStorage() : new BrowserStorage()),
  roots: null,
  settings: null,
  loading: 'Loading…',
  route: { page: 'home' },
  notices: [],
  leaveGuard: null,
  navigate: (route) => {
    const guard = get().leaveGuard;
    if (guard) {
      guard().then((ok) => ok && set({ route, leaveGuard: null }), get().reportError);
    } else {
      set({ route });
    }
  },
  setLeaveGuard: (leaveGuard) => set({ leaveGuard }),
  openEncounter: async (locator) => {
    const guard = get().leaveGuard;
    const leave = guard ? await guard() : true;
    const settings = get().settings;
    if (!settings) {
      throw new Error('Settings are not loaded yet');
    }
    if (leave) {
      await get().setSettings({ ...settings, lastEncounter: locator });
      set({ route: { page: 'play' }, leaveGuard: null });
    }
  },
  forgetEncounter: async (match) => {
    const settings = get().settings;
    const active = settings?.lastEncounter;
    const matches = (locator: EncounterLocator) =>
      locator.campaignId === match.campaignId && (!match.encounterId || locator.encounterId === match.encounterId);
    if (settings && active && matches(active)) {
      await get().setSettings({ ...settings, lastEncounter: null });
    }
    await encounterClosed(matches);
    await flushPendingWrites();
  },
  reportError: (error) => {
    console.error(error);
    const message = errorMessage(error);
    set((s) => ({ notices: [...s.notices, { id: nextNoticeId++, kind: 'error', message }] }));
  },
  notify: (message, kind = 'success') => {
    const id = nextNoticeId++;
    set((s) => ({ notices: [...s.notices, { id, kind, message }] }));
    setTimeout(() => get().dismissNotice(id), NOTICE_MS);
  },
  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  // The store changes before the async save: edits made while a save is
  // pending build on this value instead of the stale one and keep both.
  setSettings: async (settings) => {
    set({ settings });
    // A remote DM's settings are the desktop's: the desktop saves them, and
    // the encounter switch reaches it through the mirror.
    if (get().repository.storage.kind !== 'remote-dm') {
      const write = trackSettings(settingsWrites.then(() => get().repository.saveSettings(settings)));
      // The queue only orders writes; the caller still gets this write's error.
      settingsWrites = write.catch(() => undefined);
      const saved = await write;
      if (get().settings === settings) {
        set({ settings: saved });
      }
    }
  },
  init: async () => {
    const { repository, reportError } = get();
    // A history that cannot be pruned (a file open elsewhere) must not keep
    // the app from starting; the next start tries again.
    if (repository.storage.kind === 'tauri') {
      await pruneHistory().catch(reportError);
    }
    // A broken file must not keep the app from starting either: Settings >
    // Data > Version history, which can restore it, has to stay reachable.
    // A remote DM leaves conversions to the desktop app, which ran them.
    try {
      // Packs move after the layout conversion, which works in the old places.
      if (repository.storage.kind !== 'remote-dm') {
        const layoutProblems = await migrateDataRoot(repository);
        repository.layoutProblems = [...layoutProblems, ...(await migrateToPacks(repository))];
      }
    } catch (error) {
      reportError(error);
    }
    const [roots, settings] = await Promise.all([
      repository.storage.roots(),
      repository.loadSettings().catch((error: unknown) => {
        reportError(new Error(`Default settings are used until settings.json is fixed: ${errorMessage(error)}`));
        return defaultSettings();
      }),
    ]);
    set({ roots, settings });
    const { secretsNotice } = repository;
    repository.secretsNotice = null;
    // Stays until dismissed, unlike `notify`: the DM has to act on it.
    if (secretsNotice !== null) {
      set((s) => ({ notices: [...s.notices, { id: nextNoticeId++, kind: 'info', message: secretsNotice }] }));
    }
  },
}));
