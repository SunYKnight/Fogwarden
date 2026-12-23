import { useFrame } from '@react-three/fiber';
import {
  BufferGeometry,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  RepeatWrapping,
  RGBAFormat,
  UnsignedByteType,
} from 'three';

const SIZE_PX = 128;
/** Ground one repeat of the cloud texture covers. */
const TILE_FT = 40;
// Feet of drift per second: slow enough to read as hanging smoke.
const DRIFT_FT_PER_S = { x: 0.5, y: 0.3 };

/** Value noise that repeats after `period` lattice cells, so the texture tiles without seams. */
function tileNoise(period: number, seed: number): (u: number, v: number) => number {
  let state = seed;
  const lattice = Float32Array.from({ length: period * period }, () => {
    // LCG: the same clouds on every start and in every window.
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  });
  const at = (x: number, y: number) => lattice[(y % period) * period + (x % period)]!;
  return (u, v) => {
    const x = u * period;
    const y = v * period;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
    return top + (bottom - top) * sy;
  };
}

let shared: DataTexture | null = null;

/**
 * Soft billows as a tiling RGBA texture: brightness and opacity vary together, so a flat tinted area reads
 * as fog or smoke. One texture for every cloud of the app; it costs no shader and no extra draw call.
 */
export function cloudTexture(): DataTexture {
  if (!shared) {
    const octaves = [tileNoise(3, 11), tileNoise(6, 23), tileNoise(12, 47)];
    const data = new Uint8Array(SIZE_PX * SIZE_PX * 4);
    for (let i = 0; i < SIZE_PX * SIZE_PX; i++) {
      const u = (i % SIZE_PX) / SIZE_PX;
      const v = Math.floor(i / SIZE_PX) / SIZE_PX;
      const n = 0.55 * octaves[0]!(u, v) + 0.3 * octaves[1]!(u, v) + 0.15 * octaves[2]!(u, v);
      const shade = Math.round(255 * (0.7 + 0.3 * n));
      data.set([shade, shade, shade, Math.round(255 * (0.45 + 0.55 * n))], i * 4);
    }
    shared = new DataTexture(data, SIZE_PX, SIZE_PX, RGBAFormat, UnsignedByteType);
    shared.wrapS = RepeatWrapping;
    shared.wrapT = RepeatWrapping;
    shared.magFilter = LinearFilter;
    shared.minFilter = LinearFilter;
    shared.needsUpdate = true;
  }
  return shared;
}

/** Texture coordinates from the map plane, so neighbouring clouds share one continuous pattern. */
export function addCloudUvs(geometry: BufferGeometry): BufferGeometry {
  const positions = geometry.getAttribute('position');
  const uvs = new Float32Array(positions.count * 2);
  for (let i = 0; i < positions.count; i++) {
    uvs[i * 2] = positions.getX(i) / TILE_FT;
    uvs[i * 2 + 1] = positions.getZ(i) / TILE_FT;
  }
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return geometry;
}

/**
 * Lets the clouds drift. The offset follows the clock, so several mounted drifts agree; views that render on
 * demand (capped frame rate) move only when they render anyway.
 */
export function CloudDrift(): null {
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    cloudTexture().offset.set((t * DRIFT_FT_PER_S.x) / TILE_FT, (t * DRIFT_FT_PER_S.y) / TILE_FT);
  });
  return null;
}
