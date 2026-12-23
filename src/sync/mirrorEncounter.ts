import { applyPatches, type Draft, type Patch } from 'immer';
import type { BattleMap, Encounter } from '@/core/model';
import { countOf } from '@/core/plural';
import { isTrackedPatch, useEncounterStore, type EncounterChange, type EncounterRemote } from '@/state/encounterStore';
import type { MirrorCommand, MirrorFrame, UndoState } from './mirrorProtocol';

type Snapshot = Extract<MirrorFrame, { type: 'snapshot' }>;

/**
 * Applies a remote DM's patches inside a desktop `update`. A log or chat line the remote DM appended goes to the
 * end: the desktop's list may have grown meanwhile, and the remote DM's index would put it between older lines.
 */
function applyRemotePatches(draft: Draft<Encounter>, patches: readonly Patch[]): void {
  for (const patch of patches) {
    const [field, index] = patch.path;
    const list: unknown = draft[field as keyof Encounter];
    const appended = patch.op === 'add' && patch.path.length === 2 && typeof index === 'number';
    if (appended && !isTrackedPatch(patch) && Array.isArray(list)) {
      list.push(patch.value);
    } else {
      applyPatches(draft, [patch]);
    }
  }
}

export interface DesktopEncounter {
  /** The encounter, and its map unless the remote DM holds it (`mapKey`) or asks for it by itself (undefined). */
  sendAll(mapKey?: string | null): void;
  /** Tells the remote DMs about a change of the desktop's store, whoever made it. */
  changed(change: EncounterChange): void;
  /** Applies a remote DM's update, or answers it with a snapshot. */
  update(command: Extract<MirrorCommand, { type: 'update' }>): void;
  /** Runs a remote DM's undo or redo unless it was meant for a change that was refused. */
  step(command: Extract<MirrorCommand, { type: 'undo' | 'redo' }>): void;
}

/** The desktop's half of the mirrored encounter: snapshots, patches and the check of remote updates. */
export function createDesktopEncounter(send: (frame: MirrorFrame) => void): DesktopEncounter {
  const mapSession = Math.random().toString(36).slice(2);
  let mapSerial = 0;
  let mapOf: BattleMap | null | undefined;
  let base = 0;
  // From the clock: never an epoch from before a restart of the desktop.
  let epoch = Date.now();
  let origin: string | null = null;

  const undoState = (): UndoState => {
    const { canUndo, canRedo } = useEncounterStore.getState();
    return { base, epoch, canUndo, canRedo };
  };
  // A new key for every map object the store holds, so a reloaded or
  // changed map is sent again.
  const currentMapKey = () => {
    const { map } = useEncounterStore.getState();
    if (map !== mapOf) {
      mapOf = map;
      mapSerial += 1;
    }
    return `${mapSession}:${mapSerial}`;
  };
  const sendMap = () => send({ type: 'map', mapKey: currentMapKey(), map: useEncounterStore.getState().map });
  const sendSnapshot = (rejected: string | null) => {
    const { encounter, revision } = useEncounterStore.getState();
    send({ type: 'snapshot', encounter, revision, mapKey: currentMapKey(), rejected, ...undoState() });
  };

  return {
    sendAll: (mapKey) => {
      if (mapKey !== undefined && mapKey !== currentMapKey()) sendMap();
      sendSnapshot(null);
    },
    changed: ({ patches, from, to }) => {
      if (patches === null) {
        base += 1;
        epoch += 1;
        const known = mapOf;
        currentMapKey();
        if (mapOf !== known) sendMap();
        sendSnapshot(null);
      } else {
        base += patches.some(isTrackedPatch) ? 1 : 0;
        send({ type: 'patches', patches, from, to, origin, ...undoState() });
      }
    },
    update: (command) => {
      const { encounter, revision, update } = useEncounterStore.getState();
      const tracked = command.patches.some(isTrackedPatch);
      // The snapshot that began this epoch told its sender already.
      const isVoid = tracked && command.epoch !== epoch;
      let applied = !isVoid && encounter?.id === command.encounterId && (!tracked || command.base === base);
      if (applied) {
        origin = command.id;
        try {
          update((draft) => applyRemotePatches(draft, command.patches), command.label);
        } catch {
          // Patches that no longer fit the encounter are a conflict like a
          // moved base: the snapshot shows the remote DM what holds now.
          applied = false;
        } finally {
          origin = null;
        }
      }
      if (!applied && !isVoid) {
        epoch += 1;
        sendSnapshot(command.id);
      } else if (applied && useEncounterStore.getState().revision === revision) {
        // An update that changed nothing still answers its pending change.
        send({ type: 'patches', patches: [], from: revision, to: revision, origin: command.id, ...undoState() });
      }
    },
    step: ({ type, epoch: madeIn }) => {
      if (madeIn === epoch) useEncounterStore.getState()[type]();
    },
  };
}

interface PendingUpdate {
  id: string;
  encounterId: string;
  patches: Patch[];
  tracked: boolean;
}

export interface RemoteEncounterOptions {
  /** Prefix of this window's update ids. */
  clientId: string;
  send(command: MirrorCommand): void;
  /** Called with whether the encounter shown is the desktop's, received since the last connect. */
  onSynced(synced: boolean): void;
  /** Tells the DM that a change made now cannot reach the desktop. */
  onRefused(): void;
  /** Tells the DM what happened to changes already shown. */
  notify(text: string): void;
}

