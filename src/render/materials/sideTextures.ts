import { invalidate } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { DataTexture, NoColorSpace, RepeatWrapping, SRGBColorSpace, type ColorSpace, type Texture } from 'three';
import { defaultGraphicsSettings, type AssetRef } from '@/core/model';
import { BUILTIN_SIDES, sideLookKey, type BuiltinSide, type SideLook } from '@/core/sideLooks';
import type { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { loadImageTexture } from '../loadImageTexture';
import { sideReliefAt } from '../textureLimits';
import { SIDE_TEXTURE_URLS } from './textures';

// Walls fill a small part of the screen; larger pictures only cost memory.
const OWN_TEXTURE_EDGE_PX = 1024;
const BUILTIN_EDGE_PX = 512;
const OWN_ROUGHNESS = 0.9;

/** Uniform slot: the picture swaps in place once it has loaded, without new materials or shaders. */
interface TextureSlot {
  value: Texture;
}

/** What steep faces show, ready for `createProjectedMaterial`. */
export interface SideSurface {
  /** Equal for surfaces that render alike. */
  key: string;
  map: TextureSlot;
  normalMap: TextureSlot;
  /** False keeps the shader free of normal mapping (graphics setting, own pictures). */
  relief: boolean;
  /** Feet one repeat covers. */
  sizeFt: number;
  tint: string;
  roughness: number;
  metalness: number;
}

function pixel(rgb: [number, number, number], colorSpace: ColorSpace): DataTexture {
  const texture = new DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
  texture.colorSpace = colorSpace;
  texture.needsUpdate = true;
  return texture;
}

// Stand-ins while pictures load; a flat normal leaves the lighting alone.
const FLAT_NORMAL = pixel([128, 128, 255], NoColorSpace);
const WHITE = pixel([255, 255, 255], SRGBColorSpace);

async function loadTiling(url: string, edgePx: number, colorSpace: ColorSpace): Promise<Texture> {
  const texture = await loadImageTexture(url, null, edgePx);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = colorSpace;
  texture.anisotropy = 4;
  return texture;
}

function fill(slot: TextureSlot, loading: Promise<Texture>): void {
  loading.then((texture) => {
    slot.value = texture;
    invalidate();
  }, useAppStore.getState().reportError);
}

interface BuiltinSlots {
  map: TextureSlot;
  normalMap: TextureSlot;
  normalRequested: boolean;
}

// Kept for the life of the window: a dozen small pictures shared by all maps.
const builtins = new Map<BuiltinSide, BuiltinSlots>();

function builtinSlots(side: BuiltinSide, relief: boolean): BuiltinSlots {
  let slots = builtins.get(side);
  if (!slots) {
    const info = BUILTIN_SIDES[side];
    const rgb = [1, 3, 5].map((i) => parseInt(info.color.slice(i, i + 2), 16)) as [number, number, number];
    slots = { map: { value: pixel(rgb, SRGBColorSpace) }, normalMap: { value: FLAT_NORMAL }, normalRequested: false };
    fill(slots.map, loadTiling(SIDE_TEXTURE_URLS[side].color, BUILTIN_EDGE_PX, SRGBColorSpace));
    builtins.set(side, slots);
  }
  if (relief && !slots.normalRequested) {
    slots.normalRequested = true;
    fill(slots.normalMap, loadTiling(SIDE_TEXTURE_URLS[side].normal, BUILTIN_EDGE_PX, NoColorSpace));
  }
  return slots;
}

interface OwnEntry {
  slot: TextureSlot;
  refs: number;
  loading: boolean;
  texture: Texture | null;
}

const ownCaches = new WeakMap<Repository, Map<string, OwnEntry>>();

/** Entries stay for the life of the repository: surfaces handed out keep pointing at their slot. */
function ownEntry(repository: Repository, area: AssetRef['area'], path: string): OwnEntry {
  const cache = ownCaches.get(repository) ?? new Map<string, OwnEntry>();
  const key = `${area}:${path}`;
  const entry = cache.get(key) ?? { slot: { value: WHITE }, refs: 0, loading: false, texture: null };
  cache.set(key, entry);
  ownCaches.set(repository, cache);
  return entry;
}

function acquireOwn(repository: Repository, ref: AssetRef): void {
  const entry = ownEntry(repository, ref.area, ref.path);
  entry.refs += 1;
  if (!entry.texture && !entry.loading) {
    entry.loading = true;
    repository.storage
      .assetUrl(ref)
      .then((url) => loadTiling(url, OWN_TEXTURE_EDGE_PX, SRGBColorSpace))
      .then((texture) => {
        if (entry.refs > 0) {
          entry.texture = texture;
          entry.slot.value = texture;
          invalidate();
        } else {
          texture.dispose();
        }
      }, useAppStore.getState().reportError)
      .finally(() => {
        entry.loading = false;
      });
  }
}

function releaseOwn(repository: Repository, ref: AssetRef): void {
  const entry = ownEntry(repository, ref.area, ref.path);
  entry.refs -= 1;
  if (entry.refs === 0 && entry.texture) {
    // A disposed texture still bound would re-upload its closed bitmap.
    entry.slot.value = WHITE;
    entry.texture.dispose();
    entry.texture = null;
  }
}

/**
 * Pictures and tiling of a look, null for the projected battlemap. Built-in pictures load once per window;
 * the DM's own pictures are shared by everything showing them and freed with the last user. The surface
 * object changes only when the look renders differently, so materials are not rebuilt per sync message.
 */
export function useSideSurface(look: SideLook): SideSurface | null {
  const repository = useAppStore((s) => s.repository);
  // Player windows load no settings and keep the defaults.
  const textureSizePx =
    useAppStore((s) => s.settings?.graphics.textureSizePx) ?? defaultGraphicsSettings().textureSizePx;
  const relief = sideReliefAt(textureSizePx);
  const { material, texture } = look;
  const area = texture?.asset.area;
  const path = texture?.asset.path;
  const key = sideLookKey(look);

  useEffect(() => {
    const ref = area && path ? { area, path } : null;
    if (ref) acquireOwn(repository, ref);
    return () => {
      if (ref) releaseOwn(repository, ref);
    };
  }, [repository, area, path]);

  return useMemo(() => {
    let surface: SideSurface | null = null;
    if (texture) {
      const { slot } = ownEntry(repository, texture.asset.area, texture.asset.path);
      surface = {
        key,
        map: slot,
        normalMap: { value: FLAT_NORMAL },
        relief: false,
        sizeFt: texture.sizeFt,
        tint: texture.tint,
        roughness: OWN_ROUGHNESS,
        metalness: 0,
      };
    } else if (material !== 'projected') {
      const { sizeFt, roughness, metalness } = BUILTIN_SIDES[material];
      const slots = builtinSlots(material, relief);
      surface = {
        key: `${key}:${relief}`,
        map: slots.map,
        normalMap: slots.normalMap,
        relief,
        sizeFt,
        tint: '#ffffff',
        roughness,
        metalness,
      };
    }
    return surface;
    // `key` covers every field of the look that the surface reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repository, key, relief]);
}
