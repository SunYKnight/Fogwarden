import { describe, expect, it } from 'vitest';
import { takeHint } from './deviceHints';
import { rollHeadline } from './rollHistory';
import { nextUpId } from './turnOrder';

const order = (ids: string[], active: string | null, round = 1) => ({
  round,
  activeCombatantId: active,
  combatants: ids.map((id) => ({ id })) as never[],
});

describe('nextUpId', () => {
  it('names the shown combatant after the current one, wrapping into the next round', () => {
    expect(nextUpId(order(['thorin', 'goblin', 'elara'], 'thorin'))).toBe('goblin');
    expect(nextUpId(order(['thorin', 'goblin', 'elara'], 'elara'))).toBe('thorin');
  });

  it('names nobody outside combat, while the current combatant is hidden or alone', () => {
    expect(nextUpId(order(['thorin', 'goblin'], 'thorin', 0))).toBeNull();
    expect(nextUpId(order(['thorin', 'goblin'], null))).toBeNull();
    expect(nextUpId(order(['thorin'], 'thorin'))).toBeNull();
  });
});

describe('takeHint', () => {
  it('says yes once per device', () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: kept.set.bind(kept) };
    expect(takeHint(storage, 'hint')).toBe(true);
    expect(takeHint(storage, 'hint')).toBe(false);
    expect(takeHint(storage, 'other')).toBe(true);
  });
});

describe('rollHeadline', () => {
  it('keeps who rolled what and drops the result', () => {
    expect(rollHeadline('Thorin rolls Perception 1d20+3: 15 (1d20 [12] + 3 = 15)')).toBe(
      'Thorin rolls Perception 1d20+3',
    );
    expect(rollHeadline('Odd text')).toBe('Odd text');
  });
});
