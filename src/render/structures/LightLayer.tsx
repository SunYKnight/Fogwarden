import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import { DoubleSide } from 'three';
import { defaultGraphicsSettings, type MapLight } from '@/core/model';
import type { HeightField } from '@/core/terrain/heightfield';
import { useAppStore } from '@/state/appStore';
import { useEditorStore } from '@/state/editorStore';
import { useEncounterUi } from '@/ui/encounter/encounterUiStore';
import { useMapRender, type HitTag } from '../mapRenderContext';
import { useLightStates } from '../useLightStates';
import { circlePoints, drapedPath } from './drape';
import { noRaycast, useCarriedLights, useCombatantPositions, useLayerVisible } from './hooks';

const LIGHT_INTENSITY = 3;
// Carried torches and lanterns sit at hand height above the token's feet.
const CARRIED_HEIGHT_FT = 4;
const RING_LIFT_FT = 0.3;

type WorldPoint = [number, number, number];

interface LightGizmoProps {
  light: MapLight;
  position: WorldPoint;
  terrain: HeightField;
  terrainVersion: number;
}

interface LightHandleProps {
  light: MapLight;
  position: WorldPoint;
  lit: boolean;
  hovered: boolean;
}

const HANDLE_RADIUS_FT = 1.4;
const HANDLE_OUT_COLOR = '#4a4f5a';

function LightGizmo({ light, position, terrain, terrainVersion }: LightGizmoProps) {
  const [x, , y] = position;
  const hit: HitTag = { kind: 'light', id: light.id };
  const color = light.enabled ? light.color : '#555555';
  // Rings of every light would hide the map while the DM works on walls or areas.
  const rings = useEditorStore(
    (s) => s.step === 'objects' || (s.selection?.kind === 'light' && s.selection.id === light.id),
  );
  const { brightFt, dimFt } = light;
  const ringPoints = useMemo(() => {
    // Read so rings re-drape when the field is mutated in place.
    void terrainVersion;
    const ground = { x, y };
    return {
      bright: drapedPath(circlePoints(ground, brightFt), true, terrain, RING_LIFT_FT),
      dim: drapedPath(circlePoints(ground, brightFt + dimFt), true, terrain, RING_LIFT_FT),
    };
  }, [x, y, brightFt, dimFt, terrain, terrainVersion]);
  return (
    <group>
      <mesh position={position} userData={{ hit }}>
        <sphereGeometry args={[0.6, 16, 12]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <Line points={[[x, terrain.sample(x, y), y], position]} color={color} raycast={noRaycast} />
      {rings && light.brightFt > 0 && (
        <Line points={ringPoints.bright} color={color} lineWidth={2} raycast={noRaycast} />
      )}
      {rings && light.dimFt > 0 && (
        <Line points={ringPoints.dim} color={color} dashed dashSize={1} gapSize={1} raycast={noRaycast} />
      )}
    </group>
  );
}

/**
 * The DM's switch of a fixed light in Play: a bulb in the light's colour while lit, grey while out, in a
 * ring wide enough to click. Drawn over everything, as lights often hang under a roof.
 */
function LightHandle({ light, position, lit, hovered }: LightHandleProps) {
  const hit: HitTag = { kind: 'light', id: light.id };
  const color = lit ? light.color : HANDLE_OUT_COLOR;
  const scale = hovered ? 1.25 : 1;
  return (
    <group position={position} scale={scale} userData={{ hit }} renderOrder={20}>
      <mesh>
        <sphereGeometry args={[HANDLE_RADIUS_FT * 0.55, 12, 8]} />
        <meshBasicMaterial color={color} depthTest={false} transparent />
      </mesh>
      <mesh rotation-x={-Math.PI / 2}>
        <ringGeometry args={[HANDLE_RADIUS_FT * 0.8, HANDLE_RADIUS_FT, 24]} />
        <meshBasicMaterial color={lit ? color : '#9aa0aa'} depthTest={false} transparent side={DoubleSide} />
      </mesh>
      {lit && (
        <mesh raycast={noRaycast}>
          <sphereGeometry args={[HANDLE_RADIUS_FT, 12, 8]} />
          <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.3} />
        </mesh>
      )}
    </group>
  );
}

/**
 * Map lights as shadow-casting point lights: full strength within the bright radius, fading out at
 * bright + dim. Lights attached to a combatant follow its token in play views; fixed lights follow the
 * switches of the encounter (`lightStates`). The editor draws bulb and radius gizmos, the DM's play view a
 * clickable handle per fixed light.
 */
export function LightLayer() {
  const { map, terrain, settledTerrainVersion, mode } = useMapRender();
  const visible = useLayerVisible('lights');
  const combatants = useCombatantPositions();
  const carried = useCarriedLights();
  const states = useLightStates();
  const hoveredId = useEncounterUi((s) => (s.hover?.kind === 'light' ? s.hover.id : null));
  // Player windows load no settings and keep the defaults.
  const { shadowedLights, shadowMapSizePx } = useAppStore((s) => s.settings?.graphics) ?? defaultGraphicsSettings();
  const placed = [...map.lights, ...carried].flatMap((light) => {
    const carrier = light.attachedTo && mode !== 'editor' ? combatants[light.attachedTo] : undefined;
    const position: WorldPoint = carrier
      ? [carrier.x, carrier.elevationFt + CARRIED_HEIGHT_FT, carrier.y]
      : [light.position.x, light.position.elevationFt, light.position.y];
    // A carried light without a placed, visible carrier has nowhere to shine.
    const present = mode === 'editor' || light.attachedTo === null || carrier !== undefined;
    return present ? [{ light, position }] : [];
  });
  const lit = placed.filter((p) => states[p.light.id] ?? p.light.enabled);
  return visible ? (
    <group>
      {lit.map(({ light, position }, i) => {
        const range = Math.max(1, light.brightFt + light.dimFt);
        return (
          <pointLight
            // Three never resizes a point light's cube shadow map; a new
            // light gets one at the new size.
            key={`${light.id}@${shadowMapSizePx}`}
            position={position}
            color={light.color}
            intensity={LIGHT_INTENSITY}
            distance={range}
            decay={0}
            castShadow={i < shadowedLights}
            shadow-mapSize={[shadowMapSizePx, shadowMapSizePx]}
            shadow-bias={-0.002}
            shadow-camera-near={0.5}
            shadow-camera-far={range}
          />
        );
      })}
      {mode === 'editor' &&
        placed.map(({ light, position }) => (
          <LightGizmo
            key={light.id}
            light={light}
            position={position}
            terrain={terrain}
            terrainVersion={settledTerrainVersion}
          />
        ))}
      {mode === 'dm' &&
        placed
          .filter((p) => p.light.attachedTo === null)
          .map(({ light, position }) => (
            <LightHandle
              key={light.id}
              light={light}
              position={position}
              lit={states[light.id] ?? light.enabled}
              hovered={hoveredId === light.id}
            />
          ))}
    </group>
  ) : null;
}
