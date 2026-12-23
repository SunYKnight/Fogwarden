import { z } from 'zod';
import type { MusicState } from '@/core/atmosphere/playlist';
import { calendarSchema } from '@/core/campaign/calendar';
import { assetRefSchema, encounterLocatorSchema } from '@/core/model';
import type { CameraState } from '@/render/CameraRig';
import { useInterludeStore } from '@/sound/interlude';
import { useSoundStore } from '@/sound/soundStore';
import { useAppStore } from '@/state/appStore';
import { useCalendarStore } from '@/state/calendarStore';
import { useDmCameraStore } from './cameraStore';
import { useHandoutStore, type ShownHandout } from './handoutStore';
import { usePlayerViewStore } from './playerViewStore';

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * What both DMs control besides the encounter; each field is mirrored on its own. Handouts, cameras and music
 * are the DM's own, so only their shape is checked.
 */
const sessionSchema = z.object({
  handout: z.custom<ShownHandout>(isObject).nullable(),
  showTurnOrder: z.boolean(),
  /** `camera`: the one the players follow; null while not pushing. */
  camera: z.object({ push: z.boolean(), camera: z.custom<CameraState>(isObject).nullable() }),
  music: z.custom<MusicState>(isObject),
  interlude: z.object({ asset: assetRefSchema, startedAtMs: z.number() }).nullable(),
  /** Calendar of the running encounter's campaign; null without an encounter. */
  calendar: z.object({ campaignId: z.string(), calendar: calendarSchema.nullable() }).nullable(),
  lastEncounter: encounterLocatorSchema.nullable(),
});
export type MirrorSession = z.infer<typeof sessionSchema>;
export type SessionField = keyof MirrorSession;
const SESSION_FIELDS = Object.keys(sessionSchema.shape) as SessionField[];

/**
 * Session fields with the revision of each. The desktop counts a field up with every change and names the new
 * revision; a remote DM names the one its change was made on.
 */
export const sessionChangeSchema = z.object({
  values: sessionSchema.partial(),
  revisions: z.partialRecord(sessionSchema.keyof(), z.number()),
});
export type SessionChange = z.infer<typeof sessionChangeSchema>;

/** Where a side keeps a field; `read` is undefined while the side cannot tell. */
type SessionAccess = {
  [K in SessionField]: { read(): MirrorSession[K] | undefined; write(value: MirrorSession[K]): void };
};

/** The two fields each side takes over differently, for `sessionAccess`. */
export interface SessionWriters {
  calendar(value: MirrorSession['calendar']): void;
  lastEncounter(value: MirrorSession['lastEncounter']): void;
}

function sessionAccess(writers: SessionWriters): SessionAccess {
  return {
    handout: {
      read: () => useHandoutStore.getState().shown,
      write: (shown) => useHandoutStore.setState({ shown }),
    },
    showTurnOrder: {
      read: () => usePlayerViewStore.getState().showTurnOrder,
      write: (showTurnOrder) => usePlayerViewStore.setState({ showTurnOrder }),
    },
    camera: {
      read: () => {
        const { push, camera } = useDmCameraStore.getState();
        return { push, camera: push ? camera : null };
      },
      // Without a push each DM keeps looking where it was.
      write: ({ push, camera }) => useDmCameraStore.setState(camera ? { push, camera } : { push }),
    },
    music: {
      read: () => useSoundStore.getState().music,
      write: (music) => useSoundStore.setState({ music }),
    },
    interlude: {
      read: () => useInterludeStore.getState().interlude,
      write: (interlude) => useInterludeStore.setState({ interlude }),
    },
    calendar: {
      read: () => {
        const { campaignId, calendar } = useCalendarStore.getState();
        return campaignId === null ? null : { campaignId, calendar };
      },
      write: writers.calendar,
    },
    lastEncounter: {
      // Settings load after the start and again with another data folder.
      read: () => {
        const { settings } = useAppStore.getState();
        return settings ? settings.lastEncounter : undefined;
      },
      write: writers.lastEncounter,
    },
  };
}

/** Sets `field` unless it holds `value` already, so stores and their subscribers see no change without one. */
function writeField<K extends SessionField>(access: SessionAccess, field: K, value: MirrorSession[K]): void {
  if (JSON.stringify(access[field].read()) !== JSON.stringify(value)) {
    access[field].write(value);
  }
}

/** Fields whose value is not the one `keys` (JSON by field) names. */
function changedFields(access: SessionAccess, keys: ReadonlyMap<SessionField, string>): SessionField[] {
  return SESSION_FIELDS.filter((field) => {
    const value = access[field].read();
    return value !== undefined && JSON.stringify(value) !== keys.get(field);
  });
}

