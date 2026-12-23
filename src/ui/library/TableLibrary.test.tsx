// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { createRandomTable, formatTableFile } from '@/core/tables';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ConfirmHost } from '../kit';
import { TableLibrary } from './TableLibrary';

afterEach(cleanup);

// jsdom has no layout; the dialog asks which controls are visible.
Element.prototype.checkVisibility = () => true;

it('names the pack of a table by its name, in the hint and when a copy is reverted', async () => {
  const user = userEvent.setup();
  const storage = new MemoryStorage();
  const repository = new Repository(storage);
  const table = createRandomTable('loot', 'Loot', '2026-10-10T10:00:00.000Z');
  storage.files.data.set('packs/dungeon-pack/pack.json', JSON.stringify({ id: 'dungeon-pack', name: 'Dungeon Pack' }));
  storage.files.data.set('packs/dungeon-pack/tables/loot.txt', formatTableFile(table));
  useAppStore.setState({ repository, notices: [] });
  await useLibraryStore.getState().refreshAll();
  render(
    <>
      <TableLibrary />
      <ConfirmHost />
    </>,
  );
  await user.click(screen.getByRole('option', { name: /Loot/ }));
  expect(screen.getByText(/^From pack/).textContent).toContain('"Dungeon Pack"');

  await repository.save('table', { ...table, name: 'My loot' });
  await useLibraryStore.getState().refresh('table');
  await user.click(await screen.findByRole('button', { name: 'Revert' }));
  expect(await screen.findByText(/the version from "Dungeon Pack" comes back/)).toBeTruthy();
  await user.click(screen.getAllByRole('button', { name: 'Revert' }).at(-1)!);
  await waitFor(() => expect(storage.files.data.has('library/tables/loot.txt')).toBe(false));
  expect(screen.getByRole('option', { name: /Loot/ })).toBeTruthy();
});
