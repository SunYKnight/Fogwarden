import type { CampaignTab } from '@/state/appStore';
import { CampaignDetail, CampaignList } from '../library/CampaignLibrary';

export function CampaignsPage({ campaignId, tab }: { campaignId: string | null; tab?: CampaignTab }) {
  return campaignId ? (
    <CampaignDetail key={`${campaignId}:${tab ?? ''}`} campaignId={campaignId} initialTab={tab} />
  ) : (
    <CampaignList />
  );
}
