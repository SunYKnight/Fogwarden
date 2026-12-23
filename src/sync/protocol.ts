import { z } from 'zod';
import type { CreatureIconKey } from '@/core/creatureTypeIcon';
import type { HandoutKind } from '@/core/handouts';
import {
  PARTY_VIEW,
  selfEffectSchema,
  sheetEditSchema,
  type Ability,
  type AreaMarker,
  type AssetRef,
  type AttackRoll,
  type BattleMap,
  type CarriedLight,
  type CharacterSheet,
  type ChatLine,
  type Combatant,
  type DeathSaves,
  type MapPoint,
  type OpeningState,
  type PlayerChange,
  type SelfEffect,
  type Settings,
  type SheetEdit,
  type SheetEditMode,
  type Skill,
  type SpeedKind,
  type Terrain,
  type Weather,
} from '@/core/model';
import type { Item } from '@/core/items';
import type { SheetSpellInfo } from '@/core/rules/characterSheet';
import type { RollMode } from '@/core/rules/dice';
import type { CameraState } from '@/render/CameraRig';
import { RELAY_VIEW_PATTERN } from './relayApi';

export const SYNC_PROTOCOL_VERSION = 5;

/** The filtered map without its terrain heights, which travel in their own `terrain` message. */
export type PlayerMap = Omit<BattleMap, 'terrain'> & { terrain: Omit<Terrain, 'heights'> };

/**
 * Combatant fields players may see; hidden combatants are never sent. `name` is what players read: an enemy's
 * real name, "Enemy N" or empty, as the DM chose.
 */
export type PlayerCombatant = Pick<
  Combatant,
  'id' | 'name' | 'side' | 'size' | 'position' | 'facingDeg' | 'conditions' | 'token' | 'visionSource'
> & {
  /**
   * Rough health instead of exact hit points: at least 2/3, at least 1/3, above 0, or down; absent for enemies
   * while the DM hides their health.
   */
  health?: 'healthy' | 'wounded' | 'critical' | 'down';
  /** Creature type icon for a token without picture; absent for ad-hoc combatants, which show initials. */
  typeIcon?: CreatureIconKey;
  /** Torch or lantern the token carries; absent without one. */
  light?: CarriedLight;
};

export interface PlayerEncounter {
  encounterId: string;
  round: number;
  activeCombatantId: string | null;
  /** In turn order. */
  combatants: PlayerCombatant[];
  /** The DM lets players see the turn order as an initiative ribbon. */
  showTurnOrder: boolean;
  /** The DM's token style for the 3D view: upright picture cards or discs. */
  standees: boolean;
  /** The DM's diagonal rule, for distances players measure. */
  diagonalRule: Settings['diagonalRule'];
  markers: AreaMarker[];
  openingStates: Record<string, OpeningState>;
  /** Fixed map lights the DM lit or put out; absent while every light is as the map has it. */
  lightStates?: Record<string, boolean>;
  /** Only in a player character's view: that character's own sheet. */
  sheet?: PlayerSheet;
  /**
   * Only in a player character's view while the DM lets players move their own token: the diagonal rule for the
   * distance shown while dragging.
   */
  ownMoves?: Settings['diagonalRule'];
  /** Only in a player character's view while the campaign lets players send pictures. */
  uploads?: true;
  /** Only in a player character's view while the campaign has chat. */
  chat?: true;
  /** Only in a player character's view while the campaign lets players share rolls. */
  sharedRolls?: true;
  /** Only in a player character's view while the campaign keeps player notes. */
  notes?: true;
  /** Only in a player character's view while the campaign lets players edit their sheet: at once or on approval. */
  sheetEdits?: Exclude<SheetEditMode, 'off'>;
  /** Only in a player character's view while players set their own conditions: at once or on approval. */
  selfEffects?: Exclude<SheetEditMode, 'off'>;
  /** Only in a player character's view while the DM waits for that character's own initiative roll. */
  askInitiative?: true;
}

