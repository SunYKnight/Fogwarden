import type { Combatant } from '@/core/model';
import { areasOf, describeAreaLife } from '@/state/areaLifetime';
import { useEncounterStore } from '@/state/encounterStore';
import { Button, Section } from '../kit';
import { EffectBadges } from './AreaBadges';
import { endAreaById } from './areaCommands';
import { useEncounterUi } from './encounterUiStore';

/** Areas this creature cast or threw, with what ends them; the Areas tab has their targets and details. */
export function AreasFrom({ c }: { c: Combatant }) {
  const encounter = useEncounterStore((s) => s.encounter);
  const areas = encounter ? areasOf(encounter, c.id) : [];
  return encounter && areas.length > 0 ? (
    <Section title="Areas it cast or threw">
      <ul className="effect-list">
        {areas.map((m) => (
          <li key={m.id} className="row">
            <span className="swatch" style={{ background: m.color }} />
            <button
              type="button"
              className="grow link-button"
              title="Show in the Areas tab"
              onClick={() => useEncounterUi.setState({ inspectorTab: 'areas', areaTargetsId: m.id })}
            >
              {m.label} <span className="muted small">{describeAreaLife(encounter, m)}</span>
            </button>
            <EffectBadges effect={m.effect} />
            <Button label="End" title={`End ${m.label}`} onClick={() => endAreaById(m.id)} />
          </li>
        ))}
      </ul>
    </Section>
  ) : null;
}
