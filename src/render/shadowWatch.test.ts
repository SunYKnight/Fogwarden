import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PointLight, Scene, WebGLCubeRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { ShadowWatch } from './shadowWatch';

/** A torch, a statue casting a shadow and a floor that only receives them, with every shadow map drawn. */
function setup() {
  const scene = new Scene();
  const torch = new PointLight('#ffffff', 3, 40, 0);
  torch.castShadow = true;
  const statue = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  statue.castShadow = true;
  const room = new Group().add(statue);
  const floor = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
  scene.add(torch, room, floor);
  const watch = new ShadowWatch();
  const outdated = () => {
    scene.updateMatrixWorld();
    const result = watch.update(scene);
    scene.traverse((object) => {
      if (object instanceof PointLight && object.castShadow) object.shadow.map ??= new WebGLCubeRenderTarget(1);
    });
    return result;
  };
  outdated();
  return { scene, torch, statue, room, floor, watch, outdated };
}

describe('ShadowWatch', () => {
  it('leaves the shadows alone while neither lights nor casting objects change', () => {
    const { torch, floor, outdated } = setup();
    expect(outdated()).toBe(false);
    torch.color.set('#ff8800');
    floor.position.x = 5;
    expect(outdated()).toBe(false);
  });

  it.each<[string, (s: ReturnType<typeof setup>) => void]>([
    ['a light moves', ({ torch }) => torch.position.set(1, 2, 3)],
    ['a light reaches less far', ({ torch }) => (torch.distance = 10)],
    ['a light goes out', ({ torch }) => (torch.shadow.autoUpdate = false)],
    ['a light stops casting shadows', ({ torch }) => (torch.castShadow = false)],
    ['an object moves with its parent', ({ room }) => (room.position.x = 1)],
    ['an object gets another shape', ({ statue }) => (statue.geometry = new BoxGeometry(2, 2, 2))],
    ['an object gets another material', ({ statue }) => (statue.material = new MeshStandardMaterial())],
    ['an object is peeled away', ({ statue }) => statue.layers.set(31)],
    ['an object is hidden', ({ room }) => (room.visible = false)],
    ['an object is removed', ({ room, statue }) => room.remove(statue)],
    ['an object starts to cast a shadow', ({ floor }) => (floor.castShadow = true)],
  ])('asks for new shadows once when %s', (_what, change) => {
    const state = setup();
    change(state);
    expect(state.outdated()).toBe(true);
    expect(state.outdated()).toBe(false);
  });

  it('draws the map of a light that is off once, then never again for it', () => {
    const { scene, statue, outdated } = setup();
    const spare = new PointLight();
    spare.castShadow = true;
    spare.shadow.autoUpdate = false;
    scene.add(spare);
    expect(outdated()).toBe(true);
    expect(spare.shadow.needsUpdate).toBe(true);
    spare.shadow.needsUpdate = false;
    statue.position.x = 3;
    expect(outdated()).toBe(true);
    expect(spare.shadow.needsUpdate).toBe(false);
  });

  it('asks for every map again after the graphics context was lost', () => {
    const { torch, watch, outdated } = setup();
    torch.shadow.needsUpdate = false;
    watch.reset();
    expect(outdated()).toBe(true);
    expect(torch.shadow.needsUpdate).toBe(true);
    expect(outdated()).toBe(false);
  });
});
