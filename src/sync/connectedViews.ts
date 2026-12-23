import { create } from 'zustand';

/**
 * Player views with a receiver on some transport right now: filled by the desktop's publisher, mirrored to the
 * remote DM. Initiative goes to connected players only, so nobody waits for an empty seat.
 */
export const useConnectedViewsStore = create<{ connected: string[] }>(() => ({ connected: [] }));

/** Sets the connected views (any order); the store changes only when the set does. */
export function setConnectedViews(views: Iterable<string>): void {
  const connected = [...new Set(views)].sort();
  const current = useConnectedViewsStore.getState().connected;
  if (connected.length !== current.length || connected.some((view, i) => view !== current[i])) {
    useConnectedViewsStore.setState({ connected });
  }
}
