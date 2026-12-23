import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { z } from 'zod';
import type { ModelBounds } from './model/map';

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const nodeSchema = z.object({
  name: z.string().default(''),
  mesh: z.number().int().optional(),
  children: z.array(z.number().int()).default([]),
  matrix: z.array(z.number()).length(16).optional(),
  translation: vec3.optional(),
  rotation: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  scale: vec3.optional(),
});

/** The parts of a glTF document that place its meshes, with every index checked. */
export const gltfSceneSchema = z
  .object({
    scene: z.number().int().default(0),
    scenes: z.array(z.object({ nodes: z.array(z.number().int()).default([]) })).min(1),
    nodes: z.array(nodeSchema).default([]),
    meshes: z
      .array(z.object({ primitives: z.array(z.object({ attributes: z.object({ POSITION: z.number().int() }) })) }))
      .default([]),
    accessors: z.array(
      z.object({
        min: z.array(z.number()).optional(),
        max: z.array(z.number()).optional(),
        componentType: z.number().int().optional(),
        normalized: z.boolean().default(false),
      }),
    ),
  })
  .superRefine((doc, ctx) => {
    const inRange = (index: number, length: number) => index >= 0 && index < length;
    const nodeIndices = [...doc.scenes.flatMap((s) => s.nodes), ...doc.nodes.flatMap((n) => n.children)];
    const meshIndices = doc.nodes.flatMap((n) => (n.mesh === undefined ? [] : [n.mesh]));
    const accessorIndices = doc.meshes.flatMap((m) => m.primitives.map((p) => p.attributes.POSITION));
    const bad = [
      ...(inRange(doc.scene, doc.scenes.length) ? [] : ['scene']),
      ...(nodeIndices.every((i) => inRange(i, doc.nodes.length)) ? [] : ['node']),
      ...(meshIndices.every((i) => inRange(i, doc.meshes.length)) ? [] : ['mesh']),
      ...(accessorIndices.every((i) => inRange(i, doc.accessors.length)) ? [] : ['accessor']),
    ];
    bad.forEach((kind) => ctx.addIssue({ code: 'custom', message: `glTF ${kind} index out of range` }));
  });

// KHR_mesh_quantization: normalized integers stand for -1..1 or 0..1, their
// bounds are stored as the integers. By glTF component type.
const NORMALIZED_MAX: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

function localMatrix(node: z.infer<typeof nodeSchema>): Matrix4 {
  const { matrix, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] } = node;
  return matrix
    ? new Matrix4().fromArray(matrix)
    : new Matrix4().compose(new Vector3(...translation), new Quaternion(...rotation), new Vector3(...scale));
}

/**
 * Box around the default scene in model units, from the accessor bounds glTF requires on positions; no buffers
 * or textures are read. Null for a scene without meshes.
 */
export function gltfBounds(document: unknown): ModelBounds | null {
  const doc = gltfSceneSchema.parse(document);
  const box = new Box3();
  const visit = (index: number, parent: Matrix4, ancestors: Set<number>) => {
    if (ancestors.has(index)) {
      throw new Error(`glTF node ${index} is its own ancestor`);
    }
    const node = doc.nodes[index]!;
    const world = parent.clone().multiply(localMatrix(node));
    const primitives = node.mesh === undefined ? [] : doc.meshes[node.mesh]!.primitives;
    for (const { attributes } of primitives) {
      const { min, max, componentType, normalized } = doc.accessors[attributes.POSITION]!;
      if (min && max) {
        const unit = (normalized && componentType !== undefined && NORMALIZED_MAX[componentType]) || 1;
        const mesh = new Box3(new Vector3(...min).divideScalar(unit), new Vector3(...max).divideScalar(unit));
        box.union(mesh.applyMatrix4(world));
      }
    }
    const path = new Set(ancestors).add(index);
    node.children.forEach((child) => visit(child, world, path));
  };
  doc.scenes[doc.scene]!.nodes.forEach((root) => visit(root, new Matrix4(), new Set()));
  return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
}
