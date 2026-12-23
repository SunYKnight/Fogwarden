import type { Encounter, MapPoint, MarkerTemplate, Region } from '@/core/model';
import { countOf } from '@/core/plural';
import { regionsFromArea } from '@/core/rules/areaEffects';
import {
  areaFromTemplate,
  endArea,
  placeArea,
  templateLifetime,
  type AreaLifetime,
  type AreaSource,
} from '@/state/areaLifetime';
import { useAppStore } from '@/state/appStore';
import { addLog, currentCombatant } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import {
  DEFAULT_AREA_OPTIONS,
  FROM_AUTO,
  FROM_COMBATANT,
  FROM_ITEM,
  useEncounterUi,
  type AreaOptions,
} from './encounterUiStore';

/**
 * Placing and removing the two kinds of areas: those cast or thrown during play, which belong to the
 * encounter and end, and those that are part of the place, which are regions of the map.
 */

/** Lifetime the picker's choice gives an area of `template`; never asked for areas that go into the map. */
export function chosenLifetime(options: AreaOptions, template: MarkerTemplate): AreaLifetime {
  const longest = template.durationRounds;
  const chosen: Record<AreaOptions['lasts'], AreaLifetime> = {
    template: templateLifetime(template),
    map: { kind: 'until-removed' },
    rounds: { kind: 'rounds', rounds: Math.max(1, Math.round(options.rounds)) },
    concentration: { kind: 'concentration', ...(longest === undefined ? {} : { rounds: longest }) },
    'until-removed': { kind: 'until-removed' },
  };
  return chosen[options.lasts];
}

/**
 * Source the picker's choice names. Left alone it is the creature the DM has selected, else the one whose
 * turn it is: whoever casts or throws is usually one of them.
 */
export function chosenSource(options: AreaOptions, encounter: Encounter, selectedId: string | null): AreaSource {
  const auto = encounter.combatants.find((c) => c.id === selectedId) ?? currentCombatant(encounter);
  const picked = options.from.startsWith(FROM_COMBATANT)
    ? encounter.combatants.find((c) => c.id === options.from.slice(FROM_COMBATANT.length))
    : options.from === FROM_AUTO
      ? auto
      : undefined;
  return picked
    ? { kind: 'combatant', id: picked.id }
    : options.from === FROM_ITEM && options.item.trim() !== ''
      ? { kind: 'text', text: options.item }
      : { kind: 'none' };
}

/**
 * What the next click places, for the hint line: `from Elara, concentration · 600 rounds`, `until removed`
 * or `part of the map`. It names the source the picker took by itself, so a wrong guess shows before the click.
 */
export function placementNote(template: MarkerTemplate): string {
  const { encounter, selectedCombatantId } = useEncounterStore.getState();
  const { areaOptions } = useEncounterUi.getState();
  let note = 'part of the map';
  if (encounter && areaOptions.lasts !== 'map') {
    const lifetime = chosenLifetime(areaOptions, template);
    const source = chosenSource(areaOptions, encounter, selectedCombatantId);
    const caster = source.kind === 'combatant' ? encounter.combatants.find((c) => c.id === source.id) : undefined;
    const from = caster?.name ?? (source.kind === 'text' ? source.text : '');
    const rounds = lifetime.kind === 'until-removed' || lifetime.rounds === undefined ? null : lifetime.rounds;
    const parts = [
      lifetime.kind === 'concentration' && caster ? 'concentration' : '',
      rounds === null ? '' : countOf(rounds, 'round'),
    ].filter((p) => p !== '');
    note = `${from === '' ? '' : `from ${from}, `}${parts.length > 0 ? parts.join(' · ') : 'until removed'}`;
  }
  return note;
}

function logMapChange(text: string): void {
  useEncounterStore.getState().update((d) => addLog(d, 'note', text));
  useAppStore.getState().notify(text);
}

/** Puts the area of `template` at `place`: into the map when the picker says always, else into the encounter. */
export function placeTemplate(
  template: MarkerTemplate,
  place: { origin: MapPoint; directionDeg: number; custom: boolean },
): void {
  const store = useEncounterStore.getState();
  const { areaOptions } = useEncounterUi.getState();
  const { encounter, map } = store;
  if (encounter && map && areaOptions.lasts === 'map') {
    const area = { ...template, label: template.name, origin: place.origin, directionDeg: place.directionDeg };
    const regions = regionsFromArea(area, map.grid);
    store.updateMap((d) => void d.regions.push(...regions), `Add ${template.name} to the map`);
    logMapChange(`${template.name} added to the map`);
    useEncounterUi.setState({ areaOptions: DEFAULT_AREA_OPTIONS, inspectorTab: 'areas' });
  } else if (encounter) {
    const lifetime = chosenLifetime(areaOptions, template);
    const source = chosenSource(areaOptions, encounter, store.selectedCombatantId);
    const marker = areaFromTemplate(encounter, template, place, lifetime, source);
    store.update((d) => void placeArea(d, marker), `Place ${template.name}`);
    // An area with a saving throw lists who is inside, ready for saves and
    // damage; fog and the like just show in the list.
    const targets = marker.save ? { areaTargetsId: marker.id } : {};
    useEncounterUi.setState({ areaOptions: DEFAULT_AREA_OPTIONS, inspectorTab: 'areas', ...targets });
  }
}

/** Ends a cast or thrown area by hand. */
export function endAreaById(id: string): void {
  const label = useEncounterStore.getState().encounter?.markers.find((m) => m.id === id)?.label ?? 'area';
  useEncounterStore.getState().update((d) => endArea(d, id), `Remove ${label}`);
}

/** Changes a region of the map from Play; the map document is saved with it. */
export function patchMapRegion(id: string, label: string, patch: Partial<Region>): void {
  useEncounterStore.getState().updateMap((d) => {
    const region = d.regions.find((r) => r.id === id);
    if (region) Object.assign(region, patch);
  }, label);
}

export function removeMapRegion(region: Region): void {
  useEncounterStore
    .getState()
    .updateMap((d) => void (d.regions = d.regions.filter((r) => r.id !== region.id)), `Remove ${region.name}`);
  logMapChange(`${region.name} removed from the map`);
}