/** Calls `publish` whenever this side's session may have changed. */
function watchSession(publish: () => void): () => void {
  const unsubscribers = [
    useHandoutStore.subscribe(publish),
    usePlayerViewStore.subscribe(publish),
    useDmCameraStore.subscribe(publish),
    useSoundStore.subscribe((state, previous) => state.music !== previous.music && publish()),
    useInterludeStore.subscribe(publish),
    useCalendarStore.subscribe(publish),
    useAppStore.subscribe((state, previous) => state.settings !== previous.settings && publish()),
  ];
  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}

export interface DesktopSession {
  /** Every field with its revision, for a remote DM that just connected. */
  all(): SessionChange;
  /** Takes over a remote DM's change unless the field changed meanwhile; all remote DMs then get the result. */
  receive(change: SessionChange): void;
  stop(): void;
}

/** The desktop's session: `publish` gets every changed field, whoever changed it, for all remote DMs. */
export function startDesktopSession(writers: SessionWriters, publish: (change: SessionChange) => void): DesktopSession {
  const access = sessionAccess(writers);
  const keys = new Map(SESSION_FIELDS.map((field) => [field, JSON.stringify(access[field].read())]));
  // From the clock, so a remote DM that outlived a restart of the desktop
  // never holds a newer revision.
  const start = Date.now();
  const revisions = new Map(SESSION_FIELDS.map((field) => [field, start]));
  let applying = false;

  const entry = (fields: SessionField[]): SessionChange => ({
    values: Object.fromEntries(fields.map((field) => [field, access[field].read()])),
    revisions: Object.fromEntries(fields.map((field) => [field, revisions.get(field)!])),
  });
  const publishField = (field: SessionField) => {
    keys.set(field, JSON.stringify(access[field].read()));
    revisions.set(field, revisions.get(field)! + 1);
    publish(entry([field]));
  };
  const publishChanges = () => {
    for (const field of applying ? [] : changedFields(access, keys)) {
      publishField(field);
    }
  };
  const stop = watchSession(publishChanges);

  return {
    all: () => entry(SESSION_FIELDS),
    receive: (change) => {
      const taken = SESSION_FIELDS.filter(
        (field) => change.values[field] !== undefined && change.revisions[field] === revisions.get(field),
      );
      applying = true;
      try {
        for (const field of taken) {
          writeField(access, field, change.values[field]!);
        }
      } finally {
        applying = false;
      }
      // Also without a visible change: the sender counts its revision up.
      for (const field of taken) {
        publishField(field);
      }
      publishChanges();
    },
    stop,
  };
}

export interface RemoteSession {
  receive(change: SessionChange): void;
  /** The connection is gone: until the desktop sends the session again, local changes are taken back. */
  disconnect(): void;
  stop(): void;
}

/**
 * The remote DM's session: shows the desktop's fields and sends every local change with `send`. While the
 * desktop cannot take one, the field goes back to what it was and `refused` tells the DM.
 */
export function startRemoteSession(
  writers: SessionWriters,
  send: (change: SessionChange) => void,
  refused: () => void,
): RemoteSession {
  const access = sessionAccess(writers);
  const keys = new Map<SessionField, string>();
  // Revision each field will have once the changes on their way arrived.
  const revisions = new Map<SessionField, number>();
  let applying = false;

  const apply = (values: SessionChange['values']) => {
    applying = true;
    try {
      for (const field of SESSION_FIELDS) {
        const value = values[field];
        if (value !== undefined) writeField(access, field, value);
      }
    } finally {
      applying = false;
    }
  };
  const publishChanges = () => {
    const changed = applying ? [] : changedFields(access, keys).filter((field) => keys.has(field));
    const lost = changed.filter((field) => !revisions.has(field));
    for (const field of changed.filter((each) => revisions.has(each))) {
      const value = access[field].read();
      const revision = revisions.get(field)!;
      keys.set(field, JSON.stringify(value));
      revisions.set(field, revision + 1);
      send({ values: { [field]: value }, revisions: { [field]: revision } });
    }
    if (lost.length > 0) {
      apply(Object.fromEntries(lost.map((field) => [field, JSON.parse(keys.get(field)!) as unknown])));
      refused();
    }
  };
  const stop = watchSession(publishChanges);

  return {
    receive: ({ values, revisions: received }) => {
      // An older one was overtaken by a change made here meanwhile, which
      // the desktop has yet to answer.
      const current = SESSION_FIELDS.filter((field) => {
        const revision = received[field];
        return values[field] !== undefined && revision !== undefined && revision >= (revisions.get(field) ?? 0);
      });
      apply(Object.fromEntries(current.map((field) => [field, values[field]])));
      for (const field of current) {
        keys.set(field, JSON.stringify(values[field]));
        revisions.set(field, received[field]!);
      }
    },
    disconnect: () => revisions.clear(),
    stop,
  };
}
