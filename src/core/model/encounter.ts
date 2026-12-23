import { z } from 'zod';
import {
  assetRefSchema,
  colorSchema,
  docHeader,
  docRefSchema,
  idSchema,
  mapPointSchema,
  timestampSchema,
} from './common';
import { conditionSchema, sensesSchema, sizeSchema } from './creature';
import { areaMarkerSchema } from './marker';
import { openingStateSchema } from './map';

export const ENCOUNTER_SCHEMA_VERSION = 10;
export const CAMPAIGN_SCHEMA_VERSION = 5;

export const sideSchema = z.enum(['player', 'ally', 'enemy', 'neutral']);
export type Side = z.infer<typeof sideSchema>;

/** Turn boundary at which an effect ends: start or end of `turnOf`'s turn in `round`. */
export const effectExpirySchema = z.object({
  round: z.number().int().positive(),
  turnOf: idSchema,
  at: z.enum(['start', 'end']),
});
export type EffectExpiry = z.infer<typeof effectExpirySchema>;

export const effectSchema = z.object({
  id: idSchema,
  name: z.string(),
  /** Condition imposed while the effect lasts; null for effects such as Bless. */
  condition: conditionSchema.nullable(),
  /** Null lasts until removed by hand. */
  expires: effectExpirySchema.nullable(),
});
export type Effect = z.infer<typeof effectSchema>;

/** Spent monster resources; the maxima come from the stat block (`creatureResources`). */
export const combatResourcesSchema = z.object({
  legendaryUsed: z.number().int().nonnegative(),
  /** Names of recharge abilities used and not yet recharged. */
  recharging: z.array(z.string()),
  /** Spell slots used by slot level ("1" to "9"). */
  slotsUsed: z.record(z.string(), z.number().int().nonnegative()),
  /** Uses of per-day features and innate spells by name. */
  dailyUsed: z.record(z.string(), z.number().int().nonnegative()),
});
export type CombatResources = z.infer<typeof combatResourcesSchema>;

/** Torch, lantern or other light following the token. */
export const carriedLightSchema = z.object({
  name: z.string(),
  brightFt: z.number().nonnegative(),
  dimFt: z.number().nonnegative(),
  color: colorSchema,
});
export type CarriedLight = z.infer<typeof carriedLightSchema>;

export const deathSavesSchema = z.object({
  successes: z.number().int().min(0).max(3),
  failures: z.number().int().min(0).max(3),
  /** At 0 hit points without rolling any more; both counts are 0 then. */
  stable: z.boolean(),
});
export type DeathSaves = z.infer<typeof deathSavesSchema>;

export function freshDeathSaves(): DeathSaves {
  return { successes: 0, failures: 0, stable: false };
}

export const combatantSchema = z.object({
  id: idSchema,
  /** Library creature this combatant was spawned from; null for ad-hoc entries. */
  creature: docRefSchema.nullable(),
  name: z.string(),
  side: sideSchema,
  size: sizeSchema,
  armorClass: z.number().int(),
  hp: z.object({
    current: z.number().int(),
    max: z.number().int().nonnegative(),
    temp: z.number().int().nonnegative(),
  }),
  initiative: z.number().int().nullable(),
  conditions: z.array(conditionSchema),
  /** Null while the combatant is not placed on the map. */
  position: mapPointSchema.nullable(),
  facingDeg: z.number(),
  /** Copied from the creature so vision works without loading the library. */
  senses: sensesSchema,
  /** Player fog of war is computed from all combatants with this flag. */
  visionSource: z.boolean(),
  hiddenFromPlayers: z.boolean(),
  token: assetRefSchema.nullable(),
  notes: z.string(),
  /** Player character level for encounter difficulty; null when unknown or not a PC. */
  level: z.number().int().min(1).max(20).nullable(),
  effects: z.array(effectSchema),
  concentrating: z.boolean(),
  /** Only meaningful while a player character is at 0 hit points. */
  deathSaves: deathSavesSchema,
  resources: combatResourcesSchema,
  light: carriedLightSchema.nullable(),
  /**
   * Party member this combatant was spawned from; absent for everyone else. Such a combatant takes the
   * member's id as its own, so the player's link, window view and fog key stay the same in every encounter.
   */
  partyMemberId: idSchema.optional(),
  /** Exhaustion level 1 to 6 while `conditions` holds exhaustion; absent counts as level 1 there. */
  exhaustionLevel: z.number().int().min(1).max(6).optional(),
});
export type Combatant = z.infer<typeof combatantSchema>;

