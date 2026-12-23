import { Material, MeshStandardMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FogMaterials } from './playerFog';
import { createProjectionUniforms } from './projectedMaterial';

function disposals(material: Material) {
  const disposed = vi.fn();
  material.addEventListener('dispose', disposed);
  return disposed;
}

describe('FogMaterials', () => {
  it('shares one copy among all objects of a view and leaves the original to other views', () => {
    const wood = new MeshStandardMaterial({ color: '#885522', roughness: 0.3 });
    const party = new FogMaterials(createProjectionUniforms());
    const other = new FogMaterials(createProjectionUniforms());
    const copy = party.of(wood) as MeshStandardMaterial;
    expect(party.of(wood)).toBe(copy);
    expect(copy).not.toBe(wood);
    expect(other.of(wood)).not.toBe(copy);
    expect([copy.color.getHexString(), copy.roughness]).toEqual(['885522', 0.3]);
  });

  it('frees every copy with the view, but not the originals', () => {
    const wood = new MeshStandardMaterial();
    const view = new FogMaterials(createProjectionUniforms());
    const original = disposals(wood);
    const copy = disposals(view.of(wood));
    view.dispose();
    expect(copy).toHaveBeenCalledOnce();
    expect(original).not.toHaveBeenCalled();
    wood.dispose();
    expect(copy).toHaveBeenCalledOnce();
  });

  it('frees a copy when its model is freed', () => {
    const wood = new MeshStandardMaterial();
    const view = new FogMaterials(createProjectionUniforms());
    const first = view.of(wood);
    const copy = disposals(first);
    wood.dispose();
    expect(copy).toHaveBeenCalledOnce();
    expect(view.of(wood)).not.toBe(first);
  });
});
