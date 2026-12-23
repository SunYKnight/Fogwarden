// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SYNC_PROTOCOL_VERSION } from '@/sync/protocol';
import { WebSocketTransport } from '@/sync/wsTransport';
import { PlayerApp } from './PlayerApp';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('asks for a reload once the DM app speaks another version', () => {
  // jsdom has none; popovers place themselves with it.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  const socket = {
    readyState: WebSocket.OPEN,
    send: vi.fn(),
    close: vi.fn(),
    onopen: null as (() => void) | null,
    onmessage: null as ((event: { data: string }) => void) | null,
  };
  const transport = new WebSocketTransport('ws://dm.test/ws', () => socket as unknown as WebSocket);
  render(<PlayerApp transport={transport} lan={transport} uploadTo={null} />);
  act(() => socket.onopen!());
  expect(screen.getByRole('status').textContent).toBe('Waiting for the DM to show a map');
  const message = { protocol: SYNC_PROTOCOL_VERSION + 1, from: 'dm', payload: { type: 'version' } };
  act(() => socket.onmessage!({ data: JSON.stringify(message) }));
  expect(screen.getByRole('status').textContent).toBe('The app was updated; reload this page');
});
