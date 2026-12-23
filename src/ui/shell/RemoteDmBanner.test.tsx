// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useRemoteDmStore } from '@/sync/dmMirror';
import { RemoteDmBanner } from './RemoteDmBanner';

afterEach(cleanup);

it('offers a reload instead of a reconnect once the desktop app runs another version', () => {
  useRemoteDmStore.setState({ connected: true, synced: false, outdated: true });
  render(<RemoteDmBanner host="desktop:7717" />);
  expect(screen.getByRole('status').textContent).toContain('The desktop app was updated; reload this page');
  expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull();
});
