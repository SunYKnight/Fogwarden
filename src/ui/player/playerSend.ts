import type { SyncPayload, SyncTransport } from '@/sync/protocol';
import { usePlayerStore } from './playerStore';

/** Sends to the DM; false when it could not leave, so the caller keeps what the player entered. */
export type PlayerSend = (payload: SyncPayload) => boolean;

/** Sends over `transport` and tells the player when something did not leave. */
export function createPlayerSend(transport: Pick<SyncTransport, 'send'>): PlayerSend {
  return (payload) => {
    const sent = transport.send(payload);
    // Notes stay queued on this page, and the Notes tab says so.
    if (!sent && payload.type !== 'note') {
      usePlayerStore.getState().receive({ type: 'notice', text: 'Not sent: no connection to the DM' });
    }
    return sent;
  };
}
