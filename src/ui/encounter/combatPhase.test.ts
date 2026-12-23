import { describe, expect, it } from 'vitest';
import { createEncounter, type Encounter, type LogEntry } from '@/core/model';
import { COMBAT_ENDED_TEXT } from '../library/encounterStatus';
import { COMBAT_PHASES, combatPhase, lastFight } from './combatPhase';

let nextId = 0;

function entry(kind: LogEntry['kind'], text: string): LogEntry {
  nextId += 1;
  return { id: `log-${nextId}`, at: '2026-01-01T00:00:00.000Z', kind, text };
}

function encounter(patch: Partial<Encounter>): Encounter {
  return { ...createEncounter('Test', 'campaign', null), ...patch };
}

const FOUGHT = [
  entry('turn', 'Round 1: Thorin'),
  entry('damage', 'Thorin hits Goblin'),
  entry('turn', 'Round 2: Goblin'),
  entry('xp', '100 XP, 50 each'),
  entry('loot', 'Loot: 12 gp'),
  entry('turn', COMBAT_ENDED_TEXT),
];

describe('combatPhase', () => {
  it('names the phases in the order a fight runs', () => {
    expect(Object.keys(COMBAT_PHASES)).toEqual(['setup', 'combat', 'wrapup']);
  });

  it('is set up before the first round and combat from round 1', () => {
    expect(combatPhase(encounter({}), false)).toBe('setup');
    expect(combatPhase(encounter({ round: 1 }), false)).toBe('combat');
  });

  it('is wrap up only while the DM ends combat', () => {
    expect(combatPhase(encounter({ round: 3 }), true)).toBe('wrapup');
    expect(combatPhase(encounter({ round: 0, log: FOUGHT }), false)).toBe('setup');
  });
});

describe('lastFight', () => {
  it('is null before a fight has ended', () => {
    expect(lastFight(encounter({}))).toBeNull();
    expect(lastFight(encounter({ round: 2, log: FOUGHT.slice(0, 3) }))).toBeNull();
  });

  it('reports the rounds and the spoils of the ended fight', () => {
    const fight = lastFight(encounter({ log: [...FOUGHT, entry('note', 'Short rest')] }));
    expect(fight?.rounds).toBe(2);
    expect(fight?.spoils.map((e) => e.text)).toEqual(['100 XP, 50 each', 'Loot: 12 gp']);
  });

  it('counts only the last of several fights', () => {
    const second = [entry('turn', 'Round 1: Orc'), entry('loot', 'Loot: a key'), entry('turn', COMBAT_ENDED_TEXT)];
    const fight = lastFight(encounter({ log: [...FOUGHT, ...second] }));
    expect(fight?.rounds).toBe(1);
    expect(fight?.spoils.map((e) => e.text)).toEqual(['Loot: a key']);
  });

  it('has no rounds when combat ended before a turn was logged', () => {
    expect(lastFight(encounter({ log: [entry('turn', COMBAT_ENDED_TEXT)] }))).toEqual({ rounds: null, spoils: [] });
  });

  it('is hidden while the next fight runs', () => {
    expect(lastFight(encounter({ round: 1, log: FOUGHT }))).toBeNull();
  });
});
