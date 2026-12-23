import type { BattleMap } from '@/core/model';
import type { SideLook } from '@/core/sideLooks';
import type { Storage } from '@/data/storage';
import { MAX_TEXTURE_PX } from '../loadImageTexture';
import { SIDE_TEXTURE_URLS } from '../materials/textures';
import type { EncodedImage, SideImages } from './mapGlb';

// Maps without a battlemap still get a readable grid.
const BLANK_PX_PER_SQUARE = 100;
// Keeps grid lines and lettering of painted battlemaps free of artefacts.
const JPEG_QUALITY = 0.9;
const DEG = Math.PI / 180;

/** The battlemap seen from above: pixel (0, 0) is the map's north-west corner. */
export interface MapPicture extends EncodedImage {
  pxPerSquare: number;
}

/**
 * Draws the map's squares as one picture, aligned to the grid: the battlemap turned and moved by
 * its calibration over the ground color, at most `MAX_TEXTURE_PX` on the long edge, with the grid
 * lines on request.
 */
export async function renderMapPicture(
  map: BattleMap,
  battlemap: CanvasImageSource | null,
  options: { grid: boolean; mimeType: EncodedImage['mimeType'] },
): Promise<MapPicture> {
  const { grid, image } = map;
  const own = image && battlemap ? grid.pxPerSquare : BLANK_PX_PER_SQUARE;
  const pxPerSquare = Math.min(own, MAX_TEXTURE_PX / Math.max(grid.squaresX, grid.squaresY));
  const width = Math.max(1, Math.round(grid.squaresX * pxPerSquare));
  const height = Math.max(1, Math.round(grid.squaresY * pxPerSquare));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('This system cannot draw images off screen to export the map');
  }
  context.fillStyle = map.terrain.baseColor;
  context.fillRect(0, 0, width, height);
  if (image && battlemap) {
    // Inverse of the calibration: image pixels to map squares at this size.
    const zoom = pxPerSquare / grid.pxPerSquare;
    context.save();
    context.imageSmoothingQuality = 'high';
    context.scale(zoom, zoom);
    context.rotate(-grid.rotationDeg * DEG);
    context.translate(-grid.offsetPx.x, -grid.offsetPx.y);
    context.drawImage(battlemap, 0, 0, image.widthPx, image.heightPx);
    context.restore();
  }
  if (options.grid) {
    context.globalAlpha = grid.opacity;
    context.strokeStyle = grid.color;
    context.lineWidth = Math.max(1, pxPerSquare / 40);
    context.beginPath();
    for (let x = 0; x <= grid.squaresX; x++) {
      context.moveTo(x * pxPerSquare, 0);
      context.lineTo(x * pxPerSquare, height);
    }
    for (let y = 0; y <= grid.squaresY; y++) {
      context.moveTo(0, y * pxPerSquare);
      context.lineTo(width, y * pxPerSquare);
    }
    context.stroke();
  }
  const blob = await canvas.convertToBlob({ type: options.mimeType, quality: JPEG_QUALITY });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: options.mimeType, pxPerSquare };
}

// glTF holds PNG and JPEG only: the bundled WebP pictures, and whatever
// format the DM's own have, are drawn and encoded again.
async function jpegOf(url: string, name: string): Promise<EncodedImage> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`The ${name} texture could not be read (${response.status})`);
  }
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('This system cannot draw images off screen to export the map');
    }
    context.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: JPEG_QUALITY });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: 'image/jpeg' };
  } finally {
    bitmap.close();
  }
}

/** The pictures the 3D view tiles on steep faces showing `look`, which is not the projected battlemap. */
export async function sideImages(look: SideLook, storage: Storage): Promise<SideImages> {
  const { material, texture } = look;
  let images: SideImages;
  if (texture) {
    images = { color: await jpegOf(await storage.assetUrl(texture.asset), texture.name), normal: null };
  } else if (material !== 'projected') {
    const urls = SIDE_TEXTURE_URLS[material];
    images = { color: await jpegOf(urls.color, material), normal: await jpegOf(urls.normal, material) };
  } else {
    throw new Error('The projected battlemap has no side texture');
  }
  return images;
}