export interface RemoteEncounter {
  /** What the encounter store hands its changes to. */
  remote: EncounterRemote;
  /** Asks the desktop for everything, on every connect. */
  hello(): void;
  /** The connection is gone: changes are refused until the desktop's encounter arrives again. */
  disconnect(): void;
  receive(frame: Extract<MirrorFrame, { type: 'map' | 'snapshot' | 'patches' }>): void;
}

/**
 * The remote DM's half of the mirrored encounter: local changes show at once on top of the last confirmed state
 * until the desktop applies or refuses them.
 */
export function createRemoteEncounter(options: RemoteEncounterOptions): RemoteEncounter {
  const { clientId, send, onSynced, onRefused, notify } = options;
  let nextId = 1;
  let confirmed: Encounter | null = null;
  let confirmedRevision = 0;
  let undo: UndoState = { base: 0, epoch: 0, canUndo: false, canRedo: false };
  let pending: PendingUpdate[] = [];
  let synced = false;
  let map: { key: string; map: BattleMap | null } | null = null;
  // Encounter and map the store has open; another one needs `open`.
  let shown: { encounterId: string; mapKey: string } | null = null;
  let waiting: Snapshot | null = null;

  const setSynced = (value: boolean) => {
    synced = value;
    onSynced(value);
  };
  const hello = () => {
    setSynced(false);
    send({ type: 'hello', mapKey: map?.key ?? null });
  };

  const show = () => {
    let display = confirmed;
    for (const { patches } of pending) {
      try {
        display = display && applyPatches(display, patches);
      } catch {
        // It no longer fits the confirmed state; it stays pending until the
        // desktop refuses or applies it, and says so.
      }
    }
    const store = useEncounterStore.getState();
    const { canUndo, canRedo } = undo;
    if (display && confirmed && map && (shown?.encounterId !== confirmed.id || shown.mapKey !== map.key)) {
      shown = { encounterId: confirmed.id, mapKey: map.key };
      store.open(display, map.map);
    } else if (!display && shown) {
      shown = null;
      store.close();
    }
    const revision = useEncounterStore.getState().revision + 1;
    useEncounterStore.setState({ encounter: display, revision, savedRevision: revision, canUndo, canRedo });
  };

  // After a gap nobody can tell which changes arrived. Otherwise the desktop
  // still decides the ones this snapshot does not void.
  const dropLost = (frame: Snapshot) => {
    const lost = pending.filter(
      (update) =>
        !synced ||
        update.id === frame.rejected ||
        update.encounterId !== frame.encounter?.id ||
        (update.tracked && frame.epoch !== undo.epoch),
    );
    pending = pending.filter((update) => !lost.includes(update));
    const changes = lost.length === 1 ? 'change' : countOf(lost.length, 'change');
    if (lost.length > 0 && synced) {
      const were = lost.length === 1 ? 'was' : 'were';
      notify(`The encounter changed on the desktop first; your last ${changes} ${were} undone`);
    } else if (lost.length > 0) {
      notify(`The connection broke before the desktop confirmed your last ${changes}; check the encounter`);
    }
  };

  const applySnapshot = (frame: Snapshot) => {
    if (frame.encounter && frame.mapKey !== map?.key) {
      // The map comes first; a missed one is asked for once.
      if (waiting?.mapKey !== frame.mapKey) hello();
      waiting = frame;
    } else {
      waiting = null;
      dropLost(frame);
      confirmed = frame.encounter;
      confirmedRevision = frame.revision;
      undo = { base: frame.base, epoch: frame.epoch, canUndo: frame.canUndo, canRedo: frame.canRedo };
      setSynced(true);
      show();
    }
  };

  const applyChange = (frame: Extract<MirrorFrame, { type: 'patches' }>) => {
    if (synced && confirmed && frame.from === confirmedRevision) {
      confirmed = applyPatches(confirmed, frame.patches);
      confirmedRevision = frame.to;
      undo = { base: frame.base, epoch: frame.epoch, canUndo: frame.canUndo, canRedo: frame.canRedo };
      pending = pending.filter((update) => update.id !== frame.origin);
      show();
    } else if (synced) {
      // A frame went missing (the socket fell behind): start over.
      hello();
    }
  };

  const accepts = () => {
    if (!synced) onRefused();
    return synced;
  };

  return {
    remote: {
      accepts,
      update: (patches, label) => {
        const id = `${clientId}:${nextId++}`;
        const encounterId = confirmed?.id ?? '';
        // The desktop's base moves with every tracked change still on its way.
        const base = undo.base + pending.filter((update) => update.tracked).length;
        pending.push({ id, encounterId, patches, tracked: patches.some(isTrackedPatch) });
        send({ type: 'update', id, encounterId, base, epoch: undo.epoch, label, patches });
      },
      undo: () => {
        if (accepts()) send({ type: 'undo', epoch: undo.epoch });
      },
      redo: () => {
        if (accepts()) send({ type: 'redo', epoch: undo.epoch });
      },
    },
    hello,
    disconnect: () => setSynced(false),
    receive: (frame) => {
      switch (frame.type) {
        case 'map':
          map = { key: frame.mapKey, map: frame.map };
          if (waiting?.mapKey === frame.mapKey) applySnapshot(waiting);
          break;
        case 'snapshot':
          applySnapshot(frame);
          break;
        case 'patches':
          applyChange(frame);
          break;
      }
    },
  };
}
