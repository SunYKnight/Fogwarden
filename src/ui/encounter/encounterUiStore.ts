import { create } from 'zustand';
import type { CreatureAction, MapPoint, MarkerTemplate } from '@/core/model';
import type { RollMode } from '@/core/rules/dice';
import type { CameraMode } from '@/render/CameraRig';
import type { HitTag } from '@/render/mapRenderContext';
import { useFogViewStore } from '@/render/fog/fogViewStore';
import type { ResolvedAttack } from './attacks';

export type EncounterTool = 'select' | 'measure';
export type InspectorTab = 'encounter' | 'table' | 'dice' | 'log' | 'chat' | 'areas' | 'requests';
export type DockTab = 'actions' | 'effects' | 'token' | 'stats' | 'notes';
export type HpChange = 'damage' | 'heal' | 'temp';

/**
 * How long the next area placed lasts: as its template says, always (saved into the map as part of the
 * place), for `rounds`, while its source concentrates, or until the DM removes it.
 */
export const AREA_LASTS = ['template', 'map', 'rounds', 'concentration', 'until-removed'] as const;
export type AreaLasts = (typeof AREA_LASTS)[number];

/** `from` of the area options: the selected, else the current creature. */
export const FROM_AUTO = 'auto';
export const FROM_ITEM = 'item';
export const FROM_NONE = 'none';
/** `from` of the area options for one combatant: this prefix, then its id. */
export const FROM_COMBATANT = 'c:';

export interface AreaOptions {
  lasts: AreaLasts;
  /** Used while `lasts` is `rounds`. */
  rounds: number;
  /** `FROM_AUTO`, `FROM_ITEM`, `FROM_NONE` or `FROM_COMBATANT` + id. */
  from: string;
  /** What the area comes from while `from` is `FROM_ITEM`, e.g. "Smoke bomb". */
  item: string;
}

export const DEFAULT_AREA_OPTIONS: AreaOptions = { lasts: 'template', rounds: 10, from: FROM_AUTO, item: '' };

/** Transient interaction state of the encounter page; nothing here is saved. */
interface EncounterUiState {
  tool: EncounterTool;
  camera: CameraMode;
  /** Advantage mode used by the dice roller and attack buttons. */
  rollMode: RollMode;
  /** Last pointer position on the map while placing something. */
  pointer: MapPoint | null;
  /** Token, door or fixed light under the pointer; it glows and the cursor turns into a hand. */
  hover: HitTag | null;
  drag: { combatantId: string; from: MapPoint; to: MapPoint } | null;
  /** Combatant waiting for a click on the map. */
  placingId: string | null;
  /** Placing continues with the next unplaced combatant after each click. */
  placingAll: boolean;
  measure: { from: MapPoint; to: MapPoint; active: boolean } | null;
  /** Area marker being placed: origin set by the first click, aimed at the pointer. */
  placement: { template: MarkerTemplate; origin: MapPoint | null; custom: boolean } | null;
  inspectorTab: InspectorTab;
  /** Tab of the creature dock; it stays when another creature is shown. */
  dockTab: DockTab;
  /** Creature dock reduced to one line, giving the map more height. */
  dockCollapsed: boolean;
  fogMenuOpen: boolean;
  addDialogOpen: boolean;
  /** Damage or heal amount asked for from the token context menu. */
  hpPrompt: { combatantId: string; change: HpChange } | null;
  /** Concentration saves owed after damage, oldest first. */
  concentrationChecks: { combatantId: string; dc: number }[];
  endCombatOpen: boolean;
  mapDialogOpen: boolean;
  /** Placed area whose targets the Areas tab lists. */
  areaTargetsId: string | null;
  /** Lifetime and source of the next area placed; back to the defaults after each placement. */
  areaOptions: AreaOptions;
  /** Attack button pressed: the next token or initiative row clicked is its target. */
  targeting: { attackerId: string; attack: CreatureAction } | null;
  /** Last attack rolled against a picked target, shown in the attacker's dock until dealt with. */
  attackResult: ResolvedAttack | null;
  /** Combatants picked with Shift+click; a group while it holds the selected one and another. */
  groupIds: string[];
  /** Roll initiative once per kind of monster, so identical ones act together. */
  groupInitiative: boolean;
  /** Digits typed on the map for the selected creature, waiting for Enter, - or +. */
  quickAmount: string;
}

