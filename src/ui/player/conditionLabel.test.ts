import { describe, expect, it } from 'vitest';
import { conditionLabel } from './conditionLabel';

describe('conditionLabel', () => {
  it('names exhaustion with the level of the own sheet and other conditions as they are', () => {
    expect(conditionLabel({ exhaustion: 2 }, 'exhaustion')).toBe('exhaustion 2');
    expect(conditionLabel({ exhaustion: 2 }, 'prone')).toBe('prone');
    // Asked for and not yet confirmed: the DM has not told a level.
    expect(conditionLabel({}, 'exhaustion')).toBe('exhaustion');
  });
});
