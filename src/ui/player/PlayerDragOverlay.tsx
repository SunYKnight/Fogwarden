import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import { difficultSquares, moveCostFt, moveCostLabel } from '@/core/rules/movement';
import { useMapRender } from '@/render/mapRenderContext';
import { MeasureRuler } from '@/render/MeasureRuler';
import { TokenView } from '@/render/tokens/TokenView';
import { usePlayerPointer } from './playerPointer';
import { usePlayerStore } from './playerStore';

const LINE_LIFT_FT = 1;
const NO_RAYCAST = () => undefined;

/**
 * Ghost of the player's own token at the drop square with the movement by the DM's grid rule; difficult
 * terrain the player was told of (map regions, shared areas) counts double.
 */
export function PlayerDragOverlay() {
  const drag = usePlayerPointer((s) => s.drag);
  const rule = usePlayerStore((s) => s.encounter?.ownMoves);
  const combatant = usePlayerStore((s) => s.encounter?.combatants.find((c) => c.id === drag?.combatantId));
  const markers = usePlayerStore((s) => s.encounter?.markers);
  const { map } = useMapRender();
  const difficult = useMemo(() => difficultSquares(map, markers ?? []), [map, markers]);
  const moved = drag && (drag.from.x !== drag.to.x || drag.from.y !== drag.to.y);
  return moved && combatant && rule ? (
    <>
      <TokenView
        {...combatant}
        position={drag.to}
        health={null}
        ghost
        interactive={false}
        caption={moveCostLabel(moveCostFt(drag.from, drag.to, combatant.size, map.grid, rule, difficult))}
      />
      <Line
        points={[
          [drag.from.x, drag.from.elevationFt + LINE_LIFT_FT, drag.from.y],
          [drag.to.x, drag.to.elevationFt + LINE_LIFT_FT, drag.to.y],
        ]}
        color="#ffffff"
        lineWidth={2}
        raycast={NO_RAYCAST}
      />
    </>
  ) : null;
}

/** The player's own ruler, by the DM's diagonal rule; the PHB rule until an encounter names one. */
export function PlayerRuler() {
  const measure = usePlayerPointer((s) => s.measure);
  const rule = usePlayerStore((s) => s.encounter?.diagonalRule ?? '5-5-5');
  return measure ? <MeasureRuler from={measure.from} to={measure.to} rule={rule} /> : null;
}