type CombatState = Pick<Combatant, 'level' | 'effects' | 'concentrating' | 'deathSaves' | 'resources' | 'light'>;

/** Combat rule fields of a combatant that has not taken part in any fight yet. */
export function freshCombatState(level: number | null): CombatState {
  return {
    level,
    effects: [],
    concentrating: false,
    deathSaves: freshDeathSaves(),
    resources: { legendaryUsed: 0, recharging: [], slotsUsed: {}, dailyUsed: {} },
    light: null,
  };
}

export const logEntrySchema = z.object({
  id: idSchema,
  at: timestampSchema,
  kind: z.enum(['roll', 'damage', 'heal', 'note', 'turn', 'xp', 'loot', 'death']),
  text: z.string(),
  /** Dice behind `text`, shown on demand; older entries have none. */
  detail: z.string().optional(),
});
export type LogEntry = z.infer<typeof logEntrySchema>;

/** Chat lines an encounter keeps; older ones drop off the front. */
export const CHAT_MAX_LINES = 200;
export const CHAT_EVERYONE = 'all';
export const CHAT_TO_DM = 'dm';

export const chatLineSchema = z.object({
  id: idSchema,
  at: timestampSchema,
  /** View that wrote it; null for the DM. */
  from: idSchema.nullable(),
  /** Name shown with the line: the character's name, or "DM". */
  name: z.string(),
  /** `CHAT_EVERYONE`, `CHAT_TO_DM` (a player's whisper) or the view the DM whispers to. */
  to: idSchema,
  /** `roll`: a roll its player shared with everyone. */
  kind: z.enum(['say', 'roll']),
  text: z.string(),
  /** A roll line's total, so player screens need not read it from the text. */
  total: z.number().int().optional(),
});
export type ChatLine = z.infer<typeof chatLineSchema>;

export const fogSchema = z.object({
  /** Fog cells per grid square edge. */
  cellsPerSquare: z.number().int().min(1).max(8),
  /**
   * Base64 bitsets, one bit per fog cell, row-major (south rows, east columns). Explored cells are kept per
   * vision source by combatant id; the party remembers their union. Files keep each set as a black-and-white
   * PNG mask in the encounter's `fog` folder (`encounterFileSchema`).
   */
  exploredBy: z.record(idSchema, z.string()),
  revealedByDm: z.string(),
  hiddenByDm: z.string(),
  /**
   * In memory only: the map was missing when the encounter was loaded, so its mask files were not read. A save
   * must leave them alone; the sets here say nothing about them.
   */
  unread: z.literal(true).optional(),
});
export type Fog = z.infer<typeof fogSchema>;

export const WEATHERS = ['none', 'rain', 'snow', 'fog'] as const;
export const weatherSchema = z.enum(WEATHERS);
export type Weather = z.infer<typeof weatherSchema>;

/** Music, time of day and weather of the scene; the same for every player view. */
export const atmosphereSchema = z.object({
  /** Mood (playlist id) outside combat; null plays no music. */
  mood: idSchema.nullable(),
  /** Mood Start combat switches to and End combat leaves; null keeps the music. */
  combatMood: idSchema.nullable(),
  /** In-game minute of the day driving the ambient light; null keeps the map's own light. */
  minute: z.number().int().min(0).max(1439).nullable(),
  weather: weatherSchema,
});
export type Atmosphere = z.infer<typeof atmosphereSchema>;

export function defaultAtmosphere(): Atmosphere {
  return { mood: null, combatMood: 'combat', minute: null, weather: 'none' };
}

