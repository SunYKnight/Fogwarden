import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import { GLTFExporter, type GLTFExporterPlugin, type GLTFWriter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { AssetRef, BattleMap, Opening } from '@/core/model';
import { wallCorners } from '@/core/geometry/wallOutline';
import { wallPieces, type WallPiece } from '@/core/geometry/walls';
import {
  BUILTIN_SIDES,
  cliffChoice,
  isProjected,
  roofChoice,
  sideLook,
  sideLookKey,
  sideLookSizeFt,
  wallChoice,
  type SideLook,
} from '@/core/sideLooks';
import type { HeightField } from '@/core/terrain/heightfield';
import { GLASS, IRON, openingFillChoice, openingFrame, WALL_SIDE_SLOPE_DEG } from '../structures/openingShape';
import { roomFloorGeometry, roomRoofGeometry } from '../structures/roomGeometry';
import { buildWallGeometry } from '../structures/wallGeometry';
import { createTerrainGeometry } from '../terrain/terrainGeometry';

export const FEET_TO_METERS = 0.3048;
// Roofs show their material on every face, flat ones included.
const ALL_SIDE_COS = 2;
// The DM's own textures, as in the 3D view.
const OWN_ROUGHNESS = 0.9;
// Exported point lights light their full reach to about this many lux.
const LUX_AT_REACH = 25;
const DEG = Math.PI / 180;
const WALL_SIDE_COS = Math.cos(WALL_SIDE_SLOPE_DEG * DEG);
const UP = new Vector3(0, 1, 0);
const GL_LINEAR = 9729;
const GL_LINEAR_MIPMAP_LINEAR = 9987;
const GL_REPEAT = 10497;
const GL_CLAMP_TO_EDGE = 33071;

export interface EncodedImage {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}

/** Pictures of one side look; `normal` is an OpenGL normal map or null when the look has none. */
export interface SideImages {
  color: EncodedImage;
  normal: EncodedImage | null;
}

/** Pictures and models the export embeds; the app decodes and encodes them, tests pass files. */
export interface MapGlbSources {
  /** The battlemap seen from above, covering exactly the map's squares from its north-west corner. */
  battlemap: EncodedImage;
  /** Called for built-in materials and the map's own textures, never for the projected battlemap. */
  sideImages(look: SideLook): Promise<SideImages>;
  /** A fresh copy of a prop's glTF scene. */
  model(asset: AssetRef): Promise<Object3D>;
}

export interface MapGlbOptions {
  /** Map lights as KHR_lights_punctual point lights. */
  lights: boolean;
}

interface SurfaceImage {
  image: EncodedImage;
  repeat: boolean;
}

/** Embedded pictures of one material. */
interface MaterialImages {
  color: SurfaceImage;
  normal: SurfaceImage | null;
}

/** Materials of one export: the battlemap on top faces, side textures on steep faces. */
class SurfaceMaterials {
  readonly images = new Map<Material, MaterialImages>();
  private readonly battlemapImages: MaterialImages;
  private readonly battlemaps = new Map<boolean, MeshStandardMaterial>();
  private readonly sides = new Map<string, Promise<MeshStandardMaterial>>();

  constructor(private readonly sources: MapGlbSources) {
    this.battlemapImages = { color: { image: sources.battlemap, repeat: false }, normal: null };
  }

  battlemap(doubleSided: boolean): MeshStandardMaterial {
    let material = this.battlemaps.get(doubleSided);
    if (!material) {
      material = new MeshStandardMaterial({
        name: doubleSided ? 'Battlemap (both sides)' : 'Battlemap',
        roughness: 0.95,
        metalness: 0,
        side: doubleSided ? DoubleSide : FrontSide,
      });
      this.images.set(material, this.battlemapImages);
      this.battlemaps.set(doubleSided, material);
    }
    return material;
  }

  /** One material per look that renders alike; `look` is never the projected battlemap. */
  side(look: SideLook): Promise<MeshStandardMaterial> {
    const key = sideLookKey(look);
    let material = this.sides.get(key);
    if (!material) {
      material = this.sources.sideImages(look).then(({ color, normal }) => {
        const builtin = look.material === 'projected' ? null : BUILTIN_SIDES[look.material];
        const created = new MeshStandardMaterial({
          name: `Side ${look.texture ? look.texture.name : look.material}`,
          // glTF multiplies the base colour onto the texture, like the tint.
          color: look.texture ? look.texture.tint : '#ffffff',
          roughness: look.texture || !builtin ? OWN_ROUGHNESS : builtin.roughness,
          metalness: look.texture || !builtin ? 0 : builtin.metalness,
        });
        this.images.set(created, {
          color: { image: color, repeat: true },
          normal: normal && { image: normal, repeat: true },
        });
        return created;
      });
      this.sides.set(key, material);
    }
    return material;
  }
}

interface Surface {
  name: string;
  /** World feet, with normals. */
  geometry: BufferGeometry;
  /** Faces less upright than this cosine use the side material. */
  sideCos: number;
  /** What steep faces show; the projected battlemap covers every face. */
  side: SideLook;
  /**
   * Feet one unit of the geometry's `uv` spans (three.js convention, v up): steep faces tile by it, as
   * walls and door leaves do in the 3D view. Without it they tile through world space.
   */
  uvFt?: [number, number];
  doubleSided?: boolean;
}

/**
 * One mesh like the projected material draws it: top faces get the battlemap by their map position,
 * steeper faces the side texture, one repeat per tile size of the look, by the geometry's `uv` or
 * along their dominant axis. Steep faces get their own vertices, as their texture coordinates differ.
 */
async function surfaceMesh(surface: Surface, map: BattleMap, materials: SurfaceMaterials): Promise<Mesh> {
  const { geometry, sideCos, uvFt } = surface;
  const side = isProjected(surface.side) ? null : surface.side;
  const tileFt = sideLookSizeFt(surface.side);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const ownUv = uvFt ? geometry.getAttribute('uv') : undefined;
  const source = geometry.index
    ? Array.from(geometry.index.array)
    : Array.from({ length: position.count }, (_, i) => i);
  const widthFt = map.grid.squaresX * map.grid.feetPerSquare;
  const heightFt = map.grid.squaresY * map.grid.feetPerSquare;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const shared = new Map<number, number>();
  const add = (i: number, u: number, v: number) => {
    positions.push(position.getX(i), position.getY(i), position.getZ(i));
    normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
    uvs.push(u, v);
    return positions.length / 3 - 1;
  };
  // glTF's v runs down the picture, so heights enter negated.
  const worldUv = (i: number, n: Vector3): [number, number] => {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const [ax, ay, az] = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    const alongX: [number, number] = az >= ay ? [x * Math.sign(n.z), -y] : [x, z];
    return ax >= ay && ax >= az ? [-z * Math.sign(n.x), -y] : alongX;
  };
  const top: number[] = [];
  const steep: number[] = [];
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let t = 0; t + 2 < source.length; t += 3) {
    const corners = [source[t]!, source[t + 1]!, source[t + 2]!];
    a.fromBufferAttribute(position, corners[0]!);
    b.fromBufferAttribute(position, corners[1]!);
    c.fromBufferAttribute(position, corners[2]!);
    const n = c.sub(b).cross(a.sub(b)).normalize();
    const isSteep = side !== null && Math.abs(n.y) < sideCos;
    if (isSteep) {
      for (const i of corners) {
        const [u, v] = ownUv && uvFt ? [ownUv.getX(i) * uvFt[0], -ownUv.getY(i) * uvFt[1]] : worldUv(i, n);
        steep.push(add(i, u / tileFt, v / tileFt));
      }
    } else {
      for (const i of corners) {
        const known = shared.get(i) ?? add(i, position.getX(i) / widthFt, position.getZ(i) / heightFt);
        shared.set(i, known);
        top.push(known);
      }
    }
  }
  const result = new BufferGeometry();
  result.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  result.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3));
  result.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  result.setIndex(new BufferAttribute(new Uint32Array([...top, ...steep]), 1));
  const battlemap = materials.battlemap(surface.doubleSided ?? false);
  const sideMaterial = side === null || steep.length === 0 ? null : await materials.side(side);
  if (sideMaterial) {
    result.addGroup(0, top.length, 0);
    result.addGroup(top.length, steep.length, 1);
  }
  const mesh = new Mesh(result, sideMaterial ? [battlemap, sideMaterial] : battlemap);
  mesh.name = surface.name;
  return mesh;
}

