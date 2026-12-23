import { gltfBounds } from '@/core/gltfBounds';
import type { AssetRef, ModelBounds } from '@/core/model';
import { readGltfJson } from '@/sync/relayClient';
import type { Storage } from './storage';

/** Box around a stored glTF/GLB model in its own units, null for a model without meshes. */
export async function modelBounds(storage: Storage, asset: AssetRef): Promise<ModelBounds | null> {
  return gltfBounds(readGltfJson(asset, await storage.readBytes(asset.area, asset.path)));
}
