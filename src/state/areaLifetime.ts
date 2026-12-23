import { original, type Draft } from 'immer';
import {
  newId,
  type AreaExpiry,
  type AreaMarker,
  type Combatant,
  type Encounter,
  type MapPoint,
  type MarkerTemplate,
} from '@/core/model';
import { countOf } from '@/core/plural';
import { addLog, currentCombatant } from './encounterActions';

/**
 * Lifetime of the areas cast or thrown during play (`encounter.markers`): who made them, how long they last
 * and what ends them. Functions taking an `Encounter` mutate it, so they work on immer drafts. Effects that
 * are part of the place are map regions and have no lifetime.
 */

/** How long an area lasts once placed; a concentration area may also have a longest duration. */
export type AreaLifetime =
  { kind: 'until-removed' } | { kind: 'rounds'; rounds: number } | { kind: 'concentration'; rounds?: number };

/** Who cast or threw an area: a combatant, something named in words (an item, a trap), or nobody. */
export type AreaSource = { kind: 'combatant'; id: string } | { kind: 'text'; text: string } | { kind: 'none' };

/** What a template says about its lifetime. */
export function templateLifetime(template: Pick<MarkerTemplate, 'durationRounds' | 'concentration'>): AreaLifetime {
  const rounds = template.durationRounds;
  return template.concentration
    ? { kind: 'concentration', ...(rounds === undefined ? {} : { rounds }) }
    : rounds === undefined
      ? { kind: 'until-removed' }
      : { kind: 'rounds', rounds };
}

/**
 * Turn boundary `rounds` from now: the start of the current combatant's turn that many rounds on. Before
 * combat the count starts with the first combatant's first turn; undefined while nobody is in the encounter,
 * as no turn ever comes round then.
 */
export function areaExpiry(encounter: Encounter, rounds: number): AreaExpiry | undefined {
  const anchor = currentCombatant(encounter) ?? encounter.combatants[0];
  return anchor ? { round: Math.max(1, encounter.round) + rounds, turnOf: anchor.id, at: 'start' } : undefined;
}

/** Where the fight stands: what a duration counts from. */
type TurnOrder = Pick<Encounter, 'combatants' | 'round' | 'turnIndex'>;

/** Rounds until `expires`, a begun round counting as whole; 0 once it is due. */
export function roundsLeft(encounter: TurnOrder, expires: AreaExpiry): number {
  const index = encounter.combatants.findIndex((c) => c.id === expires.turnOf);
  // Its turn is still to come this round: that part of a round is left too.
  const later = encounter.round > 0 && index > encounter.turnIndex ? 1 : 0;
  return Math.max(0, expires.round - Math.max(1, encounter.round) + later);
}

/** The combatant an area comes from, while it is in the encounter. */
export function areaSource(encounter: Pick<Encounter, 'combatants'>, marker: AreaMarker): Combatant | undefined {
  return marker.sourceCombatantId === undefined
    ? undefined
    : encounter.combatants.find((c) => c.id === marker.sourceCombatantId);
}

/** Name of an area's source: the combatant, else the words the DM gave; empty for none. */
export function areaSourceName(encounter: Pick<Encounter, 'combatants'>, marker: AreaMarker): string {
  return areaSource(encounter, marker)?.name ?? marker.sourceText ?? '';
}

/** `concentration · 8 rounds left`, `8 rounds left`, `concentration` or `until removed`. */
export function describeAreaLife(encounter: TurnOrder, marker: AreaMarker): string {
  const rounds = marker.expires ? `${countOf(roundsLeft(encounter, marker.expires), 'round')} left` : '';
  const parts = [marker.concentration ? 'concentration' : '', rounds].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(' · ') : 'until removed';
}

/** Areas `combatantId` is the source of. */
export function areasOf(encounter: Pick<Encounter, 'markers'>, combatantId: string): AreaMarker[] {
  return encounter.markers.filter((m) => m.sourceCombatantId === combatantId);
}

export interface AreaPlace {
  origin: MapPoint;
  directionDeg: number;
  /** Set for areas made up at the table, which no library template stands behind. */
  custom?: boolean;
}

/**
 * The area `template` gives at `place`. A concentration area needs a combatant to hold it; from an item or
 * from nobody it keeps only its duration.
 */
export function areaFromTemplate(
  encounter: Encounter,
  template: MarkerTemplate,
  place: AreaPlace,
  lifetime: AreaLifetime,
  source: AreaSource,
): AreaMarker {
  const held = lifetime.kind === 'concentration' && source.kind === 'combatant';
  const rounds = lifetime.kind === 'until-removed' ? undefined : lifetime.rounds;
  const expires = rounds === undefined ? undefined : areaExpiry(encounter, rounds);
  return {
    id: newId(),
    templateId: place.custom ? null : template.id,
    label: template.name,
    shape: template.shape,
    sizeFt: template.sizeFt,
    widthFt: template.widthFt,
    heightFt: template.heightFt,
    origin: place.origin,
    directionDeg: place.directionDeg,
    color: template.color,
    opacity: template.opacity,
    visibleToPlayers: true,
    ...(template.save && { save: template.save }),
    ...(template.effect && { effect: template.effect }),
    ...(source.kind === 'combatant' && { sourceCombatantId: source.id }),
    ...(source.kind === 'text' && source.text.trim() !== '' && { sourceText: source.text.trim() }),
    ...(expires && { expires }),
    ...(held && { concentration: true }),
  };
}

