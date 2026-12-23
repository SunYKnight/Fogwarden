import type { BattleMap, Encounter, MapLight, Opening, OpeningState } from '@/core/model';
import { addLog } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';

/**
 * What the DM switches on the map during play: fixed lights and doors. The states live in the encounter
 * (`lightStates`, `openingStates`), so the map document stays as drawn and every change is one undo step.
 */

const OPENING_VERB: Record<OpeningState, string> = { open: 'opened', closed: 'closed', locked: 'locked' };

/** Lights that stand in the map; torches following a token are switched on the token. */
export function fixedLights(map: BattleMap): MapLight[] {
  return map.lights.filter((l) => l.attachedTo === null);
}

export function lightName(light: MapLight): string {
  return light.name.trim() === '' ? 'Light' : light.name;
}

export function lightLit(encounter: Pick<Encounter, 'lightStates'>, light: MapLight): boolean {
  return encounter.lightStates[light.id] ?? light.enabled;
}

export function openingName(opening: Opening): string {
  return `${opening.secret ? 'Secret ' : ''}${opening.kind}`;
}

export function openingState(encounter: Pick<Encounter, 'openingStates'>, opening: Opening): OpeningState {
  return encounter.openingStates[opening.id] ?? opening.state;
}

/** Lights or puts out the fixed lights `ids`; those already as asked stay untouched. */
export function setLights(ids: readonly string[], lit: boolean): void {
  const { encounter, map, update } = useEncounterStore.getState();
  const lights = map && encounter ? fixedLights(map).filter((l) => ids.includes(l.id)) : [];
  const changing = encounter ? lights.filter((l) => lightLit(encounter, l) !== lit) : [];
  const what = changing.length === 1 ? lightName(changing[0]!) : `${changing.length} lights`;
  if (changing.length > 0) {
    update(
      (d) => {
        changing.forEach((l) => void (d.lightStates[l.id] = lit));
        addLog(d, 'note', `${what} ${lit ? 'lit' : 'put out'}`);
      },
      `${lit ? 'Light' : 'Put out'} ${what}`,
    );
  }
}

export function toggleLight(id: string): void {
  const { encounter, map } = useEncounterStore.getState();
  const light = map?.lights.find((l) => l.id === id);
  if (encounter && light) setLights([id], !lightLit(encounter, light));
}

/** Opens, closes or locks a door or window. */
export function setOpeningState(id: string, next: OpeningState): void {
  const { encounter, map, update } = useEncounterStore.getState();
  const opening = map?.openings.find((o) => o.id === id);
  if (encounter && opening && openingState(encounter, opening) !== next) {
    update((d) => {
      d.openingStates[id] = next;
      addLog(d, 'note', `${opening.kind} ${OPENING_VERB[next]}`);
    }, `${opening.kind} ${OPENING_VERB[next]}`);
  }
}
