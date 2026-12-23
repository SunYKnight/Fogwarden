// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newJournalEntry, type JournalEntry } from '@/core/campaign/journal';
import { CampaignFiles, JOURNAL } from '@/data/campaignFiles';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { appendToJournal } from '@/state/journalRecorder';
import { flushPendingWrites, hasPendingWrites } from '@/state/pendingWrites';
import { NotesEditor } from './campaignUi';
import { JournalTab } from './JournalTab';

const notes = (label = 'Session notes') => screen.getByRole<HTMLTextAreaElement>('textbox', { name: label });

afterEach(cleanup);

describe('JournalTab', () => {
  let files: CampaignFiles;
  let entry: JournalEntry;

  beforeEach(async () => {
    const storage = new MemoryStorage();
    useAppStore.setState({ repository: new Repository(storage), notices: [] });
    files = new CampaignFiles(storage, 'saga');
    entry = await files.save(JOURNAL, newJournalEntry([], new Date()));
    render(<JournalTab campaignId="saga" encounters={[]} />);
    await screen.findByRole('textbox', { name: 'Session notes' });
  });

  it('shows lines Play appends while it is open', async () => {
    await act(() => appendToJournal('saga', ['Combat started'], null));
    await waitFor(() => expect(notes().value).toMatch(/^## Timeline\n\n- \S+ Combat started$/));
  });

  it('keeps lines another device appended to the file while notes were being typed', async () => {
    const user = userEvent.setup();
    await user.type(notes(), 'We met Mirt.');
    // Another device writes the file; this tab hears nothing of it.
    await files.save(JOURNAL, { ...entry, body: '## Timeline\n\n- 20:00 Combat started' });
    await user.tab();
    await waitFor(() => expect(notes().value).toContain('Combat started'));
    const { body } = await files.load(JOURNAL, entry.id);
    expect(body).toContain('We met Mirt.');
    expect(body).toContain('- 20:00 Combat started');
    expect(notes().value).toBe(body);
  });

  it('changes only the title when the title is edited after the recorder wrote', async () => {
    const user = userEvent.setup();
    await files.save(JOURNAL, { ...entry, body: 'From the desktop' });
    const title = screen.getByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'The road north');
    await user.tab();
    await waitFor(async () =>
      expect(await files.load(JOURNAL, entry.id)).toMatchObject({ title: 'The road north', body: 'From the desktop' }),
    );
  });

  it('writes an unsaved draft when the app asks for pending writes', async () => {
    const user = userEvent.setup();
    await user.type(notes(), 'Half a sentence');
    expect(hasPendingWrites()).toBe(true);
    await act(() => flushPendingWrites());
    expect((await files.load(JOURNAL, entry.id)).body).toBe('Half a sentence');
  });
});

describe('NotesEditor', () => {
  const editor = (value: string, onCommit: (text: string) => Promise<unknown>) => (
    <NotesEditor value={value} label="Notes" placeholder="" onCommit={onCommit} />
  );

  it('follows an undo outside, but not over an unsaved draft', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn(() => Promise.resolve());
    const view = render(editor('', onCommit));
    await user.type(notes('Notes'), 'typed');
    view.rerender(editor('from outside', onCommit));
    expect(notes('Notes').value).toBe('typed');
    await user.tab();
    view.rerender(editor('typed', onCommit));
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
    view.rerender(editor('', onCommit));
    expect(notes('Notes').value).toBe('');
  });

  it('keeps the text and tries again after a failed save', async () => {
    const user = userEvent.setup();
    useAppStore.setState({ notices: [] });
    const onCommit = vi.fn<(text: string, base: string) => Promise<unknown>>();
    onCommit.mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined);
    render(<NotesEditor value="" label="Notes" placeholder="" onCommit={onCommit} />);
    await user.type(notes('Notes'), 'a');
    await user.tab();
    await waitFor(() => expect(useAppStore.getState().notices).toHaveLength(1));
    await user.type(notes('Notes'), 'b');
    await user.tab();
    await waitFor(() => expect(onCommit).toHaveBeenLastCalledWith('ab', ''));
  });
});
