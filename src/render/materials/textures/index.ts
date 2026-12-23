import { BUILTIN_SIDE_ORDER, type BuiltinSide } from '@/core/sideLooks';

// Bundled with the frontend, so LAN and relay players get them with the page.
const FILES = import.meta.glob<string>('./*.webp', { import: 'default', eager: true });

export interface SideTextureUrls {
  color: string;
  normal: string;
}

function urlsOf(side: BuiltinSide): SideTextureUrls {
  const color = FILES[`./${side}.webp`];
  const normal = FILES[`./${side}-normal.webp`];
  if (!color || !normal) {
    throw new Error(`The ${side} wall texture is missing from the build`);
  }
  return { color, normal };
}

/** Colour and normal map of each built-in wall material: 512 px, tileable, sources in `LICENSE.md`. */
export const SIDE_TEXTURE_URLS = Object.fromEntries(BUILTIN_SIDE_ORDER.map((side) => [side, urlsOf(side)])) as Record<
  BuiltinSide,
  SideTextureUrls
>;
