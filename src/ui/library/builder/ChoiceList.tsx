import { memo, useEffect, useMemo, useRef } from 'react';
import type { AuroraIndex } from '@/core/import/aurora';
import type { AuroraChoice } from '@/core/import/auroraBuilder';
import { Icon } from '../../kit';
import { optionLabel, type FacetKey } from './elementInfo';
import type { ChoiceGroup, StepChoice } from './flow';
import { OptionPicker } from './OptionPicker';
import type { PickerRow } from './picker';

const SPELL_FACETS: readonly FacetKey[] = ['level', 'school', 'source'];
const ELEMENT_FACETS: readonly FacetKey[] = ['source'];

export interface ChoiceHandlers {
  index: AuroraIndex;
  /** Decides the requirements of single rules against the build, for the detail pane. */
  met: (requirements: string) => boolean;
  onToggle: (key: string) => void;
  onChoose: (choice: AuroraChoice, chosen: string[]) => void;
}

interface ChoiceSectionProps extends ChoiceHandlers {
  entry: StepChoice;
  expanded: boolean;
  /** Its pick button is the accent of the screen. */
  accent: boolean;
}

/** One choice of the build: a line with what is chosen that unfolds into the picker. */
export const ChoiceSection = memo(function ChoiceSection(props: ChoiceSectionProps) {
  const { index, entry, expanded, onToggle, onChoose } = props;
  const { choice, label, open } = entry;
  const section = useRef<HTMLDivElement>(null);
  const picked = useMemo(() => choice.chosen.filter((id) => id !== ''), [choice.chosen]);
  const names = picked.map((id) =>
    optionLabel(choice.options.find((o) => o.id === id)?.name ?? index.get(id)?.attributes.name ?? id),
  );
  const missing = choice.number - picked.length;
  const status = open
    ? choice.number === 1
      ? 'Choose one'
      : `Choose ${missing} more`
    : picked.length === 0
      ? 'Optional'
      : '';

  useEffect(() => {
    if (expanded) {
      section.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [expanded]);

  const pick = (row: PickerRow) => {
    const slot = choice.chosen.indexOf('');
    const chosen = choice.number === 1 ? [row.id] : choice.chosen.map((id, i) => (i === slot ? row.id : id));
    onChoose(choice, chosen);
  };
  const unpick = (row: PickerRow) => {
    // A slot is emptied, not removed: the choices below the other picks keep their place.
    const slot = choice.chosen.lastIndexOf(row.id);
    onChoose(
      choice,
      choice.chosen.map((id, i) => (i === slot ? '' : id)),
    );
  };

  const classes = ['cb-choice', expanded ? 'expanded' : '', open ? 'open' : ''].filter((c) => c !== '').join(' ');
  return (
    <div ref={section} className={classes}>
      <button type="button" className="cb-choice-head" aria-expanded={expanded} onClick={() => onToggle(choice.key)}>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={16} />
        <span className="cb-choice-label">{label}</span>
        <span className="cb-choice-picks">
          {names.map((name, i) => (
            <span key={i} className="badge data" title={name}>
              {name}
            </span>
          ))}
          {status !== '' && <span className={open ? 'cb-choice-open' : 'muted small'}>{status}</span>}
        </span>
      </button>
      {expanded && (
        <OptionPicker
          index={index}
          label={label}
          rows={choice.options}
          blocked={choice.unavailable}
          picked={picked}
          capacity={choice.number}
          repeatable={choice.type === 'Ability Score Improvement'}
          facets={choice.type === 'Spell' ? SPELL_FACETS : ELEMENT_FACETS}
          accent={props.accent}
          pickLabel="Choose"
          met={props.met}
          onPick={pick}
          onUnpick={unpick}
          focusSearch
        />
      )}
    </div>
  );
});

interface ChoiceListProps extends ChoiceHandlers {
  groups: ChoiceGroup[];
  /** Key of the unfolded choice. */
  activeKey: string | null;
  /** The unfolded choice's pick button is the accent of the screen. */
  accent: boolean;
}

/** The choices of a step, grouped ("Level 2"), one unfolded at a time. */
export function ChoiceList({ groups, activeKey, accent, ...handlers }: ChoiceListProps) {
  return (
    <>
      {groups.map((group) => (
        <section key={group.title} className="cb-group">
          {group.title !== '' && <h4>{group.title}</h4>}
          {group.choices.map((entry) => (
            <ChoiceSection
              key={entry.choice.key}
              entry={entry}
              expanded={entry.choice.key === activeKey}
              accent={accent && entry.choice.key === activeKey}
              {...handlers}
            />
          ))}
        </section>
      ))}
    </>
  );
}