/** A player character's own numbers, sent only to that character's view. */
export interface PlayerSheet {
  id: string;
  name: string;
  hp: Combatant['hp'];
  armorClass: number;
  /** Feet per movement kind from the library creature; empty for characters entered at the table. */
  speeds: Partial<Record<SpeedKind, number>>;
  conditions: Combatant['conditions'];
  concentrating: boolean;
  /** Only while the character is at 0 hit points. */
  deathSaves: DeathSaves | null;
  /** Spell slots by level from the stat block; levels without slots are left out. */
  slots: { level: number; max: number; used: number }[];
  /** Hit dice spent of the character's level in hit dice; absent while its level is unknown. */
  hitDice?: { used: number; max: number };
  /**
   * The full sheet, while the campaign shows players their sheets. Its text is large, so `content` comes along
   * only when `revision` changed since the view last got it and in every resend; in between the player keeps
   * the content of that revision.
   */
  details?: { revision: number; content?: CharacterDetails };
  /** The stat block's attacks (an imported sheet's weapons), actions first; absent without a library creature. */
  attacks?: PlayerAttack[];
  /** Save and skill bonuses from the stat block, for rolls without the full sheet; absent without one. */
  checks?: { saves: Record<Ability, number>; skills: Record<Skill, number> };
  /** Exhaustion level 1 to 6 while `conditions` holds exhaustion; other views get only the condition. */
  exhaustion?: number;
}

/** One attack the character can roll: to hit, damage and how far it reaches. */
export type PlayerAttack = Pick<AttackRoll, 'toHit' | 'reachFt' | 'rangeFt' | 'damage'> & {
  name: string;
  /** Listed among the stat block's bonus actions. */
  bonusAction: boolean;
};

/** What the Inventory tab shows of a library item besides the sheet's name and count. */
export type SheetItemInfo = Pick<Item, 'type' | 'rarity' | 'attunement' | 'description'>;

/**
 * A character's full sheet and the library details of its spells by library spell id; in its player's view
 * also those of its items by the name the sheet gives them.
 */
export interface CharacterDetails {
  sheet: CharacterSheet;
  spells: Record<string, SheetSpellInfo>;
  items?: Record<string, SheetItemInfo>;
}

/** A chat line as a view sees it. */
export interface PlayerChatLine {
  id: string;
  at: string;
  /** Who wrote it: a character's name or "DM". */
  by: string;
  /** `roll`: a roll shared with everyone. */
  kind: ChatLine['kind'];
  text: string;
  /** A roll line's total. */
  total?: number;
  /** A whisper between this view and the DM. */
  whisper: boolean;
}

/** A view's own sheet edit or own condition in the DM's queue; `before` as `PendingSheetEdit` keeps it. */
export interface PlayerWaitingEdit {
  edit: PlayerChange;
  before: string;
}

/** Picture, video or text the DM shows; text travels inline, pictures and videos as assets. */
export interface PlayerHandout {
  /** New for every show, so a handout the player closed opens again when the DM shows it again. */
  id: string;
  name: string;
  kind: HandoutKind;
  asset: AssetRef | null;
  text: string | null;
}

/** Music the players hear; `positionSec` is where the track stood when the message was sent. */
export interface PlayerMusic {
  asset: AssetRef;
  positionSec: number;
  playing: boolean;
}

/** Music and the DM's master volume (0..1) for music, effects and ambience. */
export interface PlayerAudio {
  music: PlayerMusic | null;
  volume: number;
}

/** Time of day (minute 0..1439, null = the map's own light) and weather of the scene. */
export interface PlayerScene {
  minute: number | null;
  weather: Weather;
}

/**
 * Fullscreen video for the players; `positionSec` lets late joiners catch up. `id` (the DM's start time) stays
 * the same in resends, so a screen already playing it keeps playing.
 */
export interface PlayerInterlude {
  id: number;
  asset: AssetRef;
  positionSec: number;
}

/** Per-cell visibility for the whole map, row-major from the north-west corner, one byte per cell. */
export interface PlayerFog {
  cellsX: number;
  cellsY: number;
  /** Base64 of Uint8Array with FOG_UNKNOWN / FOG_EXPLORED / FOG_VISIBLE values. */
  cells: string;
}

