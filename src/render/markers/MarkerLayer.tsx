import type { AreaMarker } from '@/core/model';
import { useEncounterStore } from '@/state/encounterStore';
import { usePlayerStore } from '@/ui/player/playerStore';
import { useMapRender } from '../mapRenderContext';
import { CloudDrift } from './cloudTexture';
import { MarkerShape } from './MarkerShape';

function Markers({ markers }: { markers: AreaMarker[] | undefined }) {
  return (
    <>
      {markers?.some((m) => m.effect?.sight === 'obscured') && <CloudDrift />}
      {markers?.map((m) => (
        <MarkerShape key={m.id} marker={m} />
      ))}
    </>
  );
}

function DmMarkers() {
  return <Markers markers={useEncounterStore((s) => s.encounter?.markers)} />;
}

function PlayerMarkers() {
  return <Markers markers={usePlayerStore((s) => s.encounter?.markers)} />;
}

/** Area markers of the encounter; players get only the markers the DM sent them. */
export function MarkerLayer() {
  const { mode } = useMapRender();
  return mode === 'dm' ? <DmMarkers /> : mode === 'player' ? <PlayerMarkers /> : null;
}
