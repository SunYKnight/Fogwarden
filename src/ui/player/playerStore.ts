import { create } from 'zustand';
import { CHAT_MAX_LINES, type AssetRef, type BattleMap, type PlayerChange } from '@/core/model';
import { HeightField } from '@/core/terrain/heightfield';
import type { CameraState } from '@/render/CameraRig';
import { usePingStore } from '@/state/pingStore';
import type {
  CharacterDetails,
  PlayerAudio,
  PlayerChatLine,
  PlayerEncounter,
  PlayerFog,
  PlayerHandout,
  PlayerInterlude,
  PlayerMap,
  PlayerScene,
  PlayerSheet,
  SyncPayload,
} from '@/sync/protocol';
import type { PlayerSend } from './playerSend';
import { addSeenRoll, type SeenRoll } from './rollHistory';
import { addWaitingEdit, settleWaitingEdit, waitingEditsOf, type WaitingEdits } from './waitingEdits';

// Tells this view's roll answers apart; chat rolls carry the line's id.
let ownRolls = 0;

// Editors waiting for the DM to hold the newest note.
const noteWaiters: (() => void)[] = [];

function releaseNoteWaiters(): void {
  for (const release of noteWaiters.splice(0)) {
    release();
  }
}

/** A received message with the local clock time it arrived, so positions in it can advance. */
interface Received<T> {
  value: T;
  atMs: number;
}

/** Full sheet content of this view's character as of `revision`. */
export interface ReceivedDetails {
  id: string;
  revision: number;
  content: CharacterDetails;
}

/** New sheet content, else the kept one while the character and its revision stay the same. */
function receivedDetails(kept: ReceivedDetails | null, encounter: PlayerEncounter | null): ReceivedDetails | null {
  const sheet = encounter?.sheet;
  const details = sheet?.details;
  return sheet && details?.content
    ? { id: sheet.id, revision: details.revision, content: details.content }
    : kept && sheet && kept.id === sheet.id && kept.revision === details?.revision
      ? kept
      : null;
}

/** Content of `sheet`'s current revision; null while it has not arrived or belongs to another character. */
export function sheetDetails(received: ReceivedDetails | null, sheet: PlayerSheet): CharacterDetails | null {
  return sheet.details && received?.id === sheet.id && received.revision === sheet.details.revision
    ? received.content
    : null;
}

// What another character's player must not see after the view changes.
const NO_CHARACTER = {
  chat: [],
  chatUnread: 0,
  notes: null,
  ownNote: null,
  waitingEdits: {},
  rollHistory: [],
  rollShown: null,
  initiativeRolled: null,
} satisfies Partial<PlayerState>;