export const encounterSchema = z.object({
  ...docHeader('encounter'),
  campaignId: idSchema,
  map: docRefSchema.nullable(),
  round: z.number().int().nonnegative(),
  turnIndex: z.number().int().nonnegative(),
  /** Where the combatant whose turn it is stood when the turn began; null before combat or while off the map. */
  turnStart: mapPointSchema.nullable(),
  combatants: z.array(combatantSchema),
  markers: z.array(areaMarkerSchema),
  /** Door states changed during play, keyed by opening id; the map document stays untouched. */
  openingStates: z.record(idSchema, openingStateSchema),
  /** Fixed map lights lit or put out during play, keyed by light id; the map document stays untouched. */
  lightStates: z.record(idSchema, z.boolean()).default({}),
  fog: fogSchema,
  log: z.array(logEntrySchema),
  /** Chat between the DM and the players' own links, at most `CHAT_MAX_LINES`. */
  chat: z.array(chatLineSchema),
  notes: z.string(),
  atmosphere: atmosphereSchema,
  /** Players may drag their own character's token; each move reaches the DM as an undoable step. */
  playersMoveTokens: z.boolean(),
  /**
   * Player characters whose initiative the DM asked their player to roll ('Players roll their own initiative');
   * the DM app rolls it when the player asks, or the DM rolls for them.
   */
  initiativeAsked: z.array(idSchema),
});
export type Encounter = z.infer<typeof encounterSchema>;

/** A player character of the campaign's group: a library creature and who plays it. */
export const partyMemberSchema = z.object({
  id: idSchema,
  creature: docRefSchema,
  /** Name of the person playing the character; empty while unknown. */
  player: z.string(),
});
export type PartyMember = z.infer<typeof partyMemberSchema>;

export const SHEET_EDIT_MODES = ['off', 'auto', 'approve'] as const;
export type SheetEditMode = (typeof SHEET_EDIT_MODES)[number];

/**
 * What a campaign's players get on their own links beyond map and token; each is off until the DM turns it on,
 * so a table group sees no change. The party view never shows any of it.
 */
export const playerFeaturesSchema = z.object({
  /** Players may upload pictures for the DM to review. */
  uploads: z.boolean(),
  /** Players see their full character sheet. */
  sheets: z.boolean(),
  /** Players chat with everyone or whisper to the DM. */
  chat: z.boolean(),
  /** Players may show a roll to every character view and the chat. */
  sharedRolls: z.boolean(),
  /** Players keep private notes the DM stores and may read. */
  playerNotes: z.boolean(),
  /** Players change their sheet's play values: never, at once, or after the DM accepts. */
  sheetEdits: z.enum(SHEET_EDIT_MODES),
  /** Players set their own character's conditions and concentration: never, at once, or after the DM accepts. */
  selfEffects: z.enum(SHEET_EDIT_MODES),
  /** Connected players roll their own initiative when the DM rolls it. */
  ownInitiative: z.boolean(),
});
export type PlayerFeatures = z.infer<typeof playerFeaturesSchema>;

export function noPlayerFeatures(): PlayerFeatures {
  return {
    uploads: false,
    sheets: false,
    chat: false,
    sharedRolls: false,
    playerNotes: false,
    sheetEdits: 'off',
    selfEffects: 'off',
    ownInitiative: false,
  };
}

export const campaignSchema = z.object({
  ...docHeader('campaign'),
  notes: z.string(),
  party: z.array(partyMemberSchema),
  playerFeatures: playerFeaturesSchema,
});
export type Campaign = z.infer<typeof campaignSchema>;

/** `encounter.json` in an encounter folder; the fog bitsets live in its `fog` folder as PNG masks. */
export const encounterFileSchema = encounterSchema.extend({ fog: fogSchema.pick({ cellsPerSquare: true }) });
export type EncounterFile = z.infer<typeof encounterFileSchema>;

/** `campaign.json` in a campaign folder; the notes live next to it in `notes.md`. */
export const campaignFileSchema = campaignSchema.omit({ notes: true });
export type CampaignFile = z.infer<typeof campaignFileSchema>;
