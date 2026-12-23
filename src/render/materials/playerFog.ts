import type { Material, WebGLProgramParametersWithUniforms } from 'three';
import type { ProjectionUniforms } from './projectedMaterial';

/**
 * Fragment declarations of the fog of war. `fogUnexplored` tells whether a player view must not show the map
 * plane point `mapFt`; it is false in every other view.
 */
export const FOG_PARS = /* glsl */ `
uniform sampler2D uFog;
uniform float uFogMode;
uniform vec2 uMapSizeFt;

bool fogUnexplored(vec2 mapFt) {
  return uFogMode > 1.5 && texture2D(uFog, mapFt / uMapSizeFt).r < 0.25;
}
`;

const VERTEX_BODY = /* glsl */ `
#include <project_vertex>
vec4 fogWorld = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
fogWorld = instanceMatrix * fogWorld;
#endif
vFogMapFt = (modelMatrix * fogWorld).xz;
`;

/**
 * Cuts a built-in material away over cells the players have never seen. The test runs per fragment, so of an
 * object reaching across cells exactly the part over known ground shows, however tall it is.
 */
export function hideUnexplored(material: Material, uniforms: ProjectionUniforms): void {
  const { uFog, uFogMode, uMapSizeFt } = uniforms;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, { uFog, uFogMode, uMapSizeFt });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFogMapFt;')
      .replace('#include <project_vertex>', VERTEX_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vFogMapFt;\n${FOG_PARS}`)
      .replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif (fogUnexplored(vFogMapFt)) discard;',
      );
  };
  material.customProgramCacheKey = () => 'player-fog';
}

/**
 * Fogged copies of materials that views share (model files, glass, iron), one per material and view, as the fog
 * belongs to a view. A copy dies with its original or with the view.
 */
export class FogMaterials {
  private readonly copies = new Map<Material, Material>();

  constructor(private readonly uniforms: ProjectionUniforms) {}

  of(original: Material): Material {
    let copy = this.copies.get(original);
    if (!copy) {
      copy = original.clone();
      hideUnexplored(copy, this.uniforms);
      this.copies.set(original, copy);
      original.addEventListener('dispose', this.drop);
    }
    return copy;
  }

  dispose(): void {
    for (const original of [...this.copies.keys()]) {
      this.drop({ target: original });
    }
  }

  private readonly drop = ({ target }: { target: Material }): void => {
    target.removeEventListener('dispose', this.drop);
    this.copies.get(target)?.dispose();
    this.copies.delete(target);
  };
}
