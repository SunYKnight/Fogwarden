// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { Mesh, type BufferGeometry, type Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRef } from '@/core/model';
import type { Repository } from '@/data/repository';
import type { Storage } from '@/data/storage';
import { useAppStore } from '@/state/appStore';
import { exportModels, useModel } from './useModel';

/** One triangle as a self-contained glTF file. */
const TRIANGLE = JSON.stringify({
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  buffers: [
    {
      byteLength: 36,
      uri: `data:application/octet-stream;base64,${Buffer.from(
        new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer,
      ).toString('base64')}`,
    },
  ],
});

function geometryOf(object: Object3D): BufferGeometry {
  let geometry: BufferGeometry | null = null;
  object.traverse((child) => {
    if (child instanceof Mesh) geometry = child.geometry;
  });
  if (!geometry) throw new Error('The model has no mesh');
  return geometry;
}

function disposals(object: Object3D) {
  const disposed = vi.fn();
  geometryOf(object).addEventListener('dispose', disposed);
  return disposed;
}

// Files are cached per URL for the whole window: each test needs its own.
let files = 0;

describe('model memory', () => {
  const storage = { assetUrl: async (ref: AssetRef) => `https://models.test/${ref.path}` } as Storage;
  let asset: AssetRef;

  beforeEach(() => {
    files += 1;
    asset = { area: 'data', path: `maps/keep/assets/statue-${files}.gltf` };
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
        String(input instanceof Request ? input.url : input).startsWith('https://models.test/')
          ? Promise.resolve(new Response(TRIANGLE))
          : realFetch(input, init),
      ),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    useAppStore.setState({ repository: { storage } as Repository });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function shown() {
    const hook = renderHook(() => useModel(asset));
    await vi.waitFor(() => expect(hook.result.current).not.toBeNull());
    return { ...hook, model: hook.result.current! };
  }

  it('frees a model some time after the last prop showing it is gone', async () => {
    const first = await shown();
    const second = await shown();
    const disposed = disposals(first.model);
    first.unmount();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(disposed).not.toHaveBeenCalled();
    second.unmount();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(disposed).toHaveBeenCalledOnce();
  });

  it('keeps a model whose map is opened again right away', async () => {
    const before = await shown();
    const disposed = disposals(before.model);
    before.unmount();
    const after = await shown();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(disposed).not.toHaveBeenCalled();
    expect(geometryOf(after.model)).toBe(geometryOf(before.model));
  });

  it('frees the full-size copies of an export and not the model on the map', async () => {
    const { model } = await shown();
    const onMap = disposals(model);
    const models = exportModels(storage);
    const exported = disposals(await models.model(asset));
    models.release();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(exported).toHaveBeenCalledOnce();
    expect(onMap).not.toHaveBeenCalled();
  });
});
