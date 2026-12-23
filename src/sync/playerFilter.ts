import type { CreatureIconKey } from '@/core/creatureTypeIcon';
import {
  ABILITIES,
  defaultPlayerPrivacy,
  PARTY_VIEW,
  SKILLS,
  type Ability,
  type AreaMarker,
  type AssetRef,
  type BattleMap,
  type CharacterSheet,
  type Combatant,
  type Creature,
  type CreatureAction,
  type Encounter,
  type PlayerPrivacy,
  type Settings,
  type Skill,
} from '@/core/model';
import { slug } from '@/core/import/ids';
import type { Item } from '@/core/items';
import { sheetFromCreature, sheetSpellInfo } from '@/core/rules/characterSheet';
import { CREATURE_SPACE_FT } from '@/core/rules/space';
import { creatureResources } from '@/core/rules/resources';
import type { Spell } from '@/core/spells';
import { cellRange, FOG_VISIBLE, type FogCells } from '@/core/vision/fog';
import { currentCombatant } from '@/state/encounterActions';
import type {
  CharacterDetails,
  PlayerAttack,
  PlayerCombatant,
  PlayerEncounter,
  PlayerSheet,
  SheetItemInfo,
} from './protocol';

/** Secret openings players know about: only those standing open right now. */
function openSecretIds(map: BattleMap, encounter: Encounter): Set<string> {
  return new Set(
    map.openings.filter((o) => o.secret && (encounter.openingStates[o.id] ?? o.state) === 'open').map((o) => o.id),
  );
}

/** Everything of the encounter the filtered map depends on; the map is resent only when this changes. */
export function playerMapInputs(map: BattleMap, encounter: Encounter): string {
  const hidden = encounter.combatants.filter((c) => c.hiddenFromPlayers).map((c) => c.id);
  return JSON.stringify([[...openSecretIds(map, encounter)], hidden]);
}

/**
 * Map as players may see it: closed secret doors vanish into their wall (an opened one becomes a plain
 * door), hidden regions and lights carried by hidden combatants are removed, notes are cleared.
 * Hidden regions still shape the fog, which the DM computes.
 */
export function filterMapForPlayers(map: BattleMap, encounter: Encounter): BattleMap {
  const openSecrets = openSecretIds(map, encounter);
  const hidden = new Set(encounter.combatants.filter((c) => c.hiddenFromPlayers).map((c) => c.id));
  return {
    ...map,
    notes: '',
    openings: map.openings.filter((o) => !o.secret || openSecrets.has(o.id)).map((o) => ({ ...o, secret: false })),
    regions: map.regions.filter((r) => !r.hiddenFromPlayers).map((r) => ({ ...r, notes: '' })),
    lights: map.lights.filter((l) => l.attachedTo === null || !hidden.has(l.attachedTo)),
  };
}

/** Rough health in thirds of the maximum, which players see as the colour of a token's name tag. */
export function healthBand(hp: Combatant['hp']): NonNullable<PlayerCombatant['health']> {
  const third = hp.max / 3;
  return hp.current <= 0 ? 'down' : hp.current < third ? 'critical' : hp.current < 2 * third ? 'wounded' : 'healthy';
}

// Keeps a footprint edge that lies on a cell border from reaching into the
// neighbouring cell.
const EDGE_FT = 0.01;

/** Players see a creature when any fog cell of the space it occupies is visible, as 5e line of sight works. */
function visibleTo(combatant: Combatant, fog: FogCells | null): boolean {
  const { position } = combatant;
  const half = CREATURE_SPACE_FT[combatant.size] / 2 - EDGE_FT;
  const cells = fog?.cells ?? new Uint8Array();
  const cellsX = fog?.size.cellsX ?? 0;
  const range =
    position && fog
      ? cellRange(fog.size, position.x - half, position.y - half, position.x + half, position.y + half)
      : { col0: 0, col1: -1, row0: 0, row1: -1 };
  let seen = false;
  for (let row = range.row0; row <= range.row1; row++) {
    for (let col = range.col0; col <= range.col1; col++) {
      seen = seen || cells[row * cellsX + col] === FOG_VISIBLE;
    }
  }
  return seen;
}

/** What players learn of one combatant beyond its token: the name they read and whether its health shows. */
interface Disclosure {
  name: string;
  health: boolean;
}