interface PlayerState {
  /** False while the page has no connection to the DM. */
  online: boolean;
  map: BattleMap | null;
  mapRevision: number;
  /** Heights of the maps received since, as sent; `terrain` is built from them. */
  heights: { revision: number; data: string } | null;
  terrain: HeightField | null;
  /** Revision of the heights in `terrain`: ground meshes are rebuilt only when it changes. */
  terrainRevision: number;
  encounter: PlayerEncounter | null;
  /** The character's full sheet, kept across encounter messages that carry only its revision. */
  details: ReceivedDetails | null;
  fog: PlayerFog | null;
  camera: CameraState | null;
  /** Whose eyes this screen sees through, e.g. "Party"; null until the DM says. */
  viewName: string | null;
  /** The viewing character's combatant id; null in the party view or until the DM says. */
  viewCombatantId: string | null;
  audio: Received<PlayerAudio> | null;
  scene: PlayerScene | null;
  interlude: Received<PlayerInterlude> | null;
  /** Last sound board effect; `seq` tells repeats of the same effect apart. */
  effect: { asset: AssetRef; volume: number; seq: number } | null;
  /** Rolls this view saw, newest first: the DM's answers to its own and the ones shared in the chat. */
  rollHistory: SeenRoll[];
  /** The newest roll that arrived live (not in a resend), shown big for a moment. */
  rollShown: SeenRoll | null;
  /** What the DM shows this view over the map. */
  handout: PlayerHandout | null;
  /** Chat lines this view may read, oldest first. */
  chat: PlayerChatLine[];
  /** Lines that arrived since the chat was last opened. */
  chatUnread: number;
  /** The character's notes as the DM stored them; null until the DM sends them. */
  notes: string | null;
  /** The newest notes written here until the DM confirms them; null once it holds them. */
  ownNote: string | null;
  /** Latest news from the DM app; `seq` tells repeats of the same text apart. */
  notice: { text: string; seq: number } | null;
  /** The character's sheet edits the DM has not answered for good ('approve' mode). */
  waitingEdits: WaitingEdits;
  /** The initiative roll was asked for and its answer has not arrived. */
  initiativeSent: boolean;
  /** The character's initiative total in the encounter it was rolled in, from the DM's answer. */
  initiativeRolled: { encounterId: string; total: number } | null;
  receive(payload: SyncPayload): void;
  markChatRead(): void;
  /** Notes `edit`, sent while the sheet showed `confirmed` (the same value as an edit), as waiting for the DM. */
  waitForEdit(edit: PlayerChange, confirmed: PlayerChange): void;
  /** Asks the DM to roll the character's initiative; the answer marked `initiative` is its result. */
  sendInitiative(send: PlayerSend, combatantId: string): void;
  /**
   * Keeps `text` as the character's notes and sends it; resolves once the DM holds it. A note that did not
   * arrive stays in `ownNote` for `resendNote`.
   */
  writeNote(send: PlayerSend, text: string): Promise<void>;
  /** Sends the notes the DM has not confirmed again; for after a resend, which follows every connect. */
  resendNote(send: PlayerSend): void;
}

/**
 * The received map with its heights. Its height field stays the same object while the heights do, so a region
 * or door change rebuilds no ground.
 */
function receivedMap(
  state: Pick<PlayerState, 'heights' | 'terrain' | 'terrainRevision'>,
  received: PlayerMap | null,
): Pick<PlayerState, 'map' | 'terrain' | 'terrainRevision'> {
  const { heights } = state;
  if (received && !heights) {
    throw new Error('The DM sent a map before its terrain');
  }
  const map = received && heights && { ...received, terrain: { ...received.terrain, heights: heights.data } };
  const same = state.terrain !== null && heights?.revision === state.terrainRevision;
  return {
    map,
    terrain: map && (same ? state.terrain : HeightField.fromMap(map)),
    terrainRevision: heights?.revision ?? 0,
  };
}

