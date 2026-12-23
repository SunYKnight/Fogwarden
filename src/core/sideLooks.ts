import type { BattleMap, MapTexture, Room, SideMaterial, Wall } from './model';

/** A built-in material with pictures; `projected` has none. */
export type BuiltinSide = Exclude<SideMaterial, 'projected'>;

export interface BuiltinSideInfo {
  name: string;
  /** Feet one repeat of the pictures covers. */
  sizeFt: number;
  roughness: number;
  metalness: number;
  /** Mean colour of the picture, shown until it has loaded. */
  color: string;
}

export const BUILTIN_SIDES: Record<BuiltinSide, BuiltinSideInfo> = {
  stone: { name: 'Stone blocks', sizeFt: 6.5, roughness: 0.92, metalness: 0, color: '#7b7368' },
  'dungeon-brick': { name: 'Dungeon brick', sizeFt: 6, roughness: 0.95, metalness: 0, color: '#5d564d' },
  brick: { name: 'Red brick', sizeFt: 5, roughness: 0.9, metalness: 0, color: '#a97452' },
  sandstone: { name: 'Sandstone', sizeFt: 10, roughness: 0.9, metalness: 0, color: '#af9b84' },
  plaster: { name: 'Plaster', sizeFt: 6, roughness: 0.95, metalness: 0, color: '#cbbc9e' },
  timber: { name: 'Timber frame', sizeFt: 8, roughness: 0.9, metalness: 0, color: '#ae9e82' },
  wood: { name: 'Wood planks', sizeFt: 6.5, roughness: 0.85, metalness: 0, color: '#645449' },
  palisade: { name: 'Palisade logs', sizeFt: 4, roughness: 0.9, metalness: 0, color: '#5d4a3f' },
  rock: { name: 'Cave rock', sizeFt: 8, roughness: 0.95, metalness: 0, color: '#867c70' },
  hedge: { name: 'Hedge', sizeFt: 4, roughness: 0.8, metalness: 0, color: '#245515' },
  ice: { name: 'Ice', sizeFt: 6, roughness: 0.25, metalness: 0, color: '#748e9a' },
  // Without an environment to mirror, full metal renders black.
  metal: { name: 'Metal plate', sizeFt: 6.5, roughness: 0.55, metalness: 0.35, color: '#6c625a' },
};

/** Built-in materials in the order pickers show them. */
export const BUILTIN_SIDE_ORDER = Object.keys(BUILTIN_SIDES) as BuiltinSide[];

export const PROJECTED_NAME = 'Battlemap (projected)';

/** Imported walls wear this unless the DM chooses otherwise: neutral and readable on any battlemap. */
export const IMPORTED_WALL_MATERIAL: SideMaterial = 'stone';

/** A surface's stored choice: a built-in material and, optionally, one of the map's own textures. */
export interface SideChoice {
  material: SideMaterial;
  texture: string | null;
}

/** What steep faces show: the DM's own texture when it exists, else the built-in material. */
export interface SideLook {
  material: SideMaterial;
  texture: MapTexture | null;
}

export function sideLook(textures: MapTexture[] | undefined, choice: SideChoice): SideLook {
  const texture = choice.texture ? (textures?.find((t) => t.id === choice.texture) ?? null) : null;
  return { material: choice.material, texture };
}

export function wallChoice(wall: Pick<Wall, 'material' | 'texture'>): SideChoice {
  return { material: wall.material, texture: wall.texture ?? null };
}

export function roofChoice(room: Pick<Room, 'roofMaterial' | 'roofTexture'>): SideChoice {
  return { material: room.roofMaterial, texture: room.roofTexture ?? null };
}

export function cliffChoice(map: Pick<BattleMap, 'terrain'>): SideChoice {
  return { material: map.terrain.cliffMaterial, texture: map.terrain.cliffTexture ?? null };
}

/** True when steep faces keep the battlemap. */
export function isProjected(look: SideLook): boolean {
  return look.texture === null && look.material === 'projected';
}

export function sideLookName(look: SideLook): string {
  const builtin = look.material === 'projected' ? PROJECTED_NAME : BUILTIN_SIDES[look.material].name;
  return look.texture ? look.texture.name : builtin;
}

/** Feet one repeat covers; unused for the projected battlemap. */
export function sideLookSizeFt(look: SideLook): number {
  const builtin = look.material === 'projected' ? 5 : BUILTIN_SIDES[look.material].sizeFt;
  return look.texture ? look.texture.sizeFt : builtin;
}

/** Equal for looks that render alike, whatever objects describe them. */
export function sideLookKey(look: SideLook): string {
  const { texture } = look;
  return texture
    ? `own:${texture.asset.area}:${texture.asset.path}:${texture.sizeFt}:${texture.tint}`
    : `builtin:${look.material}`;
}

/** Every wall of `map` wearing `choice`, e.g. after an import or from the map settings. */
export function withWallLook<T extends Pick<BattleMap, 'walls'>>(map: T, choice: SideChoice): T {
  return { ...map, walls: map.walls.map((w) => ({ ...w, material: choice.material, texture: choice.texture })) };
}
