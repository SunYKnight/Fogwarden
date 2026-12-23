import { useEffect } from 'react';
import { create } from 'zustand';

/** Walls stand this high in the cutaway: tokens behind them stay visible, the floor plan stays readable. */
export const CUTAWAY_WALL_FT = 3;

interface ViewOptions {
  /** The DM's choice, kept for the session. */
  cutaway: boolean;
  /** Views offering the toggle right now; without one the cutaway is off, e.g. in top view. */
  offers: number;
}

/** View options of this window only: never saved with the map, never sent to players. */
export const useViewOptions = create<ViewOptions>(() => ({ cutaway: false, offers: 0 }));

export function toggleCutaway(): void {
  useViewOptions.setState((s) => ({ cutaway: !s.cutaway }));
}

/** Counts the calling component as a view offering the cutaway toggle while it is mounted. */
export function useCutawayOffer(): void {
  useEffect(() => {
    useViewOptions.setState((s) => ({ offers: s.offers + 1 }));
    return () => useViewOptions.setState((s) => ({ offers: s.offers - 1 }));
  }, []);
}

/** Walls are lowered and roofs hidden: the DM turned the cutaway on in a view that offers it. */
export function useCutaway(): boolean {
  return useViewOptions((s) => s.cutaway && s.offers > 0);
}