export const useEncounterUi = create<EncounterUiState>(() => ({
  tool: 'select',
  camera: 'top',
  rollMode: 'normal',
  pointer: null,
  hover: null,
  drag: null,
  placingId: null,
  placingAll: false,
  measure: null,
  placement: null,
  inspectorTab: 'encounter',
  dockTab: 'actions',
  dockCollapsed: false,
  fogMenuOpen: false,
  addDialogOpen: false,
  hpPrompt: null,
  concentrationChecks: [],
  endCombatOpen: false,
  mapDialogOpen: false,
  areaTargetsId: null,
  areaOptions: DEFAULT_AREA_OPTIONS,
  targeting: null,
  attackResult: null,
  groupIds: [],
  groupInitiative: false,
  quickAmount: '',
}));

/** Drops whatever is being placed, dragged, measured or targeted; true when something was. */
export function cancelInteraction(): boolean {
  const { drag, placingId, measure, placement, targeting } = useEncounterUi.getState();
  const busy = drag !== null || placingId !== null || measure !== null || placement !== null || targeting !== null;
  useEncounterUi.setState({
    pointer: null,
    drag: null,
    placingId: null,
    placingAll: false,
    measure: null,
    placement: null,
    targeting: null,
  });
  return busy;
}

/**
 * The Shift+click group, empty unless it holds `selectedId` and someone else: selecting a creature outside it
 * any other way ends the group without every caller having to clear it.
 */
export function activeGroup(groupIds: readonly string[], selectedId: string | null): readonly string[] {
  return groupIds.length > 1 && selectedId !== null && groupIds.includes(selectedId) ? groupIds : [];
}

/** Arms token placement; `all` continues with the next unplaced combatant after each click. */
export function startPlacing(combatantId: string, all: boolean): void {
  useFogViewStore.getState().setBrush('off');
  useEncounterUi.setState({
    placingId: combatantId,
    placingAll: all,
    placement: null,
    measure: null,
    targeting: null,
    tool: 'select',
  });
}

/** Waits for the target of `attack` by `attackerId`: the next token or initiative row clicked. */
export function startTargeting(attackerId: string, attack: CreatureAction): void {
  useFogViewStore.getState().setBrush('off');
  useEncounterUi.setState({
    targeting: { attackerId, attack },
    attackResult: null,
    placingId: null,
    placingAll: false,
    placement: null,
    measure: null,
    drag: null,
    tool: 'select',
  });
}

/** Waits for the origin click of an area marker from `template`; `custom` for one made up at the table. */
export function startAreaPlacement(template: MarkerTemplate, custom = false): void {
  useFogViewStore.getState().setBrush('off');
  useEncounterUi.setState({
    placement: { template, origin: null, custom },
    placingId: null,
    placingAll: false,
    measure: null,
    targeting: null,
    tool: 'select',
  });
}

/** Pointer tools and the fog brush exclude each other. */
export function chooseTool(tool: EncounterTool): void {
  useFogViewStore.getState().setBrush('off');
  useEncounterUi.setState({ tool, measure: null, drag: null });
}

/** Queues the concentration saves `owed` (DC by combatant id) asks for. */
export function queueConcentrationChecks(owed: Record<string, number>): void {
  const checks = Object.entries(owed).map(([combatantId, dc]) => ({ combatantId, dc }));
  if (checks.length > 0)
    useEncounterUi.setState((s) => ({ concentrationChecks: [...s.concentrationChecks, ...checks] }));
}
