import type { OpeningState } from '@/core/model';
import { useEncounterStore } from '@/state/encounterStore';
import { openContextMenu, type MenuItem } from '../kit';
import { useEncounterUi } from './encounterUiStore';
import { fixedLights, lightLit, lightName, openingName, openingState, setLights, setOpeningState } from './mapSwitches';

const OPENING_ITEMS: { state: OpeningState; label: string; icon: MenuItem['icon'] }[] = [
  { state: 'open', label: 'Open', icon: 'door' },
  { state: 'closed', label: 'Close', icon: 'door' },
  { state: 'locked', label: 'Lock', icon: 'lock' },
];

const showSwitches = () => useEncounterUi.setState({ inspectorTab: 'areas' });

/** Context menu of a fixed light on the map: light it or put it out, alone or with all the others. */
export function openLightMenu(id: string, x: number, y: number): void {
  const { encounter, map } = useEncounterStore.getState();
  const light = map?.lights.find((l) => l.id === id);
  if (encounter && map && light) {
    const lit = lightLit(encounter, light);
    const all = fixedLights(map).map((l) => l.id);
    openContextMenu(x, y, [
      { label: `${lit ? 'Put out' : 'Light'} ${lightName(light)}`, icon: 'light', run: () => setLights([id], !lit) },
      { label: 'Put out all lights', run: () => setLights(all, false) },
      { label: 'Light all lights', run: () => setLights(all, true) },
      { label: 'All lights and doors…', icon: 'list', run: showSwitches },
    ]);
  }
}

/** Context menu of a door or window on the map: every state it can take, the current one ticked. */
export function openOpeningMenu(id: string, x: number, y: number): void {
  const { encounter, map } = useEncounterStore.getState();
  const opening = map?.openings.find((o) => o.id === id);
  if (encounter && opening) {
    const state = openingState(encounter, opening);
    openContextMenu(x, y, [
      ...OPENING_ITEMS.map((item) => ({
        label: `${item.label} ${openingName(opening).toLowerCase()}`,
        icon: item.state === state ? ('check' as const) : item.icon,
        disabled: item.state === state,
        run: () => setOpeningState(id, item.state),
      })),
      { label: 'All lights and doors…', icon: 'list', run: showSwitches },
    ]);
  }
}
