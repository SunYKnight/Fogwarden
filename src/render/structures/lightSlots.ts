import type { MapLight } from '@/core/model';

/** Feet east, up and south in the scene. */
export type WorldPoint = [number, number, number];

export interface PlacedLight {
  light: MapLight;
  position: WorldPoint;
}

export interface LightSlot {
  /** Null keeps the slot's point light dark. */
  lit: PlacedLight | null;
  castShadow: boolean;
}

/**
 * Distributes the burning lights over `count` point lights. Shaders are compiled for the number of point lights
 * and of shadows among them; both depend on `count` and `shadowed` alone, so switching a light compiles nothing.
 * Burning lights come first and get the shadows.
 */
export function lightSlots(lit: PlacedLight[], count: number, shadowed: number): LightSlot[] {
  return Array.from({ length: count }, (_, i) => ({ lit: lit[i] ?? null, castShadow: i < shadowed }));
}
