import type {
  Ability,
  AreaEffect,
  AreaMarker,
  BattleMap,
  Combatant,
  Creature,
  DamageType,
  Grid,
  Region,
} from '../model';
import { newId } from '../model/common';
import { abilityModifier } from './abilities';
import { polygonSquares } from './movement';
import { footprintCells } from './space';
import { areaCells, areaOutline, type PlacedArea } from './templates';

/**
 * Placed combatants with at least one footprint square inside the area (DMG grid rule), whatever they or the
 * players can see.
 */
export function combatantsInArea<C extends Pick<Combatant, 'position' | 'size'>>(
  area: PlacedArea,
  grid: Grid,
  combatants: readonly C[],
): C[] {
  const inside = new Set(areaCells(area, grid).map((c) => `${c.col},${c.row}`));
  return combatants.filter(
    (c) => c.position && footprintCells(c.position, c.size, grid).some((f) => inside.has(`${f.col},${f.row}`)),
  );
}

/** Proficient saves from the stat block, else the ability modifier; ad-hoc combatants roll flat. */
export function saveBonus(creature: Creature | null, ability: Ability): number {
  return creature ? (creature.savingThrows[ability] ?? abilityModifier(creature.abilities[ability])) : 0;
}

export type DamageResponse = 'normal' | 'resistant' | 'immune' | 'vulnerable';

/**
 * How a creature takes damage of `type`. Only plain entries count: qualified ones such as "bludgeoning, piercing,
 * and slashing from nonmagical weapons" cover weapon attacks, never area effects.
 */
export function damageResponse(creature: Creature | null, type: DamageType): DamageResponse {
  const has = (list: readonly string[]) => list.includes(type);
  return !creature
    ? 'normal'
    : has(creature.damageImmunities)
      ? 'immune'
      : has(creature.damageResistances)
        ? 'resistant'
        : has(creature.damageVulnerabilities)
          ? 'vulnerable'
          : 'normal';
}

const RESPONSE_FACTOR: Record<DamageResponse, number> = { normal: 1, resistant: 0.5, immune: 0, vulnerable: 2 };

/** Damage a target takes from a rolled area: halved or nothing on a save, then resistances (PHB order). */
export function areaDamage(rolled: number, saved: boolean, halfOnSuccess: boolean, response: DamageResponse): number {
  const afterSave = saved ? (halfOnSuccess ? Math.floor(rolled / 2) : 0) : rolled;
  return Math.floor(afterSave * RESPONSE_FACTOR[response]);
}

/** The gameplay rules of a map region, in the terms of a placed area's effect; null for kinds without any. */
export function regionEffect(region: Pick<Region, 'kind' | 'light' | 'notes'>): AreaEffect | null {
  const base: AreaEffect = { sight: 'clear', light: null, difficultTerrain: false, note: region.notes };
  let effect: AreaEffect | null = null;
  switch (region.kind) {
    case 'obscured':
      effect = { ...base, sight: 'obscured' };
      break;
    case 'difficult':
      effect = { ...base, difficultTerrain: true };
      break;
    case 'light':
      effect = region.light === null ? null : { ...base, light: region.light };
      break;
    case 'water':
    case 'hazard':
    case 'note':
    case 'sound':
      break;
  }
  return effect;
}

export const STANDING_KINDS = ['obscured', 'magical-darkness', 'darkness', 'dim', 'difficult', 'hazard'] as const;
export type StandingKind = (typeof STANDING_KINDS)[number];

/** One rule that holds where a creature stands, with the area or region it comes from. */
export interface Standing {
  kind: StandingKind;
  /** Name of the placed area or map region. */
  source: string;
  /** The DM's rules reminder of that area; empty when it has none. */
  note: string;
}

function standingKinds(effect: AreaEffect): StandingKind[] {
  const light: StandingKind[] =
    effect.light === null || effect.light === 'bright' ? [] : [effect.light === 'dim' ? 'dim' : effect.light];
  return [
    ...(effect.sight === 'obscured' ? (['obscured'] as const) : []),
    ...light,
    ...(effect.difficultTerrain ? (['difficult'] as const) : []),
  ];
}

/**
 * Rules of the ground a placed combatant stands on, from placed areas and map regions alike: a square of its
 * space inside counts, as for area targets. Hazard regions are named so the DM remembers them. Each kind is
 * listed once, from the first area or region giving it.
 */
export function standingIn(
  combatant: Pick<Combatant, 'position' | 'size'>,
  map: Pick<BattleMap, 'grid' | 'regions'>,
  markers: readonly AreaMarker[],
): Standing[] {
  const { grid } = map;
  const space = combatant.position ? footprintCells(combatant.position, combatant.size, grid) : [];
  const stands = (cells: { col: number; row: number }[]) =>
    cells.some((c) => space.some((s) => s.col === c.col && s.row === c.row));
  const fromAreas = markers
    .filter((m) => m.effect !== undefined && space.length > 0 && stands(areaCells(m, grid)))
    .flatMap((m) => standingKinds(m.effect!).map((kind) => ({ kind, source: m.label, note: m.effect!.note })));
  const fromRegions = map.regions
    .filter((r) => space.length > 0 && stands(polygonSquares(r.polygon, grid)))
    .flatMap((r): Standing[] => {
      const effect = regionEffect(r);
      const kinds: StandingKind[] = effect ? standingKinds(effect) : r.kind === 'hazard' ? ['hazard'] : [];
      return kinds.map((kind) => ({ kind, source: r.name, note: r.notes }));
    });
  const all = [...fromAreas, ...fromRegions];
  return all.filter((s, i) => all.findIndex((o) => o.kind === s.kind) === i);
}

/** What `regionsFromArea` needs of a placed area or of a template about to be placed. */
export type AreaForMap = PlacedArea & { label: string; color: string; effect?: AreaEffect };

/**
 * The map regions that make an area part of the place: one per rule it carries (fog, light, difficult
 * terrain), as a region has one kind; an area without rules becomes a hazard region, which players see.
 */
export function regionsFromArea(area: AreaForMap, grid: Grid): Region[] {
  const { effect } = area;
  const kinds: Pick<Region, 'kind' | 'light'>[] = [
    ...(effect?.sight === 'obscured' ? [{ kind: 'obscured' as const, light: null }] : []),
    ...(effect && effect.light !== null ? [{ kind: 'light' as const, light: effect.light }] : []),
    ...(effect?.difficultTerrain ? [{ kind: 'difficult' as const, light: null }] : []),
  ];
  const polygon = areaOutline(area, grid);
  return (kinds.length > 0 ? kinds : [{ kind: 'hazard' as const, light: null }]).map((kind) => ({
    id: newId(),
    name: area.label,
    polygon,
    ...kind,
    color: area.color,
    hiddenFromPlayers: false,
    notes: effect?.note ?? '',
    sound: null,
  }));
}
