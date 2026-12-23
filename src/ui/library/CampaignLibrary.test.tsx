// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCampaign, createEncounter, defaultSettings } from '@/core/model';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { startAutosave } from '@/state/autosave';
import { useEncounterStore } from '@/state/encounterStore';
import { useActiveEncounter } from '../encounter/useActiveEncounter';
import { ConfirmHost } from '../kit';
import { CampaignDetail } from './CampaignLibrary';

// jsdom has no layout; every rendered control counts as visible.
Element.prototype.checkVisibility ??= () => true;

function Host() {
  useActiveEncounter();
  return (
    <>
      <CampaignDetail campaignId="saga" initialTab="encounters" />
      <ConfirmHost />
    </>
  );
}

describe('deleting what is open on the Play screen', () => {
  let storage: MemoryStorage;
  let stop: () => Promise<void>;
  const filesBelow = (dir: string) => [...storage.files.data.keys()].filter((path) => path.startsWith(dir));

  beforeEach(async () => {
    storage = new MemoryStorage();
    const repository = new Repository(storage);
    await repository.storeCampaign({ ...createCampaign('Saga'), id: 'saga' });
    await repository.storeEncounter({ ...createEncounter('Ambush', 'saga', null), id: 'ambush' });
    const lastEncounter = { campaignId: 'saga', encounterId: 'ambush' };
    useAppStore.setState({ repository, notices: [], settings: { ...defaultSettings(), lastEncounter } });
    stop = startAutosave();
    render(<Host />);
    await waitFor(() => expect(useEncounterStore.getState().encounter?.id).toBe('ambush'));
    // A player's move just before the DM confirms: its save is still due.
    useEncounterStore.getState().update((d) => void (d.name = 'Ambush, round 2'));
  });

  afterEach(async () => {
    await stop();
    cleanup();
    useEncounterStore.getState().close();
  });

  it('leaves no folder of a deleted encounter', async () => {
    const user = userEvent.setup();
    const [, remove] = await screen.findAllByRole('button', { name: 'Delete' });
    await user.click(remove!);
    await user.click(await screen.findByRole('button', { name: 'Delete encounter' }));
    await waitFor(() => expect(screen.queryByText('Ambush')).toBeNull());
    await stop();
    expect(filesBelow('campaigns/saga/encounters')).toEqual([]);
    expect(useEncounterStore.getState().encounter).toBeNull();
  });

  it('leaves no folder of a deleted campaign', async () => {
    const user = userEvent.setup();
    const [remove] = await screen.findAllByRole('button', { name: 'Delete' });
    await waitFor(() => expect(remove).toHaveProperty('disabled', false));
    await user.click(remove!);
    await user.click(await screen.findByRole('button', { name: 'Delete campaign' }));
    await waitFor(() => expect(useAppStore.getState().notices.at(-1)?.message).toBe('Deleted "Saga"'));
    await stop();
    expect(filesBelow('campaigns/saga')).toEqual([]);
  });
});
