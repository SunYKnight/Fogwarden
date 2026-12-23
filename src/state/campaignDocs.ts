import { serialQueue } from '@/ui/library/serialQueue';
import { trackWrites } from './pendingWrites';

/**
 * Orders all work on campaign documents (journal, people and places, quests, calendar): the journal recorder and
 * the open tabs change the same files, so each change must read what the previous one stored.
 */
export const inCampaignQueue = serialQueue();
const track = trackWrites();

/** Queues a change; `write` reads the file it changes itself. */
export function queueCampaignWrite<R>(write: () => Promise<R>): Promise<R> {
  return track(inCampaignQueue(write));
}

const listeners = new Set<() => void>();

/** Calls `listener` when campaign documents changed outside the open tab; returns the unsubscribe function. */
export function onCampaignDocsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tells open tabs to read their documents again: the recorder or another DM device wrote some. */
export function campaignDocsChanged(): void {
  for (const listener of listeners) {
    listener();
  }
}
