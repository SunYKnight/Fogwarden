import {
  Color,
  DataTexture,
  Matrix3,
  MeshStandardMaterial,
  RedFormat,
  UnsignedByteType,
  Vector2,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { FOG_VISIBLE } from '@/core/vision/fog';
import { FOG_PARS } from './playerFog';
import type { SideSurface } from './sideTextures';

export type FogMode = 'off' | 'dm' | 'player';
export const FOG_MODE_VALUE: Record<FogMode, number> = { off: 0, dm: 1, player: 2 };

/**
 * Uniforms shared by every surface of one map (terrain, walls, roofs, props), so changing the image,
 * calibration, grid or fog updates all materials without recompiling shaders.
 */
export interface ProjectionUniforms {
  uMap: { value: Texture | null };
  uHasMap: { value: number };
  uWorldToUv: { value: Matrix3 };
  uBaseColor: { value: Color };
  uGridShow: { value: number };
  uGridSize: { value: number };
  uGridCount: { value: Vector2 };
  uGridColor: { value: Color };
  uGridOpacity: { value: number };
  uFog: { value: DataTexture };
  uFogMode: { value: number };
  /** Map size in feet; fog texels cover the whole map. */
  uMapSizeFt: { value: Vector2 };
}

export function createProjectionUniforms(): ProjectionUniforms {
  const fog = new DataTexture(new Uint8Array([FOG_VISIBLE]), 1, 1, RedFormat, UnsignedByteType);
  fog.needsUpdate = true;
  return {
    uMap: { value: null },
    uHasMap: { value: 0 },
    uWorldToUv: { value: new Matrix3() },
    uBaseColor: { value: new Color('#5d6b3a') },
    uGridShow: { value: 1 },
    uGridSize: { value: 5 },
    uGridCount: { value: new Vector2(1, 1) },
    uGridColor: { value: new Color('#000000') },
    uGridOpacity: { value: 0.35 },
    uFog: { value: fog },
    uFogMode: { value: 0 },
    uMapSizeFt: { value: new Vector2(5, 5) },
  };
}

const VERTEX_DECL = /* glsl */ `
varying vec3 vProjWorld;
varying vec3 vProjNormal;
#ifdef SIDE_UV
uniform vec2 uSideUvFt;
varying vec2 vSideUv;
#endif
#ifdef WALL_EDGE
attribute vec2 wallEdge;
varying vec2 vWallEdge;
#endif
`;

const VERTEX_BODY = /* glsl */ `
vProjWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vProjNormal = normalize(mat3(modelMatrix) * objectNormal);
#ifdef SIDE_UV
vSideUv = uv * uSideUvFt;
#endif
#ifdef WALL_EDGE
vWallEdge = wallEdge;
#endif
`;

const FRAGMENT_DECL = /* glsl */ `
varying vec3 vProjWorld;
varying vec3 vProjNormal;
#ifdef SIDE_UV
varying vec2 vSideUv;
#endif
#ifdef WALL_EDGE
varying vec2 vWallEdge;
#endif
uniform sampler2D uMap;
uniform float uHasMap;
uniform mat3 uWorldToUv;
uniform vec3 uBaseColor;
uniform float uGridShow;
uniform float uGridSize;
uniform vec2 uGridCount;
uniform vec3 uGridColor;
uniform float uGridOpacity;
uniform float uGround;
uniform sampler2D uSideTex;
uniform sampler2D uSideNormal;
uniform float uUseSide;
uniform float uSideCos;
uniform float uSideTint;
uniform float uSideSize;
uniform vec3 uSideColor;
uniform float uSideRough;
uniform float uSideMetal;

// Share of the side material on this fragment: set with the colour, read
// again for roughness and relief.
float projSideAmount = 0.0;
// Ground the players have not seen: black whatever light falls on it.
bool projUnexplored = false;

vec3 projTriWeights(vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  return w / (w.x + w.y + w.z);
}

// World-space tiling: pictures stand upright and unmirrored on every
// vertical face (s = sign of the normal), north up on flat ones.
vec2 projUvX(vec3 p, vec3 s) { return vec2(-p.z * s.x, p.y); }
vec2 projUvY(vec3 p) { return vec2(p.x, -p.z); }
vec2 projUvZ(vec3 p, vec3 s) { return vec2(p.x * s.z, p.y); }

vec3 projSideColor(vec3 n) {
#ifdef SIDE_UV
  return texture2D(uSideTex, vSideUv / uSideSize).rgb;
#else
  vec3 p = vProjWorld / uSideSize;
  vec3 w = projTriWeights(n);
  vec3 s = sign(n);
  return texture2D(uSideTex, projUvX(p, s)).rgb * w.x
    + texture2D(uSideTex, projUvY(p)).rgb * w.y
    + texture2D(uSideTex, projUvZ(p, s)).rgb * w.z;
#endif
}
`;

// Replaces <map_fragment>: uses the battlemap pixel straight below.
const FRAGMENT_BODY = /* glsl */ `
{
  vec2 projUv = (uWorldToUv * vec3(vProjWorld.x, vProjWorld.z, 1.0)).xy;
  bool insideImage = all(greaterThanEqual(projUv, vec2(0.0))) && all(lessThanEqual(projUv, vec2(1.0)));
  vec3 projected = uHasMap > 0.5 && insideImage ? texture2D(uMap, projUv).rgb : uBaseColor;
  vec3 n = normalize(vProjNormal);
  float upness = abs(n.y);
  float sideAmount = uUseSide * (1.0 - smoothstep(uSideCos - 0.04, uSideCos + 0.04, upness));
  vec3 sideColor = projSideColor(n) * uSideColor * mix(vec3(1.0), projected * 1.6, uSideTint);
#ifdef WALL_EDGE
  // A dark line under the top edge and a shaded foot set walls off from
  // their projected tops and the floor.
  float capLine = 1.0 - smoothstep(0.1, 0.3, vWallEdge.x);
  float foot = 1.0 - smoothstep(0.0, 1.5, vWallEdge.y);
  sideColor *= 1.0 - 0.45 * capLine - 0.22 * foot;
#endif
  vec3 surface = mix(projected, sideColor, sideAmount);
  projSideAmount = sideAmount;

  vec2 g = vProjWorld.xz / uGridSize;
  vec2 gd = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-4));
  float line = 1.0 - min(min(gd.x, gd.y), 1.0);
  float inGrid = step(0.0, g.x) * step(0.0, g.y) * step(g.x, uGridCount.x) * step(g.y, uGridCount.y);
  surface = mix(surface, uGridColor, line * uGridOpacity * uGridShow * inGrid * (1.0 - sideAmount));

  projUnexplored = fogUnexplored(vProjWorld.xz);
  // Black walls and roofs would still show their outline.
  if (projUnexplored && uGround < 0.5) discard;
  if (uFogMode > 0.5) {
    float fog = texture2D(uFog, vProjWorld.xz / uMapSizeFt).r;
    float gray = dot(surface, vec3(0.299, 0.587, 0.114));
    vec3 explored = mix(vec3(gray), surface, 0.35) * 0.45;
    vec3 hidden = fog > 0.25 ? explored : surface * 0.35;
    surface = fog > 0.75 ? surface : hidden;
  }
  diffuseColor.rgb *= surface;
}
`;

// Follows <metalnessmap_fragment>: side faces have their own gloss.
const FRAGMENT_GLOSS = /* glsl */ `
roughnessFactor = mix(roughnessFactor, uSideRough, projSideAmount);
metalnessFactor = mix(metalnessFactor, uSideMetal, projSideAmount);
`;

// Precedes <opaque_fragment>: black albedo still reflects highlights, which
// would show lights and walls of unknown rooms.
const FRAGMENT_UNEXPLORED = /* glsl */ `
if (projUnexplored) outgoingLight = vec3(0.0);
#include <opaque_fragment>
`;

// Replaces <normal_fragment_maps>: relief of the side material. Sampled
// on every fragment, as texture lookups inside branches lose their mipmaps.
const FRAGMENT_RELIEF = /* glsl */ `
#ifdef SIDE_NORMAL
{
#ifdef SIDE_UV
  // Tangent frame from screen-space derivatives of position and uv.
  vec3 projTn = texture2D(uSideNormal, vSideUv / uSideSize).xyz * 2.0 - 1.0;
  vec3 q0 = dFdx(-vViewPosition);
  vec3 q1 = dFdy(-vViewPosition);
  vec2 st0 = dFdx(vSideUv);
  vec2 st1 = dFdy(vSideUv);
  vec3 q1perp = cross(q1, normal);
  vec3 q0perp = cross(normal, q0);
  vec3 projT = q1perp * st0.x + q0perp * st1.x;
  vec3 projB = q1perp * st0.y + q0perp * st1.y;
  float det = max(dot(projT, projT), dot(projB, projB));
  float tbnScale = det == 0.0 ? 0.0 : inversesqrt(det);
  vec3 projBumped = normalize(projT * tbnScale * projTn.x + projB * tbnScale * projTn.y + normal * projTn.z);
#else
  // Each world axis tilts the normal by its picture's slope.
  vec3 wn = normalize(vProjNormal);
  vec3 w = projTriWeights(wn);
  vec3 s = sign(wn);
  vec3 p = vProjWorld / uSideSize;
  vec3 tx = texture2D(uSideNormal, projUvX(p, s)).xyz * 2.0 - 1.0;
  vec3 ty = texture2D(uSideNormal, projUvY(p)).xyz * 2.0 - 1.0;
  vec3 tz = texture2D(uSideNormal, projUvZ(p, s)).xyz * 2.0 - 1.0;
  vec3 tilt = w.x * vec3(0.0, tx.y, -s.x * tx.x) + w.y * vec3(ty.x, 0.0, -ty.y) + w.z * vec3(s.z * tz.x, tz.y, 0.0);
  vec3 projBumped = normalize(mat3(viewMatrix) * (wn + tilt)) * faceDirection;
#endif
  normal = normalize(mix(normal, projBumped, projSideAmount));
}
#endif
`;

export interface ProjectedMaterialOptions {
  /** What steep faces show; null keeps the battlemap on every face. */
  side: SideSurface | null;
  /** Faces whose |normal.y| is below cos(this angle) use the side material. */
  sideFromSlopeDeg: number;
  /** Flat faces show the side material too: roofs, wall tops that look like their sides. */
  allFaces?: boolean;
  /** How much the projected battlemap color tints the side texture (0..1). */
  sideTint?: number;
  /**
   * Feet one unit of the mesh's `uv` spans: the side pictures follow `uv` (along a wall, across a door)
   * instead of tiling through world space, so they neither stretch at corners nor slide on moving parts.
   */
  uvFt?: [number, number];
  /** Shades wall sides under their top edge and at their foot; the mesh needs a `wallEdge` attribute. */
  wallEdge?: boolean;
  /**
   * The ground stays as black floor where players have not been; every other surface is cut away there.
   */
  ground?: boolean;
}

/** Lit material that shows the battlemap from above and a tileable texture on steep faces. */
export function createProjectedMaterial(
  shared: ProjectionUniforms,
  options: ProjectedMaterialOptions,
): MeshStandardMaterial {
  const { side, uvFt } = options;
  const local = {
    uGround: { value: options.ground ? 1 : 0 },
    uSideTex: side?.map ?? { value: null },
    uSideNormal: side?.normalMap ?? { value: null },
    uUseSide: { value: side ? 1 : 0 },
    // No cosine reaches 2: every face counts as steep.
    uSideCos: { value: options.allFaces ? 2 : Math.cos((options.sideFromSlopeDeg * Math.PI) / 180) },
    uSideTint: { value: options.sideTint ?? 0.35 },
    uSideSize: { value: side?.sizeFt ?? 5 },
    uSideColor: { value: new Color(side?.tint ?? '#ffffff') },
    uSideRough: { value: side?.roughness ?? 0.95 },
    uSideMetal: { value: side?.metalness ?? 0 },
    uSideUvFt: { value: new Vector2(uvFt?.[0] ?? 1, uvFt?.[1] ?? 1) },
  };
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  // Defines are part of three's program key: one shader per combination.
  material.defines = {
    ...material.defines,
    ...(side && uvFt ? { SIDE_UV: '' } : {}),
    ...(side?.relief ? { SIDE_NORMAL: '' } : {}),
    ...(side && options.wallEdge ? { WALL_EDGE: '' } : {}),
  };
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, shared, local);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECL}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FOG_PARS}\n${FRAGMENT_DECL}`)
      .replace('#include <map_fragment>', FRAGMENT_BODY)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_GLOSS}`)
      .replace('#include <normal_fragment_maps>', FRAGMENT_RELIEF)
      .replace('#include <opaque_fragment>', FRAGMENT_UNEXPLORED);
  };
  material.customProgramCacheKey = () => 'projected-map-v2';
  return material;
}
