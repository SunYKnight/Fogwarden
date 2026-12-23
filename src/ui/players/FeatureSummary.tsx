import { useEffect, useState } from 'react';
import { useAppStore } from '@/state/appStore';
import { useViewLinksStore } from '@/sync/views';
import { featureSummary } from '../campaign/playerFeatureList';
import { Button, Icon } from '../kit';

/** Name of the campaign, read once per id; null while unknown. */
function useCampaignName(campaignId: string | null): string | null {
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const [named, setNamed] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    let live = true;
    if (campaignId !== null) {
      repository.listCampaigns().then(({ campaigns }) => {
        const name = campaigns.find((c) => c.id === campaignId)?.name;
        if (live && name !== undefined) setNamed({ id: campaignId, name });
      }, reportError);
    }
    return () => {
      live = false;
    };
  }, [repository, reportError, campaignId]);
  return named !== null && named.id === campaignId ? named.name : null;
}

/**
 * What players of the linked campaign may do on their own links, in one line, with the way to its Party tab where
 * the switches are; `onOpen` makes room before leaving, e.g. closes a popover.
 */
export function FeatureSummary({ onOpen }: { onOpen?: () => void }) {
  const navigate = useAppStore((s) => s.navigate);
  const campaignId = useViewLinksStore((s) => s.campaignId);
  const features = useViewLinksStore((s) => s.features);
  const name = useCampaignName(campaignId);
  const on = featureSummary(features);
  return (
    <div className="players-line feature-summary">
      <Icon name="users" size={20} />
      <div className="players-line-text">
        <strong>What players can do{name ? ` in ${name}` : ''}</strong>
        <span className="muted small">
          {campaignId === null
            ? 'Open an encounter of a campaign to choose it.'
            : on.length === 0
              ? 'See the map, roll dice and point: nothing more is on.'
              : on.join(' · ')}
        </span>
      </div>
      {campaignId !== null && (
        <Button
          icon="edit"
          label="Change"
          title="The switches are on the campaign's Party tab"
          onClick={() => {
            onOpen?.();
            navigate({ page: 'campaigns', campaignId, tab: 'party' });
          }}
        />
      )}
    </div>
  );
}
