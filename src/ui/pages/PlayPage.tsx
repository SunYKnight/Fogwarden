import { useAppStore } from '@/state/appStore';
import { EncounterPage } from '../encounter/EncounterPage';
import { Button, EmptyState, Section } from '../kit';
import { openNewEncounter } from '../library/compendiumUi';
import { RequestsPanel, useRequestCount } from '../players/RequestsPanel';

/** The running encounter; without one, points to where encounters are started and lists waiting requests. */
export function PlayPage() {
  const locator = useAppStore((s) => s.settings?.lastEncounter ?? null);
  const navigate = useAppStore((s) => s.navigate);
  const requests = useRequestCount();
  return locator ? (
    <EncounterPage key={locator.encounterId} campaignId={locator.campaignId} encounterId={locator.encounterId} />
  ) : (
    <div className="page-frame">
      <EmptyState
        icon="swords"
        title="No encounter running"
        action={
          <div className="row">
            <Button icon="plus" label="New encounter" variant="primary" onClick={() => openNewEncounter(null)} />
            <Button
              icon="swords"
              label="Go to campaigns"
              onClick={() => navigate({ page: 'campaigns', campaignId: null })}
            />
          </div>
        }
      >
        Start or resume an encounter from a campaign; it then stays here while you look things up elsewhere.
      </EmptyState>
      {/* The Inspector's Requests tab needs an encounter; these may not. */}
      {requests > 0 && (
        <div className="play-requests">
          <Section title="Requests">
            <RequestsPanel />
          </Section>
        </div>
      )}
    </div>
  );
}