/** Projected props carry the battlemap; their meshes are baked into map space for that. */
function bakedMeshes(model: Object3D): BufferGeometry[] {
  model.updateMatrixWorld(true);
  const geometries: BufferGeometry[] = [];
  model.traverse((child) => {
    if (child instanceof Mesh) {
      const geometry = (child.geometry as BufferGeometry).clone().applyMatrix4(child.matrixWorld);
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      geometries.push(geometry);
    }
  });
  return geometries;
}

/** A closed door, pane or set of bars as the structure layer draws it, baked into map space. */
async function openingObject(
  map: BattleMap,
  terrain: HeightField,
  piece: WallPiece & { opening: Opening },
  materials: SurfaceMaterials,
): Promise<Group> {
  const { wall, opening } = piece;
  const { position, rotationY, shape } = openingFrame(wall, piece, opening, false, terrain);
  const frame = new Matrix4()
    .compose(new Vector3(...position), new Quaternion().setFromAxisAngle(UP, rotationY), new Vector3(1, 1, 1))
    .multiply(
      new Matrix4().compose(
        new Vector3(...shape.position),
        new Quaternion().setFromAxisAngle(UP, shape.rotationY),
        new Vector3(...shape.scale),
      ),
    );
  const side = sideLook(map.textures, openingFillChoice(opening, wall));
  const group = new Group();
  group.name = opening.kind;
  // Arrow slits are only a pick box in the editor; nothing is drawn.
  for (const part of shape.parts.filter((p) => p.material !== 'hit')) {
    const local = new Matrix4().compose(new Vector3(...part.position), new Quaternion(), new Vector3(...part.scale));
    const geometry = new BoxGeometry(1, 1, 1).applyMatrix4(frame.clone().multiply(local));
    // The leaf's uv spans its width and height, as in the 3D view.
    const leaf: Surface = {
      name: opening.kind,
      geometry,
      sideCos: WALL_SIDE_COS,
      side,
      uvFt: [part.scale[0], part.scale[1]],
    };
    group.add(
      part.material === 'fill'
        ? await surfaceMesh(leaf, map, materials)
        : new Mesh(geometry, part.material === 'glass' ? GLASS : IRON),
    );
  }
  return group;
}