/** Everything the player view knows, built only from messages the DM sent. */
export const usePlayerStore = create<PlayerState>((set, get) => ({
  online: true,
  map: null,
  mapRevision: 0,
  heights: null,
  terrain: null,
  terrainRevision: 0,
  encounter: null,
  details: null,
  fog: null,
  camera: null,
  viewName: null,
  viewCombatantId: null,
  audio: null,
  scene: null,
  interlude: null,
  effect: null,
  rollHistory: [],
  rollShown: null,
  handout: null,
  chat: [],
  chatUnread: 0,
  notes: null,
  ownNote: null,
  notice: null,
  waitingEdits: {},
  initiativeSent: false,
  initiativeRolled: null,
  markChatRead: () => set({ chatUnread: 0 }),
  waitForEdit: (edit, confirmed) => set({ waitingEdits: addWaitingEdit(get().waitingEdits, edit, confirmed) }),
  sendInitiative: (send, combatantId) => {
    const initiativeSent = send({ type: 'initiative', combatantId });
    set({ initiativeSent });
  },
  writeNote: (send, text) => {
    const { promise, resolve } = Promise.withResolvers<void>();
    noteWaiters.push(resolve);
    if (get().ownNote === null && get().notes === text) {
      // The DM answers only a change.
      releaseNoteWaiters();
    } else {
      set({ ownNote: text });
      send({ type: 'note', text });
    }
    return promise;
  },
  resendNote: (send) => {
    const { ownNote } = get();
    if (ownNote !== null) send({ type: 'note', text: ownNote });
  },
  receive: (payload) => {
    switch (payload.type) {
      case 'terrain':
        set({ heights: { revision: payload.revision, data: payload.heights } });
        break;
      case 'map':
        // Resends for other player windows repeat a revision built here.
        if (payload.revision !== get().mapRevision) {
          set({ ...receivedMap(get(), payload.map), mapRevision: payload.revision });
        }
        break;
      case 'encounter':
        set({ encounter: payload.encounter, details: receivedDetails(get().details, payload.encounter) });
        break;
      case 'fog':
        set({ fog: payload.fog });
        break;
      case 'camera':
        set({ camera: payload.camera });
        break;
      case 'view': {
        const viewCombatantId = payload.combatantId ?? null;
        const changed = viewCombatantId !== get().viewCombatantId;
        if (changed) releaseNoteWaiters();
        // It opens every resend: an answer lost meanwhile will not come, so
        // the player may ask for initiative again.
        const own = changed ? NO_CHARACTER : {};
        set({ viewName: payload.name, viewCombatantId, initiativeSent: false, ...own });
        break;
      }
      case 'audio':
        set({ audio: { value: payload.audio, atMs: Date.now() } });
        break;
      case 'scene':
        set({ scene: payload.scene });
        break;
      case 'interlude':
        // Resends for another device of this view repeat the running video.
        if (payload.interlude?.id !== get().interlude?.value.id) {
          set({ interlude: payload.interlude && { value: payload.interlude, atMs: Date.now() } });
        }
        break;
      case 'sfx':
        set({ effect: { asset: payload.asset, volume: payload.volume, seq: (get().effect?.seq ?? 0) + 1 } });
        break;
      case 'rolled': {
        ownRolls += 1;
        const roll: SeenRoll = { id: `own-${ownRolls}`, text: payload.text, total: payload.total ?? null, via: 'own' };
        const { history, fresh } = addSeenRoll(get().rollHistory, roll);
        set({ rollHistory: history, rollShown: fresh ? roll : get().rollShown });
        // Only the marked answer: a dice roll sent just before the ask is
        // answered first.
        if (payload.initiative && payload.total !== undefined) {
          const encounterId = get().encounter?.encounterId ?? '';
          set({ initiativeSent: false, initiativeRolled: { encounterId, total: payload.total } });
        }
        break;
      }
      case 'ping':
        usePingStore.getState().add({ at: payload.at, by: payload.by, from: null });
        break;
      case 'handout':
        set({ handout: payload.handout });
        break;
      case 'chatLines': {
        const kept = payload.reset ? [] : get().chat;
        const unread = payload.reset ? 0 : get().chatUnread + payload.lines.length;
        // A resend repeats rolls this view already showed.
        const rolls = payload.lines
          .filter((line) => line.kind === 'roll')
          .reduce(
            (seen, line) => {
              const roll: SeenRoll = { id: line.id, text: line.text, total: line.total ?? null, via: 'chat' };
              const added = addSeenRoll(seen.history, roll);
              return { history: added.history, shown: added.fresh && !payload.reset ? roll : seen.shown };
            },
            { history: get().rollHistory, shown: get().rollShown },
          );
        set({
          chat: [...kept, ...payload.lines].slice(-CHAT_MAX_LINES),
          chatUnread: unread,
          rollHistory: rolls.history,
          rollShown: rolls.shown,
        });
        break;
      }
      case 'waitingEdits':
        set({ waitingEdits: waitingEditsOf(payload.edits) });
        break;
      case 'notes':
        // Any other text is older than the note still on its way.
        if (payload.text === get().ownNote) {
          set({ notes: payload.text, ownNote: null });
          releaseNoteWaiters();
        } else {
          set({ notes: payload.text });
        }
        break;
      case 'notice': {
        const { waitingEdits } = get();
        set({
          notice: { text: payload.text, seq: (get().notice?.seq ?? 0) + 1 },
          waitingEdits: payload.settles ? settleWaitingEdit(waitingEdits, payload.settles) : waitingEdits,
          // A refused initiative ask answers with a notice instead of a roll.
          initiativeSent: false,
        });
        break;
      }
      case 'hello':
      case 'version':
      case 'roll':
      case 'point':
      case 'move':
      case 'chat':
      case 'note':
      case 'sheetEdit':
      case 'selfEffect':
      case 'initiative':
        break;
    }
  },
}));
