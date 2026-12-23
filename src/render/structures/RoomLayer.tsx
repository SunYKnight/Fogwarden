import { invalidate, useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Mesh } from 'three';
import type { MapPoint, MapTexture, Room } from '@/core/model';
import { pointInPolygon } from '@/core/geometry/walls';
import { cliffChoice, roofChoice, sideLook } from '@/core/sideLooks';
import type { HeightField } from '@/core/terrain/heightfield';
import { createProjectedMaterial, type ProjectionUniforms } from '../materials/projectedMaterial';
import { useSideSurface, type SideSurface } from '../materials/sideTextures';
import { useMapRender, type HitTag } from '../mapRenderContext';
import { useCutaway } from '../viewOptions';
import { useCombatantPositions, useDisposable, useLayerVisible } from './hooks';
import { roomFloorGeometry, roomRoofGeometry } from './roomGeometry';

// No camera renders this layer and raycasters skip it.
const HIDDEN_LAYER = 31;
// Reused per frame so the inside test does not allocate.
const cameraXz = { x: 0, y: 0 };

interface RoomViewProps {
  room: Room;
  terrain: HeightField;
  terrainVersion: number;
  uniforms: ProjectionUniforms;
  textures: MapTexture[] | undefined;
  cliff: SideSurface | null;
  cliffSlopeDeg: number;
  showFloor: boolean;
  showRoof: boolean;
  /** Play views peel the roof while the camera or a token is inside. */
  peel: boolean;
  occupied: boolean;
}

function RoomView(props: RoomViewProps) {
  const { room, terrain, terrainVersion, uniforms, peel, occupied } = props;
  const roofRef = useRef<Mesh>(null);
  const hasFloor = props.showFloor && room.floorFt !== null;
  const hasRoof = props.showRoof && room.roof;
  const floorGeometry = useDisposable(
    () => (hasFloor ? roomFloorGeometry(room, terrain) : null),
    [hasFloor, room.polygon, room.floorFt, terrain, terrainVersion],
  );
  // A roof above a floor ignores the ground below it.
  const roofTerrainKey = room.floorFt === null ? terrainVersion : -1;
  const roofGeometry = useDisposable(
    () => (hasRoof ? roomRoofGeometry(room, terrain) : null),
    [hasRoof, room.polygon, room.floorFt, room.ceilingFt, terrain, roofTerrainKey],
  );
  const roofTopFt = useMemo(() => {
    roofGeometry?.computeBoundingBox();
    return roofGeometry?.boundingBox?.max.y ?? 0;
  }, [roofGeometry]);
  const floorMaterial = useDisposable(
    () => createProjectedMaterial(uniforms, { side: props.cliff, sideFromSlopeDeg: props.cliffSlopeDeg }),
    [uniforms, props.cliff, props.cliffSlopeDeg],
  );
  const roof = useSideSurface(sideLook(props.textures, roofChoice(room)));
  const roofMaterial = useDisposable(
    // Every face, or flat roofs would show the battlemap. Untinted: the
    // battlemap below a roof is the room's floor.
    () => createProjectedMaterial(uniforms, { side: roof, sideFromSlopeDeg: 1, allFaces: true, sideTint: 0 }),
    [uniforms, roof],
  );

  useFrame(({ camera }) => {
    cameraXz.x = camera.position.x;
    cameraXz.y = camera.position.z;
    // A camera above the roof looks at it from outside, wherever it hovers.
    const cameraInside = camera.position.y < roofTopFt && pointInPolygon(cameraXz, room.polygon);
    roofRef.current?.layers.set(peel && (occupied || cameraInside) ? HIDDEN_LAYER : 0);
  });

  // The frame callback alone reads these, which r3f does not notice.
  useLayoutEffect(() => invalidate(), [peel, occupied, roofTopFt, room.polygon]);

  const floorHit: HitTag = { kind: 'room', id: room.id };
  const roofHit: HitTag = { kind: 'roof', id: room.id };
  return (
    <group>
      {floorGeometry && (
        <mesh geometry={floorGeometry} material={floorMaterial} userData={{ hit: floorHit }} receiveShadow castShadow />
      )}
      {roofGeometry && (
        <mesh
          ref={roofRef}
          geometry={roofGeometry}
          material={roofMaterial}
          userData={{ hit: roofHit }}
          receiveShadow
          castShadow
        />
      )}
    </group>
  );
}

/** Room floors and roofs; roofs peel per room in play views when the camera or a token is inside. */
export function RoomLayer() {
  const { map, terrain, settledTerrainVersion, uniforms, mode } = useMapRender();
  const showFloor = useLayerVisible('rooms');
  const roofLayer = useLayerVisible('roofs');
  // The DM's cutaway opens every room at once.
  const cutaway = useCutaway() && mode !== 'player';
  const cliff = useSideSurface(sideLook(map.textures, cliffChoice(map)));
  const positions = useCombatantPositions();
  const tokens = useMemo<MapPoint[]>(() => Object.values(positions), [positions]);
  return (
    <group>
      {map.rooms.map((room) => (
        <RoomView
          key={room.id}
          room={room}
          terrain={terrain}
          terrainVersion={settledTerrainVersion}
          uniforms={uniforms}
          textures={map.textures}
          cliff={cliff}
          cliffSlopeDeg={map.terrain.cliffSlopeDeg}
          showFloor={showFloor}
          showRoof={roofLayer && !cutaway}
          peel={mode !== 'editor'}
          occupied={tokens.some((t) => pointInPolygon(t, room.polygon))}
        />
      ))}
    </group>
  );
}