async function wallObjects(map: BattleMap, terrain: HeightField, materials: SurfaceMaterials): Promise<Object3D[]> {
  const objects: Object3D[] = [];
  for (const wall of map.walls) {
    const pieces = wallPieces({ walls: [wall], openings: map.openings });
    const geometry = buildWallGeometry(wall, wallCorners(wall, map.walls), pieces, new Set(), terrain);
    const body: Surface = {
      name: 'Wall',
      geometry,
      sideCos: wall.top === 'side' ? ALL_SIDE_COS : WALL_SIDE_COS,
      side: sideLook(map.textures, wallChoice(wall)),
      uvFt: [1, 1],
    };
    objects.push(await surfaceMesh(body, map, materials));
    const filled = pieces.filter((p): p is WallPiece & { opening: Opening } => p.opening !== null);
    for (const piece of filled) {
      const group = await openingObject(map, terrain, piece, materials);
      objects.push(...(group.children.length > 0 ? [group] : []));
    }
  }
  return objects;
}

async function roomObjects(map: BattleMap, terrain: HeightField, materials: SurfaceMaterials): Promise<Object3D[]> {
  const { cliffSlopeDeg } = map.terrain;
  const cliff = sideLook(map.textures, cliffChoice(map));
  const objects: Object3D[] = [];
  for (const room of map.rooms) {
    const name = room.name || 'Room';
    if (room.floorFt !== null) {
      const geometry = roomFloorGeometry(room, terrain);
      const floor = { name: `${name} floor`, geometry, sideCos: Math.cos(cliffSlopeDeg * DEG), side: cliff };
      objects.push(await surfaceMesh(floor, map, materials));
    }
    if (room.roof) {
      const side = sideLook(map.textures, roofChoice(room));
      const geometry = roomRoofGeometry(room, terrain);
      objects.push(await surfaceMesh({ name: `${name} roof`, geometry, sideCos: ALL_SIDE_COS, side }, map, materials));
    }
  }
  return objects;
}

async function propObjects(map: BattleMap, sources: MapGlbSources, materials: SurfaceMaterials): Promise<Object3D[]> {
  const { cliffSlopeDeg } = map.terrain;
  const objects: Object3D[] = [];
  for (const prop of map.props) {
    const group = new Group();
    group.name = prop.name;
    group.position.set(...prop.position);
    group.rotation.set(prop.rotationDeg[0] * DEG, prop.rotationDeg[1] * DEG, prop.rotationDeg[2] * DEG);
    group.scale.set(...prop.scale);
    group.add(await sources.model(prop.asset));
    const side = sideLook(map.textures, cliffChoice(map));
    const sideCos = Math.cos(cliffSlopeDeg * DEG);
    const projected = new Group();
    projected.name = prop.name;
    for (const geometry of prop.projectMap ? bakedMeshes(group) : []) {
      projected.add(await surfaceMesh({ name: prop.name, geometry, sideCos, side }, map, materials));
    }
    objects.push(prop.projectMap ? projected : group);
  }
  return objects;
}

