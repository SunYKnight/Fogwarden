// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createEncounter, emptyPlayerSheet, noPlayerFeatures } from '@/core/model';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { createPc } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { resetPlayerData, usePlayerDataStore } from '@/sync/playerData';
import { useViewLinksStore } from '@/sync/views';
import { RequestsPanel } from './RequestsPanel';

const thorin = createPc({ name: 'Thorin', armorClass: 16, maxHp: 30, senses: {}, visionSource: true });
const encounter = { ...createEncounter('Ambush', 'c1', null), combatants: [thorin] };
const edit = (id: string, view: string, text: string) => ({
  id,
  view,
  edit: { field: 'hp' as const, value: 7 },
  text,
  before: '30',
});
const notices = () => useAppStore.getState().notices.map((n) => [n.kind, n.message]);

beforeEach(() => {
  useAppStore.setState({ repository: new Repository(new MemoryStorage()), notices: [] });
  useViewLinksStore.setState({ campaignId: 'c1', features: { ...noPlayerFeatures(), sheetEdits: 'approve' } });
  usePlayerDataStore.setState({
    campaignId: 'c1',
    overlays: { [thorin.id]: emptyPlayerSheet() },
    pending: [edit('e1', thorin.id, 'Thorin: HP 30 → 7'), edit('e2', 'elara', 'Elara: HP 30 → 7')],
  });
});

afterEach(() => {
  cleanup();
  useEncounterStore.getState().close();
  useViewLinksStore.setState({ campaignId: null, features: noPlayerFeatures() });
  resetPlayerData();
});

it('keeps a request it cannot apply without an encounter and shows why', async () => {
  render(<RequestsPanel />);
  await userEvent.click(screen.getAllByRole('button', { name: 'Accept' })[0]!);
  const row = await screen.findByRole('group', { name: 'Thorin: HP 30 → 7' });
  await waitFor(() => expect(row.textContent).toContain('no encounter is open'));
  expect(usePlayerDataStore.getState().pending).toHaveLength(2);
});

it('counts with Accept all only what was applied', async () => {
  useEncounterStore.getState().open(encounter, null);
  render(<RequestsPanel />);
  await userEvent.click(screen.getByRole('button', { name: 'Accept all' }));
  await waitFor(() =>
    expect(notices()).toEqual([
      ['success', 'Accepted 1 change'],
      ['error', 'Not applied, still waiting: the character is not in this encounter'],
    ]),
  );
  expect(useEncounterStore.getState().encounter?.combatants[0]!.hp.current).toBe(7);
  expect(screen.queryByRole('group', { name: 'Thorin: HP 30 → 7' })).toBeNull();
  expect(screen.getByRole('group', { name: 'Elara: HP 30 → 7' })).toBeTruthy();
});
