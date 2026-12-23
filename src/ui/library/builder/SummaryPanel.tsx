import { ABILITIES, type Creature } from '@/core/model';
import { abilityModifier, formatModifier } from '@/core/rules/abilities';
import { creatureResources } from '@/core/rules/resources';
import { creatureProficiency, StatBlock } from '../../creature/StatBlock';
import { Button, Icon } from '../../kit';

interface SummaryPanelProps {
  /** The sheet of the build as it stands. */
  preview: Creature;
  name: string;
  onName: (name: string) => void;
  /** Race, classes with levels and background as chosen so far, e.g. "Wood Elf · Ranger 3 · Outlander". */
  lines: string[];
  /** Id of the name field, so the review can send the focus there. */
  nameId: string;
  fullBlock: boolean;
  onFullBlock: (show: boolean) => void;
}

/** The character at a glance beside every step: name, who it is, the main numbers; the stat block on demand. */
export function SummaryPanel(props: SummaryPanelProps) {
  const { preview, name, onName, lines, fullBlock, onFullBlock } = props;
  const slots = Object.entries(creatureResources(preview).slots);
  const saves = ABILITIES.filter((a) => preview.savingThrows[a] !== undefined);
  const attacks = preview.actions.filter((a) => a.attack !== null);
  return (
    <aside className="cb-summary" aria-label="Character summary">
      <div className="cb-summary-head">
        <div className="cb-portrait" aria-hidden="true">
          <Icon name="user" size={28} />
        </div>
        <div className="col cb-summary-name">
          <label className="muted small" htmlFor={props.nameId}>
            Name
          </label>
          <input
            id={props.nameId}
            className={name.trim() === '' ? 'cb-missing' : undefined}
            placeholder="Character name"
            value={name}
            onChange={(e) => onName(e.target.value)}
          />
        </div>
      </div>
      <p className="cb-summary-lines">{lines.length > 0 ? lines.join(' · ') : 'Nothing chosen yet.'}</p>
      {fullBlock ? (
        <div className="cb-summary-block">
          <StatBlock creature={preview} />
        </div>
      ) : (
        <>
          <div className="cb-tiles">
            <div>
              <span className="muted small">AC</span>
              <strong>{preview.armorClass}</strong>
            </div>
            <div>
              <span className="muted small">HP</span>
              <strong>{preview.hitPoints.average}</strong>
            </div>
            <div>
              <span className="muted small">Speed</span>
              <strong>{preview.speeds.walk ?? 0} ft.</strong>
            </div>
            <div>
              <span className="muted small">Prof.</span>
              <strong>{formatModifier(creatureProficiency(preview))}</strong>
            </div>
          </div>
          <div className="cb-tiles cb-tiles-abilities">
            {ABILITIES.map((ability) => (
              <div key={ability}>
                <span className="muted small">{ability.toUpperCase()}</span>
                <strong>{preview.abilities[ability]}</strong>
                <span className="small">{formatModifier(abilityModifier(preview.abilities[ability]))}</span>
              </div>
            ))}
          </div>
          <dl className="cb-facts">
            <div>
              <dt>Saves</dt>
              <dd>
                {saves.length > 0
                  ? saves.map((a) => `${a.toUpperCase()} ${formatModifier(preview.savingThrows[a]!)}`).join(', ')
                  : 'no proficiency yet'}
              </dd>
            </div>
            <div>
              <dt>Attacks</dt>
              <dd>
                {attacks.length > 0
                  ? attacks.map((a) => (
                      <div key={a.name}>
                        {a.name} {formatModifier(a.attack!.toHit)},{' '}
                        {a.attack!.damage.map((d) => `${d.formula} ${d.type}`).join(' + ')}
                      </div>
                    ))
                  : 'none: equip a weapon'}
              </dd>
            </div>
            {slots.length > 0 && (
              <div>
                <dt>Spell slots</dt>
                <dd>{slots.map(([level, count]) => `level ${level} ×${count}`).join(', ')}</dd>
              </div>
            )}
          </dl>
        </>
      )}
      <Button
        icon={fullBlock ? 'chevronUp' : 'list'}
        label={fullBlock ? 'Short summary' : 'Full stat block'}
        variant="ghost"
        aria-pressed={fullBlock}
        onClick={() => onFullBlock(!fullBlock)}
      />
    </aside>
  );
}