function toPlayer(
  combatant: Combatant,
  token: AssetRef | null,
  typeIcon: CreatureIconKey | null,
  disclosure: Disclosure,
): PlayerCombatant {
  const { id, side, size, position, facingDeg, conditions, visionSource } = combatant;
  return {
    id,
    name: disclosure.name,
    side,
    size,
    position,
    facingDeg,
    conditions,
    token,
    visionSource,
    ...(disclosure.health ? { health: healthBand(combatant.hp) } : {}),
    ...(typeIcon ? { typeIcon } : {}),
    ...(combatant.light ? { light: combatant.light } : {}),
  };
}

/**
 * Names and health players get under the DM's privacy choice, which only covers enemies. "Enemy N" counts the
 * enemies players may know of in the order of their real names, so a number stays with its creature through
 * initiative order and fog; hidden enemies take no number, which would hint at them.
 */
function disclosures(encounter: Encounter, privacy: PlayerPrivacy): Map<string, Disclosure> {
  const enemies = encounter.combatants
    .filter((c) => c.side === 'enemy' && !c.hiddenFromPlayers)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
  const names: Record<PlayerPrivacy['enemyNames'], (c: Combatant, i: number) => string> = {
    real: (c) => c.name,
    numbered: (_, i) => `Enemy ${i + 1}`,
    none: () => '',
  };
  const nameOf = names[privacy.enemyNames];
  return new Map(enemies.map((c, i) => [c.id, { name: nameOf(c, i), health: privacy.enemyHealth }]));
}

export interface PlayerViewOptions {
  /** The DM's choice to show the turn order of the sent combatants. */
  showTurnOrder: boolean;
  standees: boolean;
  diagonalRule: Settings['diagonalRule'];
  /** The DM's choice what players see of enemies. */
  privacy: PlayerPrivacy;
  /** Token picture of a combatant; the DM side resolves creature pictures and portraits here. */
  tokenOf: (combatant: Combatant) => AssetRef | null;
  /** Type icon of a combatant's library creature; null for ad-hoc combatants. */
  typeIconOf: (combatant: Combatant) => CreatureIconKey | null;
}

const PLAIN_VIEW: PlayerViewOptions = {
  showTurnOrder: false,
  standees: true,
  diagonalRule: '5-5-5',
  privacy: defaultPlayerPrivacy(),
  tokenOf: (c) => c.token,
  typeIconOf: () => null,
};

/**
 * A shared area as players get it: its shape and what it does to sight, light and movement, which their view
 * draws and counts. Who made it, how long it lasts and the DM's rules reminder stay with the DM.
 */
function markerForPlayers(marker: AreaMarker): AreaMarker {
  const { sourceCombatantId: _by, sourceText: _from, expires: _until, concentration: _held, ...shared } = marker;
  return { ...shared, ...(shared.effect && { effect: { ...shared.effect, note: '' } }) };
}

/**
 * Encounter as players may see it: hidden combatants never, other non-player combatants only while players
 * see a fog cell of the space they occupy; enemies named and their health shown as the DM chose; markers the DM
 * shares; door states without closed secret doors; the fixed lights the DM lit or put out. Areas the DM does
 * not share still shape the fog, which the DM computes.
 */
export function filterEncounterForPlayers(
  encounter: Encounter,
  map: BattleMap | null,
  fog: FogCells | null,
  view: PlayerViewOptions = PLAIN_VIEW,
): PlayerEncounter {
  const disclosed = disclosures(encounter, view.privacy);
  const combatants = encounter.combatants
    .filter((c) => !c.hiddenFromPlayers && (c.side === 'player' || visibleTo(c, fog)))
    .map((c) =>
      toPlayer(c, view.tokenOf(c), view.typeIconOf(c), disclosed.get(c.id) ?? { name: c.name, health: true }),
    );
  const active = currentCombatant(encounter);
  const secret = new Set(map?.openings.filter((o) => o.secret).map((o) => o.id) ?? []);
  const openingStates = Object.fromEntries(
    Object.entries(encounter.openingStates).filter(([id, state]) => !secret.has(id) || state === 'open'),
  );
  const fixedLights = new Set(map?.lights.filter((l) => l.attachedTo === null).map((l) => l.id) ?? []);
  const lightStates = Object.fromEntries(Object.entries(encounter.lightStates).filter(([id]) => fixedLights.has(id)));
  return {
    encounterId: encounter.id,
    round: encounter.round,
    activeCombatantId: active && combatants.some((c) => c.id === active.id) ? active.id : null,
    combatants,
    showTurnOrder: view.showTurnOrder,
    standees: view.standees,
    diagonalRule: view.diagonalRule,
    markers: encounter.markers.filter((m) => m.visibleToPlayers).map(markerForPlayers),
    openingStates,
    ...(Object.keys(lightStates).length > 0 && { lightStates }),
  };
}

