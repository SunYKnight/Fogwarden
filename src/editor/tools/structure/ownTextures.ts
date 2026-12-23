import { useMemo } from 'react';
import { mediaTitle } from '@/core/atmosphere/media';
import { imageSize } from '@/core/imageSize';
import { newId, type MapTexture } from '@/core/model';
import { reducedImageSize } from '@/core/terrain/calibration';
import { useAppStore } from '@/state/appStore';
import { useEditorStore } from '@/state/editorStore';
import type { OwnTextures } from '@/ui/components/SidePicker';
import { editorMap } from './documentEdits';

// The 3D views never show more of a wall texture; players download less.
const MAX_TEXTURE_EDGE_PX = 1024;
const JPEG_QUALITY = 0.9;
// One grid square: a fair first guess for a picture of unknown scale.
const DEFAULT_SIZE_FT = 5;
const NO_TEXTURES: MapTexture[] = [];

/** The picture as picked, or a JPEG of at most `MAX_TEXTURE_EDGE_PX` when it is larger. */
async function fittedPicture(file: File): Promise<{ name: string; bytes: Uint8Array }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const reduced = reducedImageSize(imageSize(bytes), MAX_TEXTURE_EDGE_PX);
  let picture = { name: file.name, bytes };
  if (reduced) {
    const canvas = new OffscreenCanvas(reduced.widthPx, reduced.heightPx);
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('This system cannot draw images off screen to reduce the texture');
    }
    const bitmap = await createImageBitmap(file, {
      resizeWidth: reduced.widthPx,
      resizeHeight: reduced.heightPx,
      resizeQuality: 'high',
    });
    try {
      context.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
    picture = { name: `${mediaTitle(file.name)}.jpg`, bytes: new Uint8Array(await blob.arrayBuffer()) };
  }
  return picture;
}

/** Copies the picture into the open map's assets, so it travels with the map, and lists it as a texture. */
async function importTexture(file: File): Promise<MapTexture> {
  const map = editorMap();
  const id = newId();
  const picture = await fittedPicture(file);
  // The id part keeps two pictures of one name, or the battlemap, apart.
  const fileName = `texture-${id.slice(-6).toLowerCase()}-${picture.name}`;
  const asset = await useAppStore.getState().repository.importMapAsset(map.id, fileName, picture.bytes);
  const texture: MapTexture = { id, name: mediaTitle(file.name), asset, sizeFt: DEFAULT_SIZE_FT, tint: '#ffffff' };
  useEditorStore.getState().edit('Import texture', (d) => {
    d.textures = [...(d.textures ?? []), texture];
  });
  return texture;
}

function updateTexture(id: string, patch: Partial<Pick<MapTexture, 'name' | 'sizeFt' | 'tint'>>): void {
  useEditorStore.getState().edit('Edit texture', (d) => {
    const texture = d.textures?.find((t) => t.id === id);
    if (texture) Object.assign(texture, patch);
  });
}

/** Removes the texture and every reference to it; the picture file stays in the map's assets. */
function removeTexture(id: string): void {
  useEditorStore.getState().edit('Remove texture', (d) => {
    d.textures = d.textures?.filter((t) => t.id !== id);
    for (const wall of d.walls.filter((w) => w.texture === id)) {
      wall.texture = null;
    }
    for (const room of d.rooms.filter((r) => r.roofTexture === id)) {
      room.roofTexture = null;
    }
    if (d.terrain.cliffTexture === id) {
      d.terrain.cliffTexture = null;
    }
  });
}

/** The open map's own wall, roof and cliff textures for the material pickers; edits are undoable. */
export function useOwnTextures(): OwnTextures {
  const textures = useEditorStore((s) => s.map?.textures) ?? NO_TEXTURES;
  return useMemo(
    () => ({ textures, importImage: importTexture, update: updateTexture, remove: removeTexture }),
    [textures],
  );
}

/** `id` when the open map has that texture: tool defaults outlive the map they were chosen on. */
export function knownTexture(id: string | null | undefined): string | null {
  return id && editorMap().textures?.some((t) => t.id === id) ? id : null;
}
