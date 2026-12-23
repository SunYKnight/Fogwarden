import type { Encounter } from '@/core/model';
import { usePlayerUploadStore } from '@/state/playerUploadStore';
import { useViewLinksStore } from '@/sync/views';
import { Tabs, type TabSpec } from '../kit';
import { RequestsPanel, useRequestCount } from '../players/RequestsPanel';
import { ChatPanel } from './ChatPanel';
import { DiceRoller } from './DiceRoller';
import { EncounterOverview } from './EncounterOverview';
import { useEncounterUi, type InspectorTab } from './encounterUiStore';
import { LogPanel } from './LogPanel';
import { MarkerPanel } from './MarkerPanel';
import { TableTab } from './TableTab';

/** Right column of Play: the encounter as a whole, one tab at a time; creatures live in the dock. */
export function Inspector({ encounter, hasMap }: { encounter: Encounter; hasMap: boolean }) {
  const chosen = useEncounterUi((s) => s.inspectorTab);
  const requests = useRequestCount();
  // Only campaigns where the DM reviews something need the tab.
  const reviewing = useViewLinksStore(
    ({ features }) => [features.sheetEdits, features.selfEffects].includes('approve') || features.uploads,
  );
  const kept = usePlayerUploadStore((s) => s.accepted.length > 0);
  const shown = { areas: hasMap, requests: reviewing || kept || requests > 0 };
  const tab = (chosen === 'areas' || chosen === 'requests') && !shown[chosen] ? 'encounter' : chosen;

  // Table sits next to Encounter: outside fights it is the most used tab.
  const tabs: TabSpec<InspectorTab>[] = [
    { id: 'encounter', label: 'Encounter', icon: 'flag' },
    { id: 'table', label: 'Table', icon: 'users' },
    { id: 'dice', label: 'Dice', icon: 'dice' },
    { id: 'log', label: 'Log', icon: 'list' },
    { id: 'chat', label: 'Chat', icon: 'chat' },
    { id: 'areas', label: 'Areas', icon: 'area', badge: String(encounter.markers.length) },
    { id: 'requests', label: 'Requests', icon: 'inbox', badge: requests > 0 ? String(requests) : undefined },
  ];

  return (
    <aside className="play-inspector" aria-label="Inspector">
      <Tabs
        tabs={tabs.filter((t) => (t.id === 'areas' || t.id === 'requests' ? shown[t.id] : true))}
        value={tab}
        onChange={(id) => useEncounterUi.setState({ inspectorTab: id })}
        label="Inspector"
      />
      <div className="inspector-body" role="tabpanel">
        {tab === 'encounter' && <EncounterOverview encounter={encounter} />}
        {tab === 'table' && <TableTab encounter={encounter} />}
        {tab === 'dice' && <DiceRoller />}
        {tab === 'log' && <LogPanel encounter={encounter} />}
        {tab === 'chat' && <ChatPanel encounter={encounter} />}
        {tab === 'areas' && <MarkerPanel encounter={encounter} />}
        {tab === 'requests' && <RequestsPanel />}
      </div>
    </aside>
  );
}
