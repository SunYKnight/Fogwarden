import type { OrbitControls } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useEffect, useRef, type ComponentRef } from 'react';
import type { MapPoint } from '@/core/model';
import { useMapRender } from '@/render/mapRenderContext';

// About twelve squares across a phone's short side: tokens and their names stay readable.
const VIEW_SPAN_FT = 60;
// The perspective camera comes no further than this from the token it centres on.
const PERSPECTIVE_DISTANCE_FT = 80;

type Controls = ComponentRef<typeof OrbitControls>;

/**
 * Centres this view's camera on the character's own token, zoomed in at least far enough to read the tokens:
 * once per map (after the camera rig framed the whole map), at the start of each of the character's turns
 * (`turn`, its round) and whenever `request` changes ("Find me"). Does nothing without the token's position
 * or while the DM steers the camera (`follow`). Rendered inside `MapView`.
 */
export function PlayerCamera(props: { point: MapPoint | null; turn: number | null; request: number; follow: boolean }) {
  const { point, turn, request, follow } = props;
  const { map } = useMapRender();
  const controls = useThree((s) => s.controls) as Controls | null;
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const handled = useRef<{ controls: Controls; mapId: string; turn: number | null; request: number } | null>(null);

  useEffect(() => {
    const last = handled.current;
    const fresh = last?.controls !== controls || last.mapId !== map.id;
    const asked = last !== null && (last.request !== request || (turn !== null && last.turn !== turn));
    if (controls && point && !follow && size.width > 0 && size.height > 0 && (fresh || asked)) {
      handled.current = { controls, mapId: map.id, turn, request };
      const offset = camera.position.clone().sub(controls.target);
      controls.target.set(point.x, controls.target.y, point.y);
      if ('isOrthographicCamera' in camera) {
        camera.zoom = Math.max(camera.zoom, Math.min(size.width, size.height) / VIEW_SPAN_FT);
        camera.updateProjectionMatrix();
      } else {
        offset.setLength(Math.min(offset.length(), PERSPECTIVE_DISTANCE_FT));
      }
      camera.position.copy(controls.target).add(offset);
      controls.update();
      invalidate();
    }
  }, [controls, camera, size.width, size.height, invalidate, map.id, point, turn, request, follow]);

  return null;
}
