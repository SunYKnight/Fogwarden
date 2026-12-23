import { describe, expect, it } from 'vitest';
import { gltfBounds } from './gltfBounds';

const scene = { asset: { version: '2.0' }, scenes: [{ nodes: [0] }] };
const meshes = [{ primitives: [{ attributes: { POSITION: 0 } }] }];

describe('gltfBounds', () => {
  it('gives the box around the placed meshes', () => {
    const nodes = [{ mesh: 0, translation: [3, 1, 0], scale: [2, 2, 2] }];
    const accessors = [{ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }];
    expect(gltfBounds({ ...scene, nodes, meshes, accessors })).toEqual({ min: [2, 1, -1], max: [4, 3, 1] });
  });

  it('reads the integer bounds of quantized models as the fractions they stand for', () => {
    const accessors = [{ componentType: 5122, normalized: true, min: [-32767, 0, 0], max: [32767, 32767, 32767] }];
    expect(gltfBounds({ ...scene, nodes: [{ mesh: 0 }], meshes, accessors })).toEqual({
      min: [-1, 0, 0],
      max: [1, 1, 1],
    });
  });

  it('is null for a scene without meshes', () => {
    expect(gltfBounds({ ...scene, nodes: [{}], accessors: [] })).toBeNull();
  });
});
