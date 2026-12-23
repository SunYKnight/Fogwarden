import {
  freshCombatState,
  freshDeathSaves,
  newId,
  nowIso,
  type AssetRef,
  type AttackRoll,
  type CharacterSession,
  type Combatant,
  type Creature,
  type DamageType,
  type DocRef,
  type Encounter,
  type Grid,
  type LogEntry,
  type PartyMember,
  type Senses,
  type Settings,
  type Side,
} from '@/core/model';
import { abilityModifier, formatModifier } from '@/core/rules/abilities';
import { rollDice, type DiceRoll, type RollMode } from '@/core/rules/dice';
import { moveCostFt, NO_SQUARES, type MoveCost, type SquareSet } from '@/core/rules/movement';

/**
 * Pure encounter rules used inside `useEncounterStore.getState().update(recipe)`.
 * Functions taking an `Encounter` mutate it, so they work on immer drafts.
 */

export type HitPoints = Combatant['hp'];
export type HpMode = 'average' | 'rolled';
export type Rng = () => number;

/** Temporary hit points absorb damage first; hit points never drop below 0. */
export function applyDamage(hp: HitPoints, amount: number): HitPoints {
  const absorbed = Math.min(hp.temp, amount);
  return { ...hp, temp: hp.temp - absorbed, current: Math.max(0, hp.current - (amount - absorbed)) };
}

/** Healing never raises hit points above the maximum. */
export function applyHealing(hp: HitPoints, amount: number): HitPoints {
  return { ...hp, current: Math.max(hp.current, Math.min(hp.max, Math.max(0, hp.current) + amount)) };
}

/** 5e: temporary hit points don't stack, the higher value is kept. */
export function grantTempHp(hp: HitPoints, amount: number): HitPoints {
  return { ...hp, temp: Math.max(hp.temp, amount) };
}

/**
 * `base N` with the lowest free number, so a group reads Goblin 1, Goblin 2 …; DMs who don't want players to
 * count a group rename enemies in the player window instead. `numberAlways` false keeps the plain name while it
 * is free and then counts from 2, the plain name being the first.
 */
export function uniqueName(base: string, taken: readonly string[], numberAlways = true): string {
  const names = new Set(taken);
  let number = numberAlways ? 1 : 2;
  while (names.has(`${base} ${number}`)) {
    number += 1;
  }
  return !numberAlways && !names.has(base) ? base : `${base} ${number}`;
}

/** A rolled creature never starts with less than 1 hit point, even with negative Con modifiers. */
export function rollHitPoints(formula: string, rng?: Rng): number {
  return Math.max(1, rollDice(formula, { rng }).total);
}

export interface SpawnOptions {
  hpMode: HpMode;
  side: Side;
  /** Names already used in the encounter. */
  takenNames: readonly string[];
  rng?: Rng;
}

export function spawnCombatant(creature: Creature, ref: DocRef, options: SpawnOptions): Combatant {
  const { formula, average } = creature.hitPoints;
  const hp = options.hpMode === 'rolled' && formula.trim() !== '' ? rollHitPoints(formula, options.rng) : average;
  return {
    id: newId(),
    creature: ref,
    // Monsters come in groups and need telling apart; player characters don't.
    name: uniqueName(creature.name, options.takenNames, creature.kind !== 'player'),
    side: options.side,
    size: creature.size,
    armorClass: creature.armorClass,
    hp: { current: hp, max: hp, temp: 0 },
    initiative: null,
    conditions: [],
    position: null,
    facingDeg: 0,
    senses: { ...creature.senses },
    visionSource: options.side === 'player',
    hiddenFromPlayers: false,
    // Pictures come from the creature, looked up live (`combatantToken`); a
    // token here would override them and miss their later changes.
    token: null,
    notes: '',
    ...freshCombatState(creature.level),
  };
}

export interface PcOptions {
  name: string;
  armorClass: number;
  maxHp: number;
  senses: Senses;
  visionSource: boolean;
  /** Character level; unknown when absent. */
  level?: number;
  /** Token picture, e.g. from the picture library. */
  token?: AssetRef | null;
}

