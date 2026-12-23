import type { Encounter, LogEntry } from '@/core/model';
import { COMBAT_ENDED_TEXT } from '../library/encounterStatus';
import { useEncounterUi } from './encounterUiStore';

/** Where a fight stands. An ended fight is no phase: the encounter is back in set up for the next one. */
export type CombatPhase = 'setup' | 'combat' | 'wrapup';

/** The phases in the order a fight runs, with the names the DM reads. */
export const COMBAT_PHASES: Record<CombatPhase, string> = { setup: 'Set up', combat: 'Combat', wrapup: 'Wrap up' };

/** The phase of a fight in `round`; `ending`: the DM is ending combat (the End combat dialog is open). */
export function combatPhase(round: number, ending: boolean): CombatPhase {
  let phase: CombatPhase = 'setup';
  if (ending) {
    phase = 'wrapup';
  } else if (round > 0) {
    phase = 'combat';
  }
  return phase;
}

/** The one phase every part of Play shows: the header stepper and the Encounter tab. */
export function useCombatPhase(round: number): CombatPhase {
  return combatPhase(
    round,
    useEncounterUi((s) => s.endCombatOpen),
  );
}

export interface LastFight {
  /** Rounds fought, from the turn lines of the log; null when there are none. */
  rounds: number | null;
  /** XP and loot lines logged when the fight ended. */
  spoils: LogEntry[];
}

/** Turn lines the tracker logs at each turn start: "Round 3: Goblin". */
const ROUND_LINE = /^Round (\d+):/;

const isEnd = (e: LogEntry) => e.kind === 'turn' && e.text === COMBAT_ENDED_TEXT;

/** The fight the DM ended last, read from the log; null before the first one ends and while the next one runs. */
export function lastFight(encounter: Pick<Encounter, 'log' | 'round'>): LastFight | null {
  const { log } = encounter;
  const end = log.findLastIndex(isEnd);
  const start = log.slice(0, Math.max(0, end)).findLastIndex(isEnd);
  const entries = end < 0 ? [] : log.slice(start + 1, end);
  const rounds = Math.max(
    0,
    ...entries.map((e) => (e.kind === 'turn' ? Number(ROUND_LINE.exec(e.text)?.[1] ?? 0) : 0)),
  );
  return end < 0 || encounter.round > 0
    ? null
    : { rounds: rounds > 0 ? rounds : null, spoils: entries.filter((e) => e.kind === 'xp' || e.kind === 'loot') };
}