export type SyncPayload =
  /**
   * Player asks the DM for a full resend (on connect or reconnect); `mapRevision` names the map it already has,
   * which the DM then leaves out, together with the terrain that map stands on.
   */
  | { type: 'hello'; mapRevision?: number }
  /** Answers a page of another protocol version, whose envelope check then tells it to reload. */
  | { type: 'version' }
  /**
   * Terrain heights (base64, `Terrain.heights`) of the maps that follow; megabytes, so they go out only when they
   * or the grid they are sampled on change, always before the first map standing on them.
   */
  | { type: 'terrain'; revision: number; heights: string }
  /** Map with only what players may know (`filterMapForPlayers`); null clears the view. */
  | { type: 'map'; revision: number; map: PlayerMap | null }
  | { type: 'encounter'; encounter: PlayerEncounter | null }
  | { type: 'fog'; fog: PlayerFog | null }
  | { type: 'camera'; camera: CameraState | null }
  /**
   * Whose eyes the receiver sees through: a player character's name or "Party"; `combatantId` is that
   * character's id, null for the party.
   */
  | { type: 'view'; name: string; combatantId?: string | null }
  /**
   * Player rolls for their character; the DM rolls, logs and answers with `rolled`. With `share` (while the
   * campaign allows it) the result also reaches every character view through the chat.
   */
  | { type: 'roll'; dice: string; mode: RollMode; label: string; share?: boolean }
  /** Player points at a spot of the map. */
  | { type: 'point'; at: MapPoint }
  /** Player asks to move their own token; the DM applies it with the movement rules. */
  | { type: 'move'; combatantId: string; to: MapPoint }
  /**
   * The DM's result of this view's roll, as written into the log; `total` is the rolled number. `initiative`
   * marks the answer to this view's `initiative` request.
   */
  | { type: 'rolled'; text: string; total?: number; initiative?: true }
  /** Someone pointed at a spot this view can see. */
  | { type: 'ping'; at: MapPoint; by: string }
  /** Handout to show over the map; null hides it. */
  | { type: 'handout'; handout: PlayerHandout | null }
  /** Music and master volume; sent on every change. */
  | { type: 'audio'; audio: PlayerAudio }
  /** One-shot sound effect at `volume` (0..1) of the master volume. */
  | { type: 'sfx'; asset: AssetRef; volume: number }
  | { type: 'scene'; scene: PlayerScene | null }
  /** Fullscreen interlude video; null ends it. */
  | { type: 'interlude'; interlude: PlayerInterlude | null }
  /**
   * Chat lines this view may see: with `reset` all of them, else the ones written since the last chat message.
   * The party view never gets any.
   */
  | { type: 'chatLines'; lines: PlayerChatLine[]; reset: boolean }
  /** All of this view's changes waiting for the DM, in every resend: it replaces what the page thinks waits. */
  | { type: 'waitingEdits'; edits: PlayerWaitingEdit[] }
  /** The character's private notes as the DM stored them. */
  | { type: 'notes'; text: string }
  /**
   * Short news for this view from the DM app, e.g. that a sheet edit waits for the DM. `settles`: the change it
   * answers for good (accepted, declined, refused or withdrawn), so the sheet stops showing it as waiting.
   */
  | { type: 'notice'; text: string; settles?: PlayerChange }
  /** Player writes to everyone or only to the DM. */
  | { type: 'chat'; text: string; to: 'all' | 'dm' }
  /** The character's private notes, whole; the DM stores them. */
  | { type: 'note'; text: string }
  /** Player changes a play value of their own character's sheet; the DM checks and applies or queues it. */
  | { type: 'sheetEdit'; combatantId: string; edit: SheetEdit }
  /** Player sets a condition or concentration of their own character; the DM checks and applies or queues it. */
  | { type: 'selfEffect'; combatantId: string; effect: SelfEffect }
  /**
   * Player rolls the initiative the DM asked for (`askInitiative`); the DM app rolls it from the creature's
   * bonus, so the player only says when.
   */
  | { type: 'initiative'; combatantId: string };

/** What players send besides `hello`; the DM gets each one with the view of the link it came over. */
export type PlayerRequest = Extract<
  SyncPayload,
  { type: 'roll' | 'point' | 'move' | 'chat' | 'note' | 'sheetEdit' | 'selfEffect' | 'initiative' }
>;

export interface SyncMessage {
  protocol: typeof SYNC_PROTOCOL_VERSION;
  from: 'dm' | 'player';
  payload: SyncPayload;
}

// Far beyond any map; keeps forged numbers out of the DM's geometry.
const MAX_COORDINATE_FT = 1_000_000;
const coordinate = z.number().min(-MAX_COORDINATE_FT).max(MAX_COORDINATE_FT);
const pointSchema = z.strictObject({ x: coordinate, y: coordinate, elevationFt: coordinate });

/** Dice text as typed; the DM parses it with `parseDice`. */
export const PLAYER_DICE_PATTERN = /^[0-9dD+\- ]{1,40}$/;
export const PLAYER_LABEL_MAX = 40;
export const PLAYER_CHAT_MAX = 500;
export const PLAYER_NOTE_MAX = 20_000;

