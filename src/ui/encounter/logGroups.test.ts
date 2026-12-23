import { describe, expect, it } from 'vitest';
import type { LogEntry } from '@/core/model';
import { COMBAT_ENDED_TEXT } from '../library/encounterStatus';
import { groupLog, splitDetail } from './logGroups';

let next = 0;
function entry(kind: LogEntry['kind'], text: string): LogEntry {
  next += 1;
  return { id: `e${next}`, at: '2026-01-01T12:00:00.000Z', kind, text };
}

const titles = (log: LogEntry[], max = 200) =>
  groupLog(log, max).map((g) => `${g.title}: ${g.entries.map((e) => e.text).join(' | ')}`);

describe('groupLog', () => {
  it('puts setup before round 1 and keeps entries oldest first under their round', () => {
    const log = [
      entry('note', 'Thorin carries a torch'),
      entry('turn', 'Round 1: Goblin 1'),
      entry('roll', 'Goblin 1 misses Thorin'),
      entry('turn', 'Round 1: Thorin'),
      entry('turn', 'Round 2: Goblin 1'),
      entry('damage', 'Goblin 1 takes 5'),
    ];
    expect(titles(log)).toEqual([
      'Before combat: Thorin carries a torch',
      'Round 1: Round 1: Goblin 1 | Goblin 1 misses Thorin | Round 1: Thorin',
      'Round 2: Round 2: Goblin 1 | Goblin 1 takes 5',
    ]);
  });

  it('collects what follows the end of combat until the next fight starts', () => {
    const log = [
      entry('turn', 'Round 1: Goblin 1'),
      entry('xp', 'XP: 50'),
      entry('turn', COMBAT_ENDED_TEXT),
      entry('note', 'Short rest'),
      entry('turn', 'Round 1: Wolf'),
    ];
    expect(titles(log)).toEqual([
      `Round 1: Round 1: Goblin 1 | XP: 50 | ${COMBAT_ENDED_TEXT}`,
      'After combat: Short rest',
      'Round 1: Round 1: Wolf',
    ]);
  });

  it('names the round of the first shown entries when older ones are cut off', () => {
    const log = [entry('turn', 'Round 3: Goblin 1'), entry('roll', 'a'), entry('roll', 'b')];
    expect(titles(log, 2)).toEqual(['Round 3: a | b']);
  });

  it('shows nothing for an empty log', () => {
    expect(groupLog([], 200)).toEqual([]);
  });
});

describe('splitDetail', () => {
  it('mutes the formulas of older attack lines', () => {
    const parts = splitDetail('Goblin 1 · Scimitar: hit 9 = d20 5 + 4 · dmg 3 slashing = 1d6 [1] + 2');
    expect(parts).toEqual([
      { text: 'Goblin 1 · Scimitar: hit 9', detail: false },
      { text: ' = d20 5 + 4', detail: true },
      { text: ' · dmg 3 slashing', detail: false },
      { text: ' = 1d6 [1] + 2', detail: true },
    ]);
  });

  it('mutes dice in parentheses but keeps other parentheses', () => {
    expect(splitDetail('Thorin: initiative 15 (1d20 [12] + 3) (DC 13)')).toEqual([
      { text: 'Thorin: initiative 15', detail: false },
      { text: ' (1d20 [12] + 3)', detail: true },
      { text: ' (DC 13)', detail: false },
    ]);
  });

  it('keeps a plain sentence whole', () => {
    expect(splitDetail('Goblin 1 hits Thorin with Scimitar (18 vs AC 18): 3 slashing')).toEqual([
      { text: 'Goblin 1 hits Thorin with Scimitar (18 vs AC 18): 3 slashing', detail: false },
    ]);
  });
});
