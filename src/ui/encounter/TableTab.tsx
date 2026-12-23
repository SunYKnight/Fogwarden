import type { PlayerPrivacy } from '@/core/model';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { useDmCameraStore } from '@/sync/cameraStore';
import { usePlayerViewStore } from '@/sync/playerViewStore';
import { CheckboxField, SelectField } from '../components/fields';
import { Section } from '../kit';
import { ScenePanel } from '../sound/SceneMenu';
import { SoundPanel } from '../sound/SoundMenu';
import { PlayerMovesToggle } from './PlayerMovesToggle';
import { ShowPanel } from './ShowMenu';

const ENEMY_NAMES: Record<PlayerPrivacy['enemyNames'], string> = {
  real: 'Real names',
  numbered: 'Enemy 1, Enemy 2 …',
  none: 'No names',
};

function setPrivacy(patch: Partial<PlayerPrivacy>) {
  const { settings, setSettings, reportError } = useAppStore.getState();
  if (settings) setSettings({ ...settings, playerPrivacy: { ...settings.playerPrivacy, ...patch } }).catch(reportError);
}

/** Table tab: what the players see and hear, beside the map itself. */
export function TableTab() {
  const movesAllowed = useEncounterStore((s) => s.encounter?.playersMoveTokens ?? false);
  const campaignId = useEncounterStore((s) => s.encounter?.campaignId);
  const push = useDmCameraStore((s) => s.push);
  const setPush = useDmCameraStore((s) => s.setPush);
  const showTurnOrder = usePlayerViewStore((s) => s.showTurnOrder);
  const privacy = useAppStore((s) => s.settings?.playerPrivacy);
  return (
    <div className="col table-tab">
      <Section title="Players" collapsible>
        <PlayerMovesToggle allowed={movesAllowed} />
        <CheckboxField label="Push my camera to players" value={push} onChange={setPush} />
        <CheckboxField
          label="Show turn order to players"
          value={showTurnOrder}
          onChange={(v) => usePlayerViewStore.setState({ showTurnOrder: v })}
        />
        {privacy && (
          <>
            <SelectField
              label="Enemy names for players"
              value={privacy.enemyNames}
              options={Object.keys(ENEMY_NAMES) as PlayerPrivacy['enemyNames'][]}
              format={(names) => ENEMY_NAMES[names]}
              onChange={(enemyNames) => setPrivacy({ enemyNames })}
            />
            {privacy.enemyNames !== 'real' && (
              <p className="muted small">
                A token picture can still give a creature away, on screen and by its file name in the browser.
              </p>
            )}
            <CheckboxField
              label="Show enemy health to players"
              value={privacy.enemyHealth}
              onChange={(enemyHealth) => setPrivacy({ enemyHealth })}
            />
          </>
        )}
      </Section>
      <Section title="Sound" collapsible>
        <SoundPanel />
      </Section>
      <Section title="Show to players" collapsible>
        {campaignId !== undefined && <ShowPanel campaignId={campaignId} />}
      </Section>
      <Section title="Scene" collapsible>
        <ScenePanel />
      </Section>
    </div>
  );
}
