import { create } from 'zustand';

/**
 * What the DM lets the player view show besides the map; the publisher sends it with the encounter. Players see
 * the turn order unless the DM hides it: knowing who acts next keeps them ready.
 */
export const usePlayerViewStore = create<{ showTurnOrder: boolean }>(() => ({ showTurnOrder: true }));