/** The attacks of a stat block's actions and bonus actions, for the player's roll buttons. */
function playerAttacks(creature: Creature): PlayerAttack[] {
  const of = (actions: CreatureAction[], bonusAction: boolean): PlayerAttack[] =>
    actions.flatMap(({ name, attack }) =>
      attack
        ? [
            {
              name,
              bonusAction,
              toHit: attack.toHit,
              reachFt: attack.reachFt,
              rangeFt: attack.rangeFt,
              damage: attack.damage,
            },
          ]
        : [],
    );
  return [...of(creature.actions, false), ...of(creature.bonusActions, true)];
}

/** Save and skill bonuses of a stat block, as the sheet built from it counts them. */
function playerChecks(creature: Creature): NonNullable<PlayerSheet['checks']> {
  const { savingThrows, skills } = sheetFromCreature(creature);
  return {
    saves: Object.fromEntries(ABILITIES.map((a) => [a, savingThrows[a].bonus])) as Record<Ability, number>,
    skills: Object.fromEntries(SKILLS.map((s) => [s, skills[s].bonus])) as Record<Skill, number>,
  };
}

/**
 * A player character's own sheet for its view; speeds, spell slots, attacks and check bonuses come from its
 * library creature, spent hit dice from the player's stored changes with the level as their number. Only here
 * the exhaustion level travels; the shared combatants carry just the condition.
 */
export function playerSheet(combatant: Combatant, creature: Creature | null, hitDiceUsed = 0): PlayerSheet {
  const slots = creature ? creatureResources(creature).slots : {};
  return {
    id: combatant.id,
    name: combatant.name,
    hp: combatant.hp,
    armorClass: combatant.armorClass,
    speeds: creature?.speeds ?? {},
    conditions: combatant.conditions,
    concentrating: combatant.concentrating,
    deathSaves: combatant.hp.current <= 0 ? combatant.deathSaves : null,
    slots: Object.entries(slots)
      .map(([level, max]) => ({ level: Number(level), max, used: combatant.resources.slotsUsed[level] ?? 0 }))
      .sort((a, b) => a.level - b.level),
    ...(combatant.level !== null && { hitDice: { used: hitDiceUsed, max: combatant.level } }),
    ...(creature && { attacks: playerAttacks(creature), checks: playerChecks(creature) }),
    ...(combatant.conditions.includes('exhaustion') && { exhaustion: combatant.exhaustionLevel ?? 1 }),
  };
}

/**
 * The player character whose eyes `view` is: shown to players, on their side, with the view's id. Sheets go
 * only to this character's view, so no other view and never the party view gets one.
 */
export function ownCharacter(encounter: Encounter, view: string): Combatant | undefined {
  return view === PARTY_VIEW
    ? undefined
    : encounter.combatants.find((c) => c.id === view && c.side === 'player' && !c.hiddenFromPlayers);
}

/**
 * Library details of the sheet's items by the name the sheet gives them: the item of the entry's library id,
 * else the one of that name, as sheets written by hand carry no ids. Items the library lacks are left out.
 */
function sheetItemInfo(sheet: CharacterSheet, items: ReadonlyMap<string, Item>): Record<string, SheetItemInfo> {
  const byName = new Map<string, Item>();
  for (const item of items.values()) {
    const key = slug(item.name);
    if (!byName.has(key)) byName.set(key, item);
  }
  const info: Record<string, SheetItemInfo> = {};
  for (const entry of sheet.inventory) {
    const item = (entry.item === null ? undefined : items.get(entry.item)) ?? byName.get(slug(entry.name));
    if (item) {
      const { type, rarity, attunement, description } = item;
      info[entry.name] = { type, rarity, attunement, description };
    }
  }
  return info;
}

/**
 * The full sheet of a library character: its sheet file, else one from its stat block; spells from the library.
 * With `items` (the copy sent to the character's own player, who cannot read the library) also the texts of the
 * items it carries, never those of other library items.
 */
export function characterDetails(
  creature: Creature,
  stored: CharacterSheet | undefined,
  spells: ReadonlyMap<string, Spell>,
  items?: ReadonlyMap<string, Item>,
): CharacterDetails {
  const sheet = stored ?? sheetFromCreature(creature);
  return { sheet, spells: sheetSpellInfo(sheet, spells), ...(items && { items: sheetItemInfo(sheet, items) }) };
}
