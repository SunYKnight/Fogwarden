import { useShallow } from 'zustand/react/shallow';
import type { Encounter } from '@/core/model';
import { useEncounterStore } from '@/state/encounterStore';

/**
 * `keys` of the open encounter, null once it closes. The component renders again only when one of them changes:
 * fog, chat and log are written every few moments, and most of Play shows none of them.
 */
export function useEncounterFields<K extends keyof Encounter>(...keys: K[]): Pick<Encounter, K> | null {
  return useEncounterStore(
    useShallow(
      ({ encounter }) => encounter && (Object.fromEntries(keys.map((k) => [k, encounter[k]])) as Pick<Encounter, K>),
    ),
  );
}