/** Player character entered at the table without a library creature. */
export function createPc(options: PcOptions): Combatant {
  return {
    id: newId(),
    creature: null,
    name: options.name,
    side: 'player',
    size: 'medium',
    armorClass: options.armorClass,
    hp: { current: options.maxHp, max: options.maxHp, temp: 0 },
    initiative: null,
    conditions: [],
    position: null,
    facingDeg: 0,
    senses: options.senses,
    visionSource: options.visionSource,
    hiddenFromPlayers: false,
    token: options.token ?? null,
    notes: '',
    ...freshCombatState(options.level ?? null),
  };
}

/** Where a party member's combatant stands, kept between encounters. */
export function sessionOf(c: Combatant): CharacterSession {
  return {
    hp: c.hp.current,
    tempHp: c.hp.temp,
    slotsUsed: { ...c.resources.slotsUsed },
    deathSaves: { ...c.deathSaves },
  };
}

/** A fresh combatant as `session` left it; a maximum lowered since caps the hit points. */
export function withSession(c: Combatant, session: CharacterSession): Combatant {
  return {
    ...c,
    hp: { ...c.hp, current: Math.min(session.hp, c.hp.max), temp: session.tempHp },
    deathSaves: { ...session.deathSaves },
    resources: { ...c.resources, slotsUsed: { ...session.slotsUsed } },
  };
}

export interface JoiningMember {
  member: PartyMember;
  creature: Creature;
  /** Where the last encounter left the character; null or absent: rested, full hit points. */
  session?: CharacterSession | null;
}

/** 5e long rest: full hit points, no temporary ones, every spell slot back, death saves cleared. */
export function longRest(c: Combatant): void {
  c.hp.current = c.hp.max;
  c.hp.temp = 0;
  c.resources.slotsUsed = {};
  c.deathSaves = freshDeathSaves();
}

/** Hit dice still spent after a long rest: 5e gives back half the level, at least one; all without a level. */
export function hitDiceAfterLongRest(used: number, level: number | null): number {
  return level === null ? 0 : Math.max(0, used - Math.max(1, Math.floor(level / 2)));
}

/**
 * Adds the party members that are not in the encounter yet as player characters and vision sources, each as
 * its session state left it; returns the names they got. Each takes its member's id (see
 * `combatantSchema.partyMemberId`).
 */
export function addParty(encounter: Encounter, members: readonly JoiningMember[]): string[] {
  const present = new Set(encounter.combatants.map((c) => c.id));
  const names: string[] = [];
  for (const { member, creature, session } of members.filter((m) => !present.has(m.member.id))) {
    const takenNames = encounter.combatants.map((c) => c.name);
    const spawned = spawnCombatant(creature, member.creature, { hpMode: 'average', side: 'player', takenNames });
    const joined: Combatant = { ...spawned, id: member.id, partyMemberId: member.id, visionSource: true };
    encounter.combatants.push(session ? withSession(joined, session) : joined);
    names.push(spawned.name);
  }
  return names;
}

export function rollInitiative(dexScore: number, rng?: Rng): DiceRoll {
  return rollDice(`1d20${formatModifier(abilityModifier(dexScore))}`, { rng });
}

/**
 * Groups of identical monsters (same library creature and side) that share one initiative roll, in order of
 * first appearance; player characters and creatures without library entry stay alone.
 */