/**
 * Every message a player may send. Any protocol number passes, so a relay deployed once keeps working when the
 * app bumps the protocol; strict objects reject smuggled extra fields.
 */
export const playerMessageSchema = z.strictObject({
  protocol: z.number().int().nonnegative(),
  from: z.literal('player'),
  payload: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('hello'), mapRevision: z.number().int().nonnegative().optional() }),
    z.strictObject({
      type: z.literal('roll'),
      dice: z.string().regex(PLAYER_DICE_PATTERN),
      mode: z.enum(['normal', 'advantage', 'disadvantage']),
      label: z.string().max(PLAYER_LABEL_MAX),
      share: z.boolean().optional(),
    }),
    z.strictObject({ type: z.literal('point'), at: pointSchema }),
    z.strictObject({ type: z.literal('move'), combatantId: z.string().regex(RELAY_VIEW_PATTERN), to: pointSchema }),
    z.strictObject({
      type: z.literal('chat'),
      text: z.string().min(1).max(PLAYER_CHAT_MAX),
      to: z.enum(['all', 'dm']),
    }),
    z.strictObject({ type: z.literal('note'), text: z.string().max(PLAYER_NOTE_MAX) }),
    z.strictObject({
      type: z.literal('sheetEdit'),
      combatantId: z.string().regex(RELAY_VIEW_PATTERN),
      edit: sheetEditSchema,
    }),
    z.strictObject({
      type: z.literal('selfEffect'),
      combatantId: z.string().regex(RELAY_VIEW_PATTERN),
      effect: selfEffectSchema,
    }),
    z.strictObject({ type: z.literal('initiative'), combatantId: z.string().regex(RELAY_VIEW_PATTERN) }),
  ]),
});

// Party screens have no sheet, notes or chat and no token of their own.
const CHARACTER_ONLY: Record<z.infer<typeof playerMessageSchema>['payload']['type'], boolean> = {
  hello: false,
  roll: true,
  point: false,
  move: true,
  chat: true,
  note: true,
  sheetEdit: true,
  selfEffect: true,
  initiative: true,
};

/**
 * A player's message as the LAN server and the relay forward it to the DM: rebuilt from the validated fields
 * only, so the DM never sees smuggled data. Rolls, moves, chat, notes, sheet edits, own conditions and
 * initiative need a character's view, and those naming a combatant only name the view's own character; the DM
 * checks everything else. Null for anything else; `rebuild_player_message` in `src-tauri/src/lan.rs` mirrors it.
 */
export function rebuildPlayerMessage(text: string, view: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Malformed JSON is one more kind of invalid player message.
    parsed = undefined;
  }
  const result = playerMessageSchema.safeParse(parsed);
  const message = result.success ? result.data : null;
  const payload = message?.payload;
  const allowed =
    payload !== undefined &&
    !(CHARACTER_ONLY[payload.type] && view === PARTY_VIEW) &&
    (!('combatantId' in payload) || payload.combatantId === view);
  return allowed ? JSON.stringify({ protocol: message!.protocol, from: 'player', payload }) : null;
}

export interface SyncTransport {
  /** False when the payload could not leave, e.g. while the socket reconnects; it is not sent later either. */
  send(payload: SyncPayload): boolean;
  /** Calls `handler` for messages sent by the other side only. */
  subscribe(handler: (payload: SyncPayload) => void): () => void;
  close(): void;
}

/**
 * DM side of a link to player views (`PARTY_VIEW` or a player character's combatant id): every view gets only
 * its own messages.
 */
export interface DmTransport {
  /** Sends `payload` to the receivers of `views`; views without receivers on this transport are skipped. */
  send(views: readonly string[], payload: SyncPayload): void;
  /**
   * Calls `handler` with a view whose receivers need everything again (a player's hello, with the map revision
   * it has), or with null when all receivers of this transport do (the transport itself reconnected).
   */
  onResend(handler: (view: string | null, mapRevision?: number) => void): () => void;
  /** Calls `handler` with every player request and the view of the receiver that sent it. */
  onPlayerRequest(handler: (view: string, request: PlayerRequest) => void): () => void;
  /** Calls `handler` with the views that have receivers: now and on every change. */
  watchViews(handler: (views: ReadonlySet<string>) => void): () => void;
}
