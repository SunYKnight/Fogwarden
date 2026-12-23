import { Line } from '@react-three/drei';
import { useEffect, useMemo } from 'react';
import { BufferGeometry, DoubleSide, Float32BufferAttribute } from 'three';
import type { AreaDimensions, AreaEffect, Grid, MapPoint } from '@/core/model';
import { areaCells, areaHeightFt, areaOrigin, areaOutline } from '@/core/rules/templates';
import type { HeightField } from '@/core/terrain/heightfield';
import { useMapRender, type RenderMode } from '../mapRenderContext';
import { drapedPath } from '../structures/drape';
import { noRaycast } from '../structures/hooks';
import { TextLabel } from '../TextLabel';
import { addCloudUvs, cloudTexture } from './cloudTexture';

/** Everything needed to draw an area; placed markers and placement previews both fit. */
type MarkerShapeData = AreaDimensions & {
  origin: MapPoint;
  directionDeg: number;
  color: string;
  opacity: number;
  label: string;
  effect?: AreaEffect;
};

// Lifts keep the overlay above the terrain triangles it is draped over.
const CELL_LIFT_FT = 0.12;
const OUTLINE_LIFT_FT = 0.3;
const OUTLINE_STEP_FT = 1;

/** Affected squares subdivided like the terrain so they follow its slopes. */
function cellGeometry(cells: { col: number; row: number }[], grid: Grid, terrain: HeightField): BufferGeometry {
  const fps = grid.feetPerSquare;
  const steps = Math.max(1, Math.round(fps / terrain.spacingFt));
  const step = fps / steps;
  const positions: number[] = [];
  const vertex = (x: number, y: number) => positions.push(x, terrain.sample(x, y) + CELL_LIFT_FT, y);
  for (const { col, row } of cells) {
    for (let i = 0; i < steps * steps; i++) {
      const x0 = col * fps + (i % steps) * step;
      const y0 = row * fps + Math.floor(i / steps) * step;
      vertex(x0, y0);
      vertex(x0, y0 + step);
      vertex(x0 + step, y0);
      vertex(x0 + step, y0);
      vertex(x0, y0 + step);
      vertex(x0 + step, y0 + step);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  return addCloudUvs(geometry);
}

interface AreaLook {
  color: string;
  /** Fill of the affected squares. */
  opacity: number;
  /** Fog or smoke: the fill carries the cloud texture. */
  cloud: boolean;
  /** Opacity of the dome, box or column standing over the squares; 0 draws none. */
  volume: number;
}

// The DM looks through fog and darkness at the tokens inside; players get
// them near solid, as what is inside is not theirs to see.
const SEE_THROUGH: Record<RenderMode, boolean> = { editor: true, dm: true, player: false };

/**
 * How an area's effect shows: fog and smoke as billows in the area's colour, magical darkness as a black
 * dome, plain darkness and dim light as a shade, every other area as its flat colour.
 */
function areaLook(marker: MarkerShapeData, mode: RenderMode): AreaLook {
  const { effect } = marker;
  const thin = SEE_THROUGH[mode];
  let look: AreaLook = { color: marker.color, opacity: marker.opacity, cloud: false, volume: 0 };
  if (effect?.sight === 'obscured') {
    const dark = effect.light === 'magical-darkness' || effect.light === 'darkness';
    const color = dark ? '#22242a' : marker.color;
    look = { color, opacity: thin ? 0.55 : 0.95, cloud: true, volume: thin ? 0.2 : 0.5 };
  } else if (effect?.light === 'magical-darkness') {
    look = { color: '#000000', opacity: thin ? 0.5 : 0.95, cloud: false, volume: thin ? 0.25 : 0.6 };
  } else if (effect?.light === 'darkness') {
    look = { color: '#000000', opacity: thin ? 0.35 : 0.6, cloud: false, volume: 0 };
  } else if (effect?.light === 'dim') {
    look = { color: '#000000', opacity: 0.2, cloud: false, volume: 0 };
  }
  return look;
}

/** The space over a round or square area as one cheap mesh; cones and lines stay flat. */
function AreaVolume({ marker, look }: { marker: MarkerShapeData; look: AreaLook }) {
  const { map, terrain } = useMapRender();
  const { shape, sizeFt, origin, directionDeg } = marker;
  const centre = areaOrigin(marker, map.grid);
  const ground = terrain.sample(centre.x, centre.y);
  const height = areaHeightFt(marker);
  const rad = (directionDeg * Math.PI) / 180;
  const material = (
    <meshBasicMaterial
      color={look.color}
      map={look.cloud ? cloudTexture() : null}
      transparent
      opacity={look.volume}
      depthWrite={false}
      side={DoubleSide}
    />
  );
  return shape === 'sphere' ? (
    <mesh position={[centre.x, ground, centre.y]} raycast={noRaycast} renderOrder={2}>
      <sphereGeometry args={[sizeFt, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
      {material}
    </mesh>
  ) : shape === 'cylinder' ? (
    <mesh position={[centre.x, ground + height / 2, centre.y]} raycast={noRaycast} renderOrder={2}>
      <cylinderGeometry args={[sizeFt, sizeFt, height, 24, 1]} />
      {material}
    </mesh>
  ) : shape === 'cube' ? (
    <mesh
      position={[
        origin.x + (Math.cos(rad) * sizeFt) / 2,
        terrain.sample(origin.x, origin.y) + height / 2,
        origin.y + (Math.sin(rad) * sizeFt) / 2,
      ]}
      rotation-y={-rad}
      raycast={noRaycast}
      renderOrder={2}
    >
      <boxGeometry args={[sizeFt, height, sizeFt]} />
      {material}
    </mesh>
  ) : null;
}

/**
 * Area of effect draped on the terrain: affected squares filled, template outline drawn. Areas that change
 * sight or light look like what they are (`areaLook`).
 */
export function MarkerShape({ marker }: { marker: MarkerShapeData }) {
  const { map, terrain, terrainVersion, mode } = useMapRender();
  const { shape, sizeFt, widthFt, heightFt, origin, directionDeg } = marker;
  const grid = map.grid;
  const look = areaLook(marker, mode);

  const { geometry, outline } = useMemo(() => {
    const area = { shape, sizeFt, widthFt, heightFt, origin, directionDeg };
    // terrainVersion: the field is mutated in place when it changes.
    void terrainVersion;
    return {
      geometry: cellGeometry(areaCells(area, grid), grid, terrain),
      outline: drapedPath(areaOutline(area, grid), true, terrain, OUTLINE_LIFT_FT, OUTLINE_STEP_FT),
    };
  }, [shape, sizeFt, widthFt, heightFt, origin, directionDeg, grid, terrain, terrainVersion]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <group>
      <mesh geometry={geometry} raycast={noRaycast} renderOrder={1}>
        <meshBasicMaterial
          // The program differs with and without a texture.
          key={look.cloud ? 'cloud' : 'flat'}
          color={look.color}
          map={look.cloud ? cloudTexture() : null}
          transparent
          opacity={look.opacity}
          depthWrite={false}
          side={DoubleSide}
          polygonOffset
          polygonOffsetFactor={-4}
        />
      </mesh>
      {look.volume > 0 && <AreaVolume marker={marker} look={look} />}
      {outline.length > 2 && <Line points={outline} color={marker.color} lineWidth={2} raycast={noRaycast} />}
      {marker.label && (
        <TextLabel
          position={[origin.x, terrain.sample(origin.x, origin.y) + 1, origin.y]}
          lines={[{ text: marker.label }]}
        />
      )}
    </group>
  );
}
