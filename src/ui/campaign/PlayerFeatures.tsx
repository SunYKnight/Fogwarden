import { useId } from 'react';
import { SHEET_EDIT_MODES, type PlayerFeatures } from '@/core/model';
import { Section } from '../kit';
import { MODE_LABELS, PLAYER_FEATURES, type FeatureLine } from './playerFeatureList';

interface RowProps {
  line: FeatureLine;
  features: PlayerFeatures;
  onChange: (patch: Partial<PlayerFeatures>) => void;
}

/** One switch: the control, then right beside it what players get in their words. */
function FeatureRow({ line, features, onChange }: RowProps) {
  const id = useId();
  return (
    <div className="player-feature">
      {line.kind === 'toggle' ? (
        <input
          id={id}
          type="checkbox"
          checked={features[line.key]}
          onChange={(e) => onChange({ [line.key]: e.target.checked })}
        />
      ) : (
        <select
          id={id}
          value={features[line.key]}
          onChange={(e) => onChange({ [line.key]: SHEET_EDIT_MODES.find((m) => m === e.target.value) ?? 'off' })}
        >
          {SHEET_EDIT_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {MODE_LABELS[mode]}
            </option>
          ))}
        </select>
      )}
      <div className="player-feature-text">
        <label htmlFor={id}>{line.label}</label>
        <span className="muted small">{line.hint}</span>
      </div>
    </div>
  );
}

/**
 * What players get on their own links (LAN and online), all off by default so a table group sees no change. The
 * party view never shows any of it.
 */
export function PlayerFeaturesSection(props: {
  features: PlayerFeatures;
  onChange: (patch: Partial<PlayerFeatures>) => void;
}) {
  const { features, onChange } = props;
  return (
    <Section title="What players can do">
      <div className="player-features">
        <p className="muted small">
          On their own links, LAN or online; the party view on a shared screen never shows any of it.
        </p>
        {PLAYER_FEATURES.map((line) => (
          <FeatureRow key={line.key} line={line} features={features} onChange={onChange} />
        ))}
      </div>
    </Section>
  );
}
