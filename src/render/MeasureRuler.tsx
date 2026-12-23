import { Line } from '@react-three/drei';
import type { MapPoint, Settings } from '@/core/model';
import { measureLabel } from '@/core/rules/distance';
import { useMapRender } from './mapRenderContext';
import { TextLabel } from './TextLabel';

const LINE_LIFT_FT = 1;
const NO_RAYCAST = () => undefined;

/** Dashed ruler from `from` to `to`, labelled at its end with the distance by the diagonal `rule`. */
export function MeasureRuler(props: { from: MapPoint; to: MapPoint; rule: Settings['diagonalRule'] }) {
  const { from, to, rule } = props;
  const { map } = useMapRender();
  return (
    <>
      <Line
        points={[
          [from.x, from.elevationFt + LINE_LIFT_FT, from.y],
          [to.x, to.elevationFt + LINE_LIFT_FT, to.y],
        ]}
        color="#ffffff"
        lineWidth={2}
        dashed
        dashSize={1}
        gapSize={0.6}
        raycast={NO_RAYCAST}
      />
      <TextLabel
        position={[to.x, to.elevationFt + LINE_LIFT_FT + 1, to.y]}
        lines={[{ text: measureLabel(from, to, map.grid, rule) }]}
      />
    </>
  );
}
