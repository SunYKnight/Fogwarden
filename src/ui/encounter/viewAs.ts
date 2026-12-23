import { useLayoutEffect, useMemo } from 'react';
import { create } from 'zustand';
import { bytesToBase64 } from '@/core/binary';
import { defaultPlayerPrivacy, PARTY_VIEW, type BattleMap, type Encounter } from '@/core/model';
import { viewFog, type FogCells, type FogSources } from '@/core/vision/fog';
import { useFogViewStore } from '@/render/fog/fogViewStore';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { combatantToken, useLibraryStore } from '@/state/libraryStore';
import { useDmScene } from '@/state/scene';
import { filterEncounterForPlayers, filterMapForPlayers, ownCharacter, playerMapInputs } from '@/sync/playerFilter';
import { usePlayerViewStore } from '@/sync/playerViewStore';
import type { PlayerFog } from '@/sync/protocol';
import { usePlayerStore } from '@/ui/player/playerStore';
import { combatantTypeIcon } from './creatureLookup';
import { useEncounterFields } from './encounterFields';
import { useEncounterUi } from './encounterUiStore';

export interface ViewAsChoice {
  /** `PARTY_VIEW` or a player character's combatant id, as player links name their view. */
  id: string;
  name: string;
}

/** Whose player view the DM canvas shows: null for the DM's own view. */
export const useViewAsStore = create<{ subject: string | null }>(() => ({ subject: null }));

/** What decides which views there are; the fog, log and chat do not. */
type WithCombatants = Pick<Encounter, 'combatants'>;

/** The views a player link can have in `encounter`: the party and each character shown to players. */
export function viewAsChoices(encounter: WithCombatants): ViewAsChoice[] {
  const characters = encounter.combatants.filter((c) => ownCharacter(encounter, c.id) === c);
  return [{ id: PARTY_VIEW, name: 'Party' }, ...characters.map((c) => ({ id: c.id, name: c.name }))];
}

/** `subject` while `encounter` still offers it; a removed or hidden character falls back to the DM view. */
export function viewAsChoice(encounter: WithCombatants | null, subject: string | null): ViewAsChoice | null {
  return (encounter && subject !== null && viewAsChoices(encounter).find((c) => c.id === subject)) || null;
}

/** The fog a player link of `subject` gets, composed as the publisher composes it. */
export function viewAsFog(subject: string, fog: FogCells | null, sources: FogSources | null): FogCells | null {
  return subject === PARTY_VIEW ? fog : sources && viewFog(sources, [subject]);
}

/** The view the DM canvas shows now: null for the DM's own view. */
export function useViewAs(): ViewAsChoice | null {
  const encounter = useEncounterFields('combatants');
  const subject = useViewAsStore((s) => s.subject);
  return useMemo(() => viewAsChoice(encounter, subject), [encounter, subject]);
}

/**
 * Looks through `subject`'s eyes, or back through the DM's with null. The fog brush would edit fog the canvas
 * does not show, so it stops, and its menu closes both ways, as F may have toggled it while hidden.
 */
export function setViewAs(subject: string | null): void {
  useFogViewStore.getState().setBrush('off');
  useEncounterUi.setState({ fogMenuOpen: false });
  useViewAsStore.setState({ subject });
}

/** Whether the DM canvas shows a player's view now. */
export function viewingAs(): boolean {
  return viewAsChoice(useEncounterStore.getState().encounter, useViewAsStore.getState().subject) !== null;
}

/**
 * Feeds this window's player store with what a player link of `view` receives, built by the publisher's
 * filters, so the map layers render it in player mode as that link does; empties the store again when the
 * DM view returns or the canvas goes. Returns the map to render: filtered while viewing as someone.
 */
export function useViewAsFeed(view: ViewAsChoice | null, map: BattleMap): BattleMap {
  const subject = view?.id ?? null;
  // The DM's own view needs none of it and stays still while fog is written.
  const encounter = useEncounterStore((s) => (subject === null ? null : s.encounter));
  const fog = useFogViewStore((s) => s.fog);
  const sources = useFogViewStore((s) => s.sources);
  const listings = useLibraryStore((s) => s.listings);
  const settings = useAppStore((s) => s.settings);
  const showTurnOrder = usePlayerViewStore((s) => s.showTurnOrder);
  const scene = useDmScene();
  const inputs = subject !== null && encounter ? playerMapInputs(map, encounter) : '';

  const playerMap = useMemo(
    () => (subject !== null && encounter ? filterMapForPlayers(map, encounter) : map),
    // inputs: the encounter parts the filtered map depends on; a new map
    // object for every encounter edit would rebuild every map layer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subject, map, inputs],
  );
  const subjectFog = useMemo(
    () => (subject === null ? null : viewAsFog(subject, fog, sources)),
    [subject, fog, sources],
  );
  // listings: creature type icons are looked up in the library store.
  const playerEncounter = useMemo(
    () =>
      subject !== null && encounter
        ? filterEncounterForPlayers(encounter, map, subjectFog, {
            showTurnOrder,
            standees: settings?.tokenStandees ?? true,
            diagonalRule: settings?.diagonalRule ?? '5-5-5',
            privacy: settings?.playerPrivacy ?? defaultPlayerPrivacy(),
            tokenOf: (c) => combatantToken(c, { listings }),
            typeIconOf: (c) => combatantTypeIcon(c.creature),
          })
        : null,
    [subject, encounter, map, subjectFog, showTurnOrder, settings, listings],
  );
  const playerFog = useMemo<PlayerFog | null>(
    () =>
      subjectFog && {
        cellsX: subjectFog.size.cellsX,
        cellsY: subjectFog.size.cellsY,
        cells: bytesToBase64(subjectFog.cells),
      },
    [subjectFog],
  );

  // Before paint, so the canvas never shows the previous subject's data.
  useLayoutEffect(() => {
    usePlayerStore.setState({
      encounter: playerEncounter,
      fog: playerFog,
      scene: subject === null ? null : scene,
      viewName: view?.name ?? null,
      viewCombatantId: subject === null || subject === PARTY_VIEW ? null : subject,
    });
  }, [playerEncounter, playerFog, scene, subject, view?.name]);
  useLayoutEffect(
    () => () =>
      usePlayerStore.setState({ encounter: null, fog: null, scene: null, viewName: null, viewCombatantId: null }),
    [],
  );

  return playerMap;
}
