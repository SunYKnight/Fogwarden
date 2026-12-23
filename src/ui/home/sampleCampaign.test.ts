import { describe, expect, it } from 'vitest';
import { createCampaign, type PartyMember } from '@/core/model';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { ensureSampleParty } from './sampleCampaign';
import { SAMPLE_CAMPAIGN_ID } from './sampleContent';
import { SAMPLE_CHARACTERS, SAMPLE_PARTY } from './sampleParty';

async function sampleWithParty(party: PartyMember[]) {
  const repository = new Repository(new MemoryStorage());
  await repository.saveCampaign({ ...createCampaign('Sample'), id: SAMPLE_CAMPAIGN_ID, notes: 'Mine', party });
  await ensureSampleParty(repository);
  const { campaigns } = await repository.listCampaigns();
  return { repository, campaign: campaigns.find((c) => c.id === SAMPLE_CAMPAIGN_ID)! };
}

describe('ensureSampleParty', () => {
  it('fills an empty party with the sample characters and writes them into the compendium', async () => {
    const { repository, campaign } = await sampleWithParty([]);
    expect(campaign.party).toEqual(Object.values(SAMPLE_PARTY));
    expect(campaign.notes).toBe('Mine');
    expect(await repository.sourceOf('creature', SAMPLE_CHARACTERS.elara.creature.id)).not.toBeNull();
  });

  it("keeps the DM's party", async () => {
    const party = [{ id: 'm1', creature: { area: 'data' as const, id: 'my-hero' }, player: 'Ann' }];
    const { repository, campaign } = await sampleWithParty(party);
    expect(campaign.party).toEqual(party);
    expect(await repository.sourceOf('creature', SAMPLE_CHARACTERS.elara.creature.id)).toBeNull();
  });

  it('does nothing without a sample campaign', async () => {
    const repository = new Repository(new MemoryStorage());
    await ensureSampleParty(repository);
    expect((await repository.listCampaigns()).campaigns).toEqual([]);
  });
});
