import { useCallback, useEffect } from 'react';
import { Mesh, type Material, type Object3D } from 'three';
import { defaultGraphicsSettings, type Prop } from '@/core/model';
import { cliffChoice, sideLook } from '@/core/sideLooks';
import { useAppStore } from '@/state/appStore';
import { createProjectedMaterial, type ProjectionUniforms } from '../materials/projectedMaterial';
import { useSideSurface, type SideSurface } from '../materials/sideTextures';
import { useMapRender, type HitTag } from '../mapRenderContext';
import { noRaycast, useLayerVisible } from '../structures/hooks';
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
}

function PropView({ prop, uniforms, cliff, cliffSlopeDeg, passThrough }: PropViewProps) {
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
  }, [model, propShadows, catchesPointer]);

  // Projected props drape the battlemap; steep faces look like cliffs.
  useEffect(() => {
    const material =
      projectMap && model ? createProjectedMaterial(uniforms, { side: cliff, sideFromSlopeDeg: cliffSlopeDeg }) : null;
    const originals: [Mesh, Material | Material[]][] = [];
    model?.traverse((child) => {
      if (material && child instanceof Mesh) {
        originals.push([child, child.material]);
        child.material = material;
      }
    });
    return () => {
      for (const [mesh, original] of originals) {
        mesh.material = original;
      }
      material?.dispose();
    };
  }, [model, projectMap, uniforms, cliff, cliffSlopeDeg]);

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
        />
      ))}
    </group>
  ) : null;
}
