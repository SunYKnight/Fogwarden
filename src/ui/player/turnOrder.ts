import type { PlayerEncounter } from '@/sync/protocol';

/**
 * Who acts after the current combatant among those this view is sent, wrapping into the next round; null
 * outside combat, while the current combatant is not shown, or with nobody else to follow.
 */
export function nextUpId(
  encounter: Pick<PlayerEncounter, 'round' | 'activeCombatantId' | 'combatants'>,
): string | null {
  const { combatants } = encounter;
  const index = combatants.findIndex((c) => c.id === encounter.activeCombatantId);
  const next = index >= 0 && encounter.round > 0 ? combatants[(index + 1) % combatants.length] : undefined;
  return next && next.id !== encounter.activeCombatantId ? next.id : null;
}
