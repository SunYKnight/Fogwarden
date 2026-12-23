import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import { difficultSquares, moveCostFt, moveCostLabel } from '@/core/rules/movement';
import { useMapRender } from '@/render/mapRenderContext';
import { MarkerShape } from '@/render/markers/MarkerShape';
import { MeasureRuler } from '@/render/MeasureRuler';
import { snapTokenPoint } from '@/render/tokens/tokenPlacement';
import { TokenView } from '@/render/tokens/TokenView';
import { useAppStore } from '@/state/appStore';
import { currentCombatant } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { useCombatantToken } from '@/state/libraryStore';
import { useCombatantTypeIcon } from './creatureLookup';
import { directionDeg } from './encounterPointer';
import { useEncounterUi } from './encounterUiStore';

const LINE_LIFT_FT = 1;
const NO_RAYCAST = () => undefined;

function useDiagonalRule() {
  return useAppStore((s) => s.settings?.diagonalRule ?? '5-5-5');
}

function MeasureOverlay() {
  const measure = useEncounterUi((s) => s.measure);
  const rule = useDiagonalRule();
  return measure ? <MeasureRuler from={measure.from} to={measure.to} rule={rule} /> : null;
}

/**
 * Ghost token at the drop position with the movement the drag costs by the grid rule, squares of difficult
 * terrain counting double. The DM's own map counts, also while the canvas shows a player's view.
 */
function DragOverlay() {
  const drag = useEncounterUi((s) => s.drag);
  const combatant = useEncounterStore((s) => s.encounter?.combatants.find((c) => c.id === drag?.combatantId));
  const current = useEncounterStore((s) => (s.encounter ? currentCombatant(s.encounter)?.id : undefined));
  const turnStart = useEncounterStore((s) => s.encounter?.turnStart ?? null);
  const markers = useEncounterStore((s) => s.encounter?.markers);
  const fullMap = useEncounterStore((s) => s.map);
  const token = useCombatantToken(combatant);
  const icon = useCombatantTypeIcon(combatant?.creature);
  const { map } = useMapRender();
  const rule = useDiagonalRule();
  const difficult = useMemo(() => difficultSquares(fullMap ?? map, markers ?? []), [fullMap, map, markers]);
  const moved = drag && (drag.from.x !== drag.to.x || drag.from.y !== drag.to.y);
  const leg = drag && combatant && moveCostFt(drag.from, drag.to, combatant.size, map.grid, rule, difficult);
  // The turn's total matters for speed; this drag alone may be its second leg.
  const turn =
    drag && combatant && current === drag.combatantId && turnStart
      ? moveCostFt(turnStart, drag.to, combatant.size, map.grid, rule, difficult)
      : null;
  const total = turn === null || turn.feet === leg?.feet ? '' : ` · ${turn.feet} ft this turn`;
  const caption = leg ? `${moveCostLabel(leg)}${total}` : '';
  return moved && combatant ? (
    <>
      <TokenView
        {...combatant}
        token={token}
        icon={icon}
        position={drag.to}
        health={null}
        ghost
        interactive={false}
        caption={caption}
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

function PlacingOverlay() {
  const placingId = useEncounterUi((s) => s.placingId);
  const pointer = useEncounterUi((s) => s.pointer);
  const combatant = useEncounterStore((s) => s.encounter?.combatants.find((c) => c.id === placingId));
  const token = useCombatantToken(combatant);
  const icon = useCombatantTypeIcon(combatant?.creature);
  const { map, terrain } = useMapRender();
  const position = combatant && pointer && snapTokenPoint(pointer, combatant.size, map, terrain);
  return combatant && position ? (
    <TokenView {...combatant} token={token} icon={icon} position={position} health={null} ghost interactive={false} />
  ) : null;
}

function MarkerPlacementOverlay() {
  const placement = useEncounterUi((s) => s.placement);
  const pointer = useEncounterUi((s) => s.pointer);
  const origin = placement?.origin ?? pointer;
  return placement && origin ? (
    <MarkerShape
      marker={{
        ...placement.template,
        label: placement.template.name,
        origin,
        directionDeg: placement.origin && pointer ? directionDeg(placement.origin, pointer) : 0,
      }}
    />
  ) : null;
}

/** Previews of the encounter page interactions, rendered inside the map canvas. */
export function EncounterOverlay() {
  return (
    <>
      <MeasureOverlay />
      <DragOverlay />
      <PlacingOverlay />
      <MarkerPlacementOverlay />
    </>
  );
}
