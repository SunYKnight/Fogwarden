// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PlayerSheet, SyncPayload } from '@/sync/protocol';
import { PlayerChat, PlayerNotice } from './PlayerChat';
import { createPlayerSend } from './playerSend';
import { PlayerSheetTab } from './PlayerSheet';
import { usePlayerStore } from './playerStore';

const sheet: PlayerSheet = {
  id: 'thorin',
  name: 'Thorin',
  hp: { current: 10, max: 10, temp: 0 },
  armorClass: 10,
  speeds: {},
  conditions: [],
  concentrating: false,
  deathSaves: null,
  slots: [],
};
const initial = usePlayerStore.getState();
let online = false;
const sent: SyncPayload[] = [];
const send = createPlayerSend({
  send: (payload) => {
    if (online) sent.push(payload);
    return online;
  },
});

beforeEach(() => {
  online = false;
  sent.length = 0;
  // jsdom has no layout to scroll in.
  Element.prototype.scrollIntoView = vi.fn();
  usePlayerStore.setState({ ...initial, online: false, notes: 'Old' }, true);
});

afterEach(cleanup);

it('keeps a chat line in the box while disconnected and says it was not sent', async () => {
  render(
    <>
      <PlayerChat canWrite send={send} />
      <PlayerNotice />
    </>,
  );
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message' });
  await userEvent.type(box, 'Behind you!{Enter}');
  expect(box.value).toBe('Behind you!');
  expect(screen.getByRole('status').textContent).toContain('Not sent');
  online = true;
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(box.value).toBe('');
  expect(sent).toEqual([{ type: 'chat', text: 'Behind you!', to: 'all' }]);
});

it('shows notes as unsaved while disconnected, also in a reopened tab, until the DM holds them', async () => {
  const dice = { roll: vi.fn(), mode: 'normal' as const, setMode: vi.fn(), share: null };
  render(<PlayerSheetTab sheet={sheet} flags={{ notes: true }} send={send} dice={dice} />);
  const openNotes = async () => {
    await userEvent.click(screen.getByRole('tab', { name: 'Notes' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Write' }));
  };
  const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Notes' });
  await openNotes();
  await userEvent.type(box(), ' and new');
  await userEvent.tab();
  await screen.findByText(/Not saved yet/);
  expect(screen.getByText('Saving…')).toBeTruthy();
  await userEvent.click(screen.getByRole('tab', { name: 'Combat' }));
  await openNotes();
  expect(box().value).toBe('Old and new');

  online = true;
  const { receive, resendNote } = usePlayerStore.getState();
  act(() => {
    usePlayerStore.setState({ online: true });
    // The resend after a reconnect still carries the old text.
    receive({ type: 'notes', text: 'Old' });
    resendNote(send);
  });
  expect(sent).toEqual([{ type: 'note', text: 'Old and new' }]);
  act(() => receive({ type: 'notes', text: 'Old and new' }));
  await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
  expect(screen.queryByText(/Not saved yet/)).toBeNull();
  act(() => resendNote(send));
  expect(sent).toHaveLength(1);
});
