import { Icon } from '../../kit';
import type { BuilderStep, StepId } from './flow';

interface ReviewStepProps {
  steps: BuilderStep[];
  /** Race, classes and background as chosen. */
  lines: string[];
  nameMissing: boolean;
  classMissing: boolean;
  levelingUp: boolean;
  /** Opens a step, with the choice `key` unfolded. */
  onGo: (step: StepId, key: string | null) => void;
  onName: () => void;
}

function Row({ label, where, onClick }: { label: string; where: string; onClick: () => void }) {
  return (
    <button type="button" className="cb-review-row" onClick={onClick}>
      <span className="cb-review-label">{label}</span>
      <span className="muted small">{where}</span>
      <Icon name="chevronRight" size={14} />
    </button>
  );
}

/** Last step: what is still open, each with a way to its step, before the character is created or saved. */
export function ReviewStep({ steps, lines, nameMissing, classMissing, levelingUp, onGo, onName }: ReviewStepProps) {
  const choices = steps.flatMap((step) => step.groups.flatMap((g) => g.choices.map((entry) => ({ step, entry }))));
  const open = choices.filter((c) => c.entry.open);
  const optional = choices.filter((c) => c.entry.choice.optional && c.entry.choice.chosen.every((id) => id === ''));
  const count = open.length + (nameMissing ? 1 : 0) + (classMissing ? 1 : 0);
  return (
    <>
      <section className="cb-group">
        <h4>{levelingUp ? 'After the level-up' : 'Your character'}</h4>
        <p>{lines.length > 0 ? lines.join(' · ') : 'Nothing chosen yet.'}</p>
      </section>
      <section className="cb-group">
        <h4>Still open ({count})</h4>
        {nameMissing && <Row label="The character has no name" where="Summary" onClick={onName} />}
        {classMissing && <Row label="No class chosen" where="Class" onClick={() => onGo('class', null)} />}
        {open.map(({ step, entry }) => (
          <Row
            key={entry.choice.key}
            label={entry.label}
            where={step.label}
            onClick={() => onGo(step.id, entry.choice.key)}
          />
        ))}
        {count === 0 ? (
          <p className="row cb-ok">
            <Icon name="check" size={16} />
            Every required choice is made.
          </p>
        ) : (
          !nameMissing &&
          !classMissing && (
            <p className="muted small">
              Open choices do not block {levelingUp ? 'saving' : 'creating'}: Level up fills them later.
            </p>
          )
        )}
      </section>
      {optional.length > 0 && (
        <details className="cb-group">
          <summary>Optional, not chosen ({optional.length})</summary>
          {optional.map(({ step, entry }) => (
            <Row
              key={entry.choice.key}
              label={entry.label}
              where={step.label}
              onClick={() => onGo(step.id, entry.choice.key)}
            />
          ))}
        </details>
      )}
    </>
  );
}
