import { Mesh, PointLight, type Material, type Object3D } from 'three';

/**
 * Tells whether the shadow maps of a scene are out of date, by comparing what they depend on with the last
 * call: lights with their place and range, casting meshes with their place, geometry and materials. Reading
 * the scene instead of being told keeps gizmo drags, loaded models and peeled roofs from being missed.
 */
export class ShadowWatch {
  private readonly seen: (number | string)[] = [];
  private count = 0;
  private cursor = 0;
  private changed = false;
  private lost = false;

  /** `scene` needs current world matrices. */
  update(scene: Object3D): boolean {
    this.cursor = 0;
    this.changed = false;
    scene.traverseVisible(this.visit);
    const changed = this.changed || this.cursor !== this.count;
    this.count = this.cursor;
    this.lost = false;
    return changed;
  }

  /** The graphics context lost the maps: the next update asks for all of them. */
  reset(): void {
    this.lost = true;
  }

  private note(value: number | string): void {
    if (this.seen[this.cursor] !== value) {
      this.seen[this.cursor] = value;
      this.changed = true;
    }
    this.cursor += 1;
  }

  private readonly visit = (object: Object3D): void => {
    if (object instanceof PointLight && object.castShadow) {
      const { shadow } = object;
      this.note(object.id);
      this.note(shadow.autoUpdate ? object.distance : 0);
      if (shadow.autoUpdate) this.notePlace(object);
      // WebGL drops every draw call whose shader has a shadow sampler without
      // a depth texture, so a light that is off gets its map drawn once too.
      if (shadow.map === null || this.lost) {
        shadow.needsUpdate = true;
        this.changed = true;
      }
    } else if (object instanceof Mesh && object.castShadow) {
      this.note(object.id);
      this.note(object.layers.mask);
      this.note(object.geometry.id);
      const material: Material | Material[] = object.material;
      if (Array.isArray(material)) {
        for (const each of material) this.note(each.uuid);
      } else {
        this.note(material.uuid);
      }
      this.notePlace(object);
    }
  };

  private notePlace(object: Object3D): void {
    for (const value of object.matrixWorld.elements) this.note(value);
  }
}
