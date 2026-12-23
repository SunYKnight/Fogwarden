import { describe, expect, it } from 'vitest';
import type { MapLight } from '@/core/model';
import { lightSlots, type PlacedLight } from './lightSlots';

function placed(id: string): PlacedLight {
  const light: MapLight = {
    id,
    name: id,
    position: { x: 0, y: 0, elevationFt: 5 },
    brightFt: 20,
    dimFt: 20,
    color: '#ffcc88',
    enabled: true,
    attachedTo: null,
  };
  return { light, position: [0, 5, 0] };
}

describe('lightSlots', () => {
  const lights = [placed('torch'), placed('brazier'), placed('lantern')];

  it('keeps the number of lights and of shadows while lights are switched', () => {
    const counts = [lights, lights.slice(1), []].map((lit) => {
      const slots = lightSlots(lit, 3, 2);
      return [slots.length, slots.filter((s) => s.castShadow).length];
    });
    expect(counts).toEqual([
      [3, 2],
      [3, 2],
      [3, 2],
    ]);
  });

  it('gives the shadows to burning lights before dark ones', () => {
    const slots = lightSlots([lights[2]!], 3, 1);
    expect(slots.map((s) => [s.lit?.light.id ?? null, s.castShadow])).toEqual([
      ['lantern', true],
      [null, false],
      [null, false],
    ]);
  });
});
