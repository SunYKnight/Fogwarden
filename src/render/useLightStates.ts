import { useEncounterStore } from '@/state/encounterStore';
import { usePlayerStore } from '@/ui/player/playerStore';
import { useMapRender } from './mapRenderContext';

const NONE: Record<string, boolean> = {};

/**
 * Fixed map lights lit or put out during play, by light id: the encounter's states (DM) or the received
 * player encounter's. A light without entry is as the map has it; the editor shows the map alone.
 */
export function useLightStates(): Record<string, boolean> {
  const { mode } = useMapRender();
  const dmStates = useEncounterStore((s) => s.encounter?.lightStates);
  const playerStates = usePlayerStore((s) => s.encounter?.lightStates);
  return (mode === 'dm' ? dmStates : mode === 'player' ? playerStates : undefined) ?? NONE;
}
