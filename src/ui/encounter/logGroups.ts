import type { LogEntry } from '@/core/model';
import { COMBAT_ENDED_TEXT } from '../library/encounterStatus';

export interface LogGroup {
  /** "Before combat", "Round 2" or "After combat". */
  title: string;
  entries: LogEntry[];
}

export interface TextPart {
  text: string;
  /** Dice and formula detail the log shows muted. */
  detail: boolean;
}

/** Turn lines the tracker logs at each turn start: "Round 3: Goblin". */
const ROUND_LINE = /^Round (\d+):/;

/**
 * Formula pieces of older log lines that keep their dice in the text: "= d20 14 + 3" up to the next " · ",
 * and parentheses holding dice such as "(1d6 [4] + 2)".
 */
const DETAIL = / = [^·]*?(?= · |$)| ?\([^()]*\d*d\d+[^()]*\)/g;

/** Title of the group `entry` starts, or null when it belongs to the current one. */
function groupTitle(entry: LogEntry, current: string | null, ended: boolean): string | null {
  const round = entry.kind === 'turn' ? ROUND_LINE.exec(entry.text)?.[1] : undefined;
  let title = current ?? 'Before combat';
  if (round !== undefined) {
    title = `Round ${round}`;
  } else if (ended) {
    title = 'After combat';
  }
  return title === current ? null : title;
}

/**
 * The last `maxShown` entries, oldest first, under the round they happened in. Groups come from the whole log,
 * so a trimmed view still names the round of its first entries; entries after "Combat ended" go to
 * "After combat" until the next fight's first turn.
 */
export function groupLog(log: readonly LogEntry[], maxShown: number): LogGroup[] {
  const groups: LogGroup[] = [];
  const firstShown = Math.max(0, log.length - maxShown);
  let ended = false;
  log.forEach((entry, index) => {
    const last = groups.at(-1);
    const title = groupTitle(entry, last?.title ?? null, ended);
    const group: LogGroup | undefined = title === null ? last : { title, entries: [] };
    if (group && group !== last) groups.push(group);
    if (group && index >= firstShown) group.entries.push(entry);
    ended = entry.kind === 'turn' ? entry.text === COMBAT_ENDED_TEXT : ended;
  });
  return groups.filter((g) => g.entries.length > 0);
}

/** Splits a log text into readable words and the dice detail older entries carry inline. */
export function splitDetail(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(DETAIL)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index), detail: false });
    parts.push({ text: match[0], detail: true });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), detail: false });
  return parts;
}
