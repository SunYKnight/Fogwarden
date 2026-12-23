import { invalidate } from '@react-three/fiber';
import { useCallback, useEffect, useLayoutEffect } from 'react';
import { Line, Mesh, Points, type Material, type Object3D } from 'three';
import { defaultGraphicsSettings, type Prop } from '@/core/model';
import { cliffChoice, sideLook } from '@/core/sideLooks';
import { useAppStore } from '@/state/appStore';
import type { FogMaterials } from '../materials/playerFog';
import { createProjectedMaterial, type ProjectionUniforms } from '../materials/projectedMaterial';
import { useSideSurface, type SideSurface } from '../materials/sideTextures';
import { useMapRender, type HitTag } from '../mapRenderContext';
import { noRaycast, useFogMaterials, useLayerVisible } from '../structures/hooks';
import { usePropObjects } from './propObjects';
import { useModel } from './useModel';

const DEG = Math.PI / 180;

interface PropViewProps {
  prop: Prop;
  uniforms: ProjectionUniforms;
  cliff: SideSurface | null;
  cliffSlopeDeg: number;
  /** Play views: the pointer passes through to tokens, doors and the ground. */
  passThrough: boolean;
  fogMaterials: FogMaterials | null;
}

function PropView(props: PropViewProps) {
  const { prop, uniforms, cliff, cliffSlopeDeg, passThrough, fogMaterials } = props;
  const model = useModel(prop.asset);
  const register = usePropObjects((s) => s.register);
  const { id, projectMap } = prop;
  // Player windows load no settings and keep the defaults.
  const { propShadows } = useAppStore((s) => s.settings?.graphics) ?? defaultGraphicsSettings();
  // Trees and bushes would hide the tokens below them from clicks; walkable
  // props and draped ground models still take tokens placed on them.
  const catchesPointer = !passThrough || prop.walkable || projectMap;

  useEffect(() => {
    model?.traverse((child) => {
      if (child instanceof Mesh) {
        child.castShadow = propShadows;
        child.raycast = catchesPointer ? Mesh.prototype.raycast : noRaycast;
      }
    });
    invalidate();
  }, [model, propShadows, catchesPointer]);

  // Projected props drape the battlemap; steep faces look like cliffs. A layout
  // effect, or one frame would show players a prop they must not see.
  useLayoutEffect(() => {
    const projected =
      projectMap && model ? createProjectedMaterial(uniforms, { side: cliff, sideFromSlopeDeg: cliffSlopeDeg }) : null;
    const originals: [Mesh | Line | Points, Material | Material[]][] = [];
    model?.traverse((child) => {
      if (child instanceof Mesh || child instanceof Line || child instanceof Points) {
        const original: Material | Material[] = child.material;
        originals.push([child, original]);
        if (projected && child instanceof Mesh) {
          child.material = projected;
        } else if (fogMaterials) {
          child.material = Array.isArray(original)
            ? original.map((material) => fogMaterials.of(material))
            : fogMaterials.of(original);
        }
      }
    });
    invalidate();
    return () => {
      for (const [object, original] of originals) {
        object.material = original;
      }
      projected?.dispose();
    };
  }, [model, projectMap, uniforms, cliff, cliffSlopeDeg, fogMaterials]);

  const ref = useCallback(
    (object: Object3D | null) => {
      register(id, object);
      return () => register(id, null);
    },
    [id, register],
  );

  const hit: HitTag = { kind: 'prop', id };
  return (
    <group
      ref={ref}
      position={prop.position}
      rotation={[prop.rotationDeg[0] * DEG, prop.rotationDeg[1] * DEG, prop.rotationDeg[2] * DEG]}
      scale={prop.scale}
      userData={{ hit }}
    >
      {model && <primitive object={model} />}
    </group>
  );
}

/** Imported glTF/GLB models placed on the map, optionally with the battlemap projected onto them. */
export function PropLayer() {
  const { map, uniforms, mode } = useMapRender();
  const visible = useLayerVisible('props');
  const fogMaterials = useFogMaterials();
  const cliff = useSideSurface(sideLook(map.textures, cliffChoice(map)));
  return visible ? (
    <group>
      {map.props.map((prop) => (
        <PropView
          key={prop.id}
          prop={prop}
          uniforms={uniforms}
          cliff={cliff}
          cliffSlopeDeg={map.terrain.cliffSlopeDeg}
          passThrough={mode !== 'editor'}
          fogMaterials={fogMaterials}
        />
      ))}
    </group>
  ) : null;
}