export function identicalGroups<C extends Combatant>(combatants: readonly C[]): C[][] {
  const groups = new Map<string, C[]>();
  combatants.forEach((c) => {
    const key = c.side !== 'player' && c.creature ? `${c.creature.area}:${c.creature.id}:${c.side}` : `id:${c.id}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  });
  return [...groups.values()];
}

/**
 * Characters whose player the DM asked to roll their own initiative and who have none yet, in turn order; an
 * initiative the DM typed meanwhile ends the asking too.
 */
export function missingInitiative(encounter: Pick<Encounter, 'combatants' | 'initiativeAsked'>): Combatant[] {
  return encounter.combatants.filter((c) => c.initiative === null && encounter.initiativeAsked.includes(c.id));
}

/** Highest initiative first, unrolled last; ties go to the higher Dexterity, then keep their current order. */
export function orderByInitiative<C extends Combatant>(combatants: readonly C[], dexOf: (c: C) => number): C[] {
  const rank = (c: C) => c.initiative ?? -Infinity;
  return [...combatants].sort((a, b) => rank(b) - rank(a) || dexOf(b) - dexOf(a));
}

/** Combatant whose turn it is; null before the first round starts. */
export function currentCombatant(encounter: Pick<Encounter, 'combatants' | 'round' | 'turnIndex'>): Combatant | null {
  return encounter.round > 0 ? (encounter.combatants[encounter.turnIndex] ?? null) : null;
}

/** Applies a new combatant order while the same combatant keeps the turn. */
function reorder(encounter: Encounter, order: Combatant[]): void {
  const currentId = encounter.combatants[encounter.turnIndex]?.id;
  encounter.combatants = order;
  encounter.turnIndex = Math.max(
    0,
    order.findIndex((c) => c.id === currentId),
  );
}

export function sortByInitiative(encounter: Encounter, dexOf: (c: Combatant) => number): void {
  reorder(encounter, orderByInitiative(encounter.combatants, dexOf));
}

/** Drag-and-drop in the tracker: moves the combatant at `from` to index `to`. */
export function moveCombatant(encounter: Encounter, from: number, to: number): void {
  const order = [...encounter.combatants];
  const [moved] = order.splice(from, 1);
  if (moved) {
    order.splice(to, 0, moved);
    reorder(encounter, order);
  }
}

/**
 * The next combatant in order takes over when the current one is removed, after the last a new round's first;
 * its start of turn is `removeFromFight`'s.
 */
export function removeCombatant(encounter: Encounter, id: string): void {
  const index = encounter.combatants.findIndex((c) => c.id === id);
  if (index >= 0) {
    const current = currentCombatant(encounter)?.id;
    encounter.combatants.splice(index, 1);
    if (current === id && index === encounter.combatants.length && index > 0) {
      encounter.round += 1;
      encounter.turnIndex = 0;
    } else {
      const shift = index < encounter.turnIndex ? 1 : 0;
      const last = Math.max(0, encounter.combatants.length - 1);
      encounter.turnIndex = Math.min(last, encounter.turnIndex - shift);
    }
    if (current === id) markTurnStart(encounter);
  }
}

/** Remembers where the combatant whose turn it now is stands, for "moved this turn". */
function markTurnStart(encounter: Encounter): void {
  const position = currentCombatant(encounter)?.position;
  encounter.turnStart = position ? { ...position } : null;
}

/** Starts round 1 on the first call; wraps to the top of the order with a new round. */
export function nextTurn(encounter: Encounter): void {
  const count = encounter.combatants.length;
  if (count > 0 && encounter.round === 0) {
    encounter.round = 1;
    encounter.turnIndex = 0;
  } else if (count > 0 && encounter.turnIndex + 1 >= count) {
    encounter.round += 1;
    encounter.turnIndex = 0;
  } else if (count > 0) {
    encounter.turnIndex += 1;
  }
  markTurnStart(encounter);
}

/** Steps back, into the previous round when needed; never before the first turn of round 1. */
export function previousTurn(encounter: Encounter): void {
  if (encounter.turnIndex > 0) {
    encounter.turnIndex -= 1;
  } else if (encounter.round > 1) {
    encounter.round -= 1;
    encounter.turnIndex = Math.max(0, encounter.combatants.length - 1);
  }
  markTurnStart(encounter);
}

/**
 * Movement spent between where the current combatant began its turn and where it stands now, squares of
 * `difficult` terrain on the straight way counting double; null outside combat or when either place is
 * unknown.
 */
export function movedThisTurn(
  encounter: Pick<Encounter, 'combatants' | 'round' | 'turnIndex' | 'turnStart'>,
  grid: Grid,
  rule: Settings['diagonalRule'],
  difficult: SquareSet = NO_SQUARES,
): MoveCost | null {
  const mover = currentCombatant(encounter);
  const start = encounter.turnStart;
  return mover?.position && start ? moveCostFt(start, mover.position, mover.size, grid, rule, difficult) : null;
}

/** `detail` holds the dice behind `text`; entries without it keep the old shape. */
export function addLog(encounter: Encounter, kind: LogEntry['kind'], text: string, detail?: string): void {
  encounter.log.push({ id: newId(), at: nowIso(), kind, text, ...(detail ? { detail } : {}) });
}

export function describeRoll(roll: DiceRoll): string {
  return `${roll.total} (${roll.detail})`;
}

export interface DamageResult {
  type: DamageType;
  total: number;
  roll: DiceRoll;
  /** Second roll of the dice on a critical hit; its flat bonus does not count. */
  crit: DiceRoll | null;
}

export interface AttackResult {
  toHit: DiceRoll;
  critical: boolean;
  damage: DamageResult[];
  /** Log line: the attacker's name, then `describeAttack`. */
  text: string;
}

/** A critical hit rolls the damage dice twice; flat bonuses count once. */
function rollDamage(formula: string, type: DamageType, critical: boolean, rng?: Rng): DamageResult {
  const roll = rollDice(formula, { rng });
  const crit = critical ? rollDice(formula, { rng }) : null;
  const total = roll.total + (crit ? crit.total - crit.flat : 0);
  return { type, total, roll, crit };
}

/** `1d6 [2, 5]` per dice group plus the flat bonus: `1d6 [2] + 1d4 [3] - 1`. */
function describeSum(dice: string[], flat: number): string {
  const head = dice.join(' + ');
  const tail = flat === 0 ? '' : head === '' ? String(flat) : `${flat < 0 ? ' - ' : ' + '}${Math.abs(flat)}`;
  return head + tail || '0';
}

function describeDiceGroups(roll: DiceRoll): string[] {
  return roll.terms.map((t) => `${t.count}d${t.sides} [${t.results.join(', ')}]`);
}

/** `d20 14`, with advantage or disadvantage `d20 14 (6)`: the dropped die in parentheses. */
function describeD20(toHit: DiceRoll): string {
  const results = toHit.terms[0]?.results ?? [];
  const kept = toHit.terms[0]?.kept[0] ?? 0;
  const dropped = results.length === 2 ? ` (${results[results.indexOf(kept) === 0 ? 1 : 0]})` : '';
  return `d20 ${kept}${dropped}`;
}

/**
 * Attack roll with its dice, e.g. `Scimitar: hit 17 = d20 14 + 3 · dmg 5 slashing = 1d6 [2] + 3`; a critical
 * hit reads `CRIT hit` and lists the extra dice as `crit 1d6 [4]`, a natural 1 reads `NAT 1 hit`.
 */
export function describeAttack(action: string, result: Omit<AttackResult, 'text'>): string {
  const natural = result.toHit.terms[0]?.kept[0];
  const mark = result.critical ? 'CRIT ' : natural === 1 ? 'NAT 1 ' : '';
  const hit = `${mark}hit ${result.toHit.total} = ${describeSum([describeD20(result.toHit)], result.toHit.flat)}`;
  const damage = result.damage.map((d) => {
    const crit = d.crit ? describeDiceGroups(d.crit).map((g) => `crit ${g}`) : [];
    return `${d.total} ${d.type} = ${describeSum([...describeDiceGroups(d.roll), ...crit], d.roll.flat)}`;
  });
  return `${action}: ${hit}${damage.length > 0 ? ` · dmg ${damage.join(' · ')}` : ''}`;
}

export function rollAttack(
  attacker: string,
  action: string,
  attack: AttackRoll,
  mode: RollMode,
  rng?: Rng,
): AttackResult {
  const toHit = rollDice(`1d20${formatModifier(attack.toHit)}`, { rng, mode });
  const critical = toHit.terms[0]?.kept[0] === 20;
  const damage = attack.damage.map((d) => rollDamage(d.formula, d.type, critical, rng));
  return { toHit, critical, damage, text: `${attacker} · ${describeAttack(action, { toHit, critical, damage })}` };
}
