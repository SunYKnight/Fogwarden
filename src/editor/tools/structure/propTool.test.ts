import { beforeEach, describe, expect, it } from 'vitest';
import { createMap } from '@/core/model';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { useEditorStore } from '@/state/editorStore';
import { assertLoadableModel, importModel, placeProp, usePropTool } from './propTool';
import { useRegionTemplate } from './regionTool';

function gltf(document: object): Uint8Array {
  return new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, ...document }));
}

describe('assertLoadableModel', () => {
  it('accepts models without required extensions', () => {
    expect(() => assertLoadableModel('crate.gltf', gltf({}))).not.toThrow();
    expect(() =>
      assertLoadableModel('crate.gltf', gltf({ extensionsRequired: ['KHR_mesh_quantization'] })),
    ).not.toThrow();
  });

  it('rejects models that need a decoder the loader lacks', () => {
    const draco = gltf({ extensionsRequired: ['KHR_draco_mesh_compression'] });
    expect(() => assertLoadableModel('rock.gltf', draco)).toThrow(/KHR_draco_mesh_compression/);
    const basis = gltf({ extensionsRequired: ['KHR_texture_basisu'] });
    expect(() => assertLoadableModel('rock.gltf', basis)).toThrow(/KHR_texture_basisu/);
  });
});

describe('tool memory', () => {
  const chair = gltf({
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ min: [-1, 0, -1], max: [1, 2, 1] }],
    images: [{ uri: 'textures/wood%20dark.png' }],
  });
  const files = () => [new File([chair as BlobPart], 'chair.gltf'), new File([new Uint8Array([7])], 'wood dark.png')];
  const openMap = (id: string) =>
    useEditorStore
      .getState()
      .open({ ...createMap({ name: id, image: null, squaresX: 2, squaresY: 2, pxPerSquare: 70 }), id });
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = new MemoryStorage();
    useAppStore.setState({ repository: new Repository(storage) });
    openMap('a');
  });

  it('places the imported model with its size, and its textures lie where it looks for them', async () => {
    await importModel(files());
    placeProp({ x: 5, y: 5, elevationFt: 0 });
    const [prop] = useEditorStore.getState().map!.props;
    expect(prop).toMatchObject({ occludesSight: true, bounds: { min: [-1, 0, -1], max: [1, 2, 1] } });
    expect(prop!.asset.path).toBe('library/maps/a/assets/models/chair/chair.gltf');
    expect(storage.files.data.has('library/maps/a/assets/models/chair/textures/wood dark.png')).toBe(true);
  });

  it('offers no model of one map in another', async () => {
    await importModel(files());
    expect(usePropTool.getState().last).not.toBeNull();
    openMap('b');
    expect(usePropTool.getState()).toMatchObject({ pending: null, last: null });
  });

  it('drops a model still being copied when another map opens', async () => {
    const importing = importModel(files());
    openMap('b');
    await importing.catch(() => undefined);
    placeProp({ x: 5, y: 5, elevationFt: 0 });
    expect(usePropTool.getState().last).toBeNull();
  });

  it('forgets the region sound of another map but keeps its settings', () => {
    const asset = { area: 'data' as const, path: 'library/maps/a/assets/river.ogg' };
    useRegionTemplate.setState({ kind: 'sound', sound: { asset, radiusFt: 35, volume: 0.5 } });
    openMap('b');
    expect(useRegionTemplate.getState().sound).toEqual({ asset: null, radiusFt: 35, volume: 0.5 });
  });
});