/** Takes the area off the map; the last area a caster concentrated on ends its concentration with it. */
function dropArea(encounter: Encounter, marker: AreaMarker, concentrationOver: boolean): void {
  encounter.markers = encounter.markers.filter((m) => m.id !== marker.id);
  const caster = marker.concentration ? areaSource(encounter, marker) : undefined;
  const holdsMore = encounter.markers.some((m) => m.concentration && m.sourceCombatantId === caster?.id);
  if (concentrationOver && caster?.concentrating && !holdsMore) {
    caster.concentrating = false;
    addLog(encounter, 'note', `${caster.name} stops concentrating`);
  }
}

/**
 * Puts a new area on the map. Concentrating on it starts the caster's concentration and ends the areas the
 * caster concentrated on before (5e: one at a time). Returns the log line.
 */
export function placeArea(encounter: Encounter, marker: AreaMarker): string {
  const caster = marker.concentration ? areaSource(encounter, marker) : undefined;
  if (caster) {
    encounter.markers
      .filter((m) => m.concentration && m.sourceCombatantId === caster.id)
      .forEach((m) => {
        dropArea(encounter, m, false);
        addLog(encounter, 'note', `${m.label} ended: ${caster.name} concentrates on ${marker.label}`);
      });
    caster.concentrating = true;
  }
  encounter.markers.push(marker);
  const by = areaSourceName(encounter, marker);
  const life = marker.concentration || marker.expires ? ` (${describeAreaLife(encounter, marker)})` : '';
  const text = `${marker.label} placed${by === '' ? '' : ` by ${by}`}${life}`;
  addLog(encounter, 'note', text);
  return text;
}

/** The DM ends an area by hand, e.g. the caster dismisses it. */
export function endArea(encounter: Encounter, id: string): void {
  const marker = encounter.markers.find((m) => m.id === id);
  if (marker) {
    dropArea(encounter, marker, true);
    addLog(encounter, 'note', `${marker.label} removed`);
  }
}

/** Ends an area whose duration ran out. */
export function expireArea(encounter: Encounter, marker: AreaMarker): void {
  dropArea(encounter, marker, true);
  addLog(encounter, 'note', `${marker.label} ended (duration over)`);
}

/**
 * Changes how long a placed area lasts and who it comes from, from the Areas tab. `rounds` count from now;
 * null lasts until removed.
 */
export function setAreaLife(
  encounter: Encounter,
  id: string,
  life: { rounds: number | null; concentration: boolean; source: AreaSource },
): void {
  const marker = encounter.markers.find((m) => m.id === id);
  if (marker) {
    const { source } = life;
    const expires = life.rounds === null ? undefined : areaExpiry(encounter, life.rounds);
    delete marker.sourceCombatantId;
    delete marker.sourceText;
    delete marker.expires;
    delete marker.concentration;
    if (source.kind === 'combatant') marker.sourceCombatantId = source.id;
    if (source.kind === 'text' && source.text.trim() !== '') marker.sourceText = source.text.trim();
    if (expires) marker.expires = expires;
    const caster = life.concentration ? areaSource(encounter, marker) : undefined;
    if (caster) {
      marker.concentration = true;
      caster.concentrating = true;
    }
  }
}

/**
 * Keeps areas in step with their sources after any change of the encounter: an area held by concentration
 * ends when its caster stops concentrating (by choice, a failed save, 0 hit points) or leaves the encounter;
 * other areas of a combatant that left stay and keep its name in words.
 */
export function settleAreas(encounter: Draft<Encounter>): void {
  if (encounter.markers.some((m) => m.sourceCombatantId !== undefined)) {
    const before = original(encounter)?.combatants ?? [];
    for (const marker of [...encounter.markers]) {
      const id = marker.sourceCombatantId;
      const caster = encounter.combatants.find((c) => c.id === id);
      const name = caster?.name ?? before.find((c) => c.id === id)?.name ?? 'its caster';
      if (id !== undefined && marker.concentration && !caster?.concentrating) {
        dropArea(encounter, marker, false);
        const why = caster ? `${name} lost concentration` : `${name} left the encounter`;
        addLog(encounter, 'note', `${marker.label} ended (${why})`);
      } else if (id !== undefined && !caster) {
        delete marker.sourceCombatantId;
        marker.sourceText = name;
      }
    }
  }
}
