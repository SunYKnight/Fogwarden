/** Rolls the Dice tab keeps, newest first. */
export const KEPT_ROLLS = 30;
// A roll's answer and its chat line arrive within a few messages of each other.
const PAIR_WINDOW = 5;

/**
 * A roll this view saw: `own` from the DM's answer to this view, `chat` another character's (or this view's)
 * roll shared through the chat, `both` this view's shared roll once both arrived.
 */
export interface SeenRoll {
  id: string;
  text: string;
  total: number | null;
  via: 'own' | 'chat' | 'both';
}

/**
 * Adds `roll` as the newest; `fresh` says whether it is new to this view. A chat line already kept (a resend)
 * changes nothing, and this view's own shared roll merges its answer and its chat line into one entry,
 * whichever came first.
 */
export function addSeenRoll(history: SeenRoll[], roll: SeenRoll): { history: SeenRoll[]; fresh: boolean } {
  const known = history.some((r) => r.id === roll.id);
  const pair = history
    .slice(0, PAIR_WINDOW)
    .findIndex((r) => r.text === roll.text && r.via !== 'both' && r.via !== roll.via);
  const merged = pair >= 0 ? history.map((r, i) => (i === pair ? { ...r, via: 'both' as const } : r)) : null;
  return known
    ? { history, fresh: false }
    : merged
      ? { history: merged, fresh: false }
      : { history: [roll, ...history].slice(0, KEPT_ROLLS), fresh: true };
}

/** Who rolled what, without the result: "Thorin rolls Perception 1d20+3" of "…: 15 (1d20 [12] + 3 = 15)". */
export function rollHeadline(text: string): string {
  const end = text.lastIndexOf(': ');
  return end > 0 ? text.slice(0, end) : text;
}