function lightObjects(map: BattleMap): Object3D[] {
  return map.lights
    .filter((l) => l.enabled)
    .map((l) => {
      const reachM = Math.max(1, l.brightFt + l.dimFt) * FEET_TO_METERS;
      // glTF light range and intensity ignore node scale: meters and candela.
      const light = new PointLight(l.color, LUX_AT_REACH * reachM * reachM, reachM, 2);
      light.name = l.name;
      light.position.set(l.position.x, l.position.elevationFt, l.position.y);
      return light;
    });
}

/**
 * The map as the editor shows it, built from the render code's geometry: terrain with the battlemap,
 * walls with their materials, doors, windows and bars closed, room floors and roofs, props, and
 * optionally the lights. Built in feet under one root scaled to meters.
 */
async function buildMapScene(
  map: BattleMap,
  terrain: HeightField,
  sources: MapGlbSources,
  options: MapGlbOptions,
): Promise<{ root: Group; images: Map<Material, MaterialImages> }> {
  const materials = new SurfaceMaterials(sources);
  const { cliffSlopeDeg } = map.terrain;
  const ground = await surfaceMesh(
    {
      name: 'Terrain',
      geometry: createTerrainGeometry(terrain),
      sideCos: Math.cos(cliffSlopeDeg * DEG),
      side: sideLook(map.textures, cliffChoice(map)),
      doubleSided: true,
    },
    map,
    materials,
  );
  const root = new Group();
  root.name = map.name;
  root.scale.setScalar(FEET_TO_METERS);
  root.add(
    ground,
    ...(await wallObjects(map, terrain, materials)),
    ...(await roomObjects(map, terrain, materials)),
    ...(await propObjects(map, sources, materials)),
    ...(options.lights ? lightObjects(map) : []),
  );
  return { root, images: materials.images };
}

/** The exporter's writer as far as plugins that add images use it. */
interface ImageWriter {
  json: { images?: object[]; samplers?: object[]; textures?: object[] };
  processBufferViewImage(blob: Blob): Promise<number>;
}

/** Embeds the already encoded pictures as base color and normal textures, so no canvas re-encodes them. */
function embeddedImages(images: Map<Material, MaterialImages>) {
  return (writer: GLTFWriter): GLTFExporterPlugin => {
    const internals = writer as unknown as ImageWriter;
    const textures = new Map<SurfaceImage, Promise<number>>();
    const write = async ({ image, repeat }: SurfaceImage) => {
      const bufferView = await internals.processBufferViewImage(new Blob([new Uint8Array(image.bytes)]));
      const json = internals.json;
      json.images ??= [];
      json.samplers ??= [];
      json.textures ??= [];
      const source = json.images.push({ mimeType: image.mimeType, bufferView }) - 1;
      const wrap = repeat ? GL_REPEAT : GL_CLAMP_TO_EDGE;
      const sampler =
        json.samplers.push({ magFilter: GL_LINEAR, minFilter: GL_LINEAR_MIPMAP_LINEAR, wrapS: wrap, wrapT: wrap }) - 1;
      return json.textures.push({ source, sampler }) - 1;
    };
    // Materials sharing a picture share its texture.
    const texture = (surface: SurfaceImage) => {
      const index = textures.get(surface) ?? write(surface);
      textures.set(surface, index);
      return index;
    };
    return {
      writeMaterialAsync: async (material, materialDef) => {
        const surface = images.get(material);
        if (surface) {
          const pbr = (materialDef.pbrMetallicRoughness ?? {}) as Record<string, unknown>;
          pbr.baseColorTexture = { index: await texture(surface.color) };
          materialDef.pbrMetallicRoughness = pbr;
          if (surface.normal) {
            (materialDef as Record<string, unknown>).normalTexture = { index: await texture(surface.normal) };
          }
        }
      },
    };
  };
}

/** Binary glTF of the map in meters (see `buildMapScene`); opens in Blender and other 3D tools. */
export async function exportMapGlb(
  map: BattleMap,
  terrain: HeightField,
  sources: MapGlbSources,
  options: MapGlbOptions,
): Promise<Uint8Array> {
  const { root, images } = await buildMapScene(map, terrain, sources, options);
  const exporter = new GLTFExporter().register(embeddedImages(images));
  const result = await exporter.parseAsync(root, { binary: true });
  if (!(result instanceof ArrayBuffer)) {
    throw new Error('The glTF exporter returned JSON instead of a binary file');
  }
  return new Uint8Array(result);
}
