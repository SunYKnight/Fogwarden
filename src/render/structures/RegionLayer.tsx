import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import { DoubleSide, MeshBasicMaterial } from 'three';
import type { Region, RegionKind } from '@/core/model';
import type { HeightField } from '@/core/terrain/heightfield';
import { hideUnexplored } from '../materials/playerFog';
import type { ProjectionUniforms } from '../materials/projectedMaterial';
import { useMapRender, type HitTag } from '../mapRenderContext';
import { addCloudUvs, CloudDrift, cloudTexture } from '../markers/cloudTexture';
import { drapedPath, drapedPolygonGeometry } from './drape';
import { noRaycast, useDisposable, useLayerVisible } from './hooks';

const REGION_LIFT_FT = 0.2;
const REGION_OPACITY = 0.3;
const CLOUD_OPACITY = 0.6;

/**
 * Region kinds players see; the others only change rules (movement), lighting or sound. A fog bank shows
 * where the players' fog of war lets them know the ground, like every region.
 */
const PLAYER_VISIBLE: Record<RegionKind, boolean> = {
  light: false,
  difficult: false,
  obscured: true,
  water: false,
  hazard: true,
  note: true,
  sound: false,
};

/** `cloud`: fog banks show as billows, denser than the flat tint of the other kinds. */
function createRegionMaterial(uniforms: ProjectionUniforms, color: string, cloud: boolean): MeshBasicMaterial {
  const material = new MeshBasicMaterial({
    color,
    map: cloud ? cloudTexture() : null,
    transparent: true,
    opacity: cloud ? CLOUD_OPACITY : REGION_OPACITY,
    depthWrite: false,
    side: DoubleSide,
  });
  // Players must not learn about regions in cells they have never seen.
  hideUnexplored(material, uniforms);
  return material;
}

interface RegionViewProps {
  region: Region;
  terrain: HeightField;
  terrainVersion: number;
  uniforms: ProjectionUniforms;
  /** Outlines ignore fog, so player views draw the fogged fill only. */
  outline: boolean;
}

function RegionView({ region, terrain, terrainVersion, uniforms, outline }: RegionViewProps) {
  const geometry = useDisposable(
    () => addCloudUvs(drapedPolygonGeometry(region.polygon, terrain, REGION_LIFT_FT)),
    [region.polygon, terrain, terrainVersion],
  );
  const cloud = region.kind === 'obscured';
  const material = useDisposable(
    () => createRegionMaterial(uniforms, region.color, cloud),
    [uniforms, region.color, cloud],
  );
  const outlinePoints = useMemo(
    () => drapedPath(region.polygon, true, terrain, REGION_LIFT_FT + 0.05),
    // terrainVersion: the field is mutated in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [region.polygon, terrain, terrainVersion],
  );
  const hit: HitTag = { kind: 'region', id: region.id };
  return (
    <group>
      <mesh geometry={geometry} material={material} userData={{ hit }} renderOrder={1} />
      {outline && <Line points={outlinePoints} color={region.color} lineWidth={2} raycast={noRaycast} />}
    </group>
  );
}

/**
 * Translucent region polygons draped over the terrain. Editor and DM see all of them; players only
 * see visual kinds that are not hidden.
 */
export function RegionLayer() {
  const { map, terrain, settledTerrainVersion, uniforms, mode } = useMapRender();
  const visible = useLayerVisible('regions');
  const shown = map.regions.filter((r) => mode !== 'player' || (!r.hiddenFromPlayers && PLAYER_VISIBLE[r.kind]));
  const drift = mode !== 'editor' && shown.some((r) => r.kind === 'obscured');
  return visible ? (
    <group>
      {drift && <CloudDrift />}
      {shown.map((region) => (
        <RegionView
          key={region.id}
          region={region}
          terrain={terrain}
          terrainVersion={settledTerrainVersion}
          uniforms={uniforms}
          outline={mode !== 'player'}
        />
      ))}
    </group>
  ) : null;
}
