import { useMemo, useState } from 'react';
import type { AuroraIndex } from '@/core/import/aurora';
import {
  auroraHitDie,
  auroraHitPointLevels,
  CLASS_KEY,
  type AuroraBuildInput,
  type AuroraChoice,
  type AuroraExpansion,
} from '@/core/import/auroraBuilder';
import { AURORA_OPTIONS } from '@/core/import/auroraBuiltins';
import type { AuroraElements } from '@/data/auroraBuilder';
import { Button } from '../../kit';
import { ChoiceList, ChoiceSection, type ChoiceHandlers } from './ChoiceList';
import {
  classCounts,
  MAX_LEVEL,
  multiclassOptions,
  withClassLevels,
  withStartingClass,
  type ChoiceGroup,
  type StepChoice,
} from './flow';
import { WholeNumberInput } from './WholeNumberInput';

/** Key of the picker that adds a class; no choice of the build has it. */
export const MULTICLASS_KEY = 'multiclass';

interface ClassPanelProps {
  elements: AuroraElements;
  build: AuroraBuildInput;
  expansion: AuroraExpansion;
  /** Hit points of the sheet, Constitution included. */
  hitPoints: number;
  /** Key of the unfolded picker. */
  activeKey: string | null;
  met: ChoiceHandlers['met'];
  onToggle: (key: string) => void;
  onClasses: (classes: string[]) => void;
  onAverageHp: (average: boolean) => void;
  onHpRoll: (level: number, value: number) => void;
}

interface HitPointsProps {
  index: AuroraIndex;
  build: AuroraBuildInput;
  total: number;
  /** Levels the character had before the level-up; they fold away. */
  earlier: number;
  onAverage: (average: boolean) => void;
  onRoll: (level: number, value: number) => void;
}

function HitPoints({ index, build, total, earlier, onAverage, onRoll }: HitPointsProps) {
  const [showEarlier, setShowEarlier] = useState(earlier === 0);
  const average = AURORA_OPTIONS.averageHp.id in build.options;
  const levels = auroraHitPointLevels(index, build);
  const shown = showEarlier ? levels : levels.slice(earlier);
  return (
    <section className="cb-group">
      <div className="row wrap">
        <h4>Hit points</h4>
        <div className="segmented" role="group" aria-label="Hit points per level">
          <Button label="Average" active={average} onClick={() => onAverage(true)} />
          <Button label="Rolled" active={!average} onClick={() => onAverage(false)} />
        </div>
        <span className="spacer" />
        <span>
          <strong>{total}</strong> hit points with Constitution
        </span>
      </div>
      <table className="cb-hp-table">
        <tbody>
          {shown.map((level) => {
            const name = index.get(level.classId)?.attributes.name ?? 'Class';
            const fallback = level.die / 2 + 1;
            return (
              <tr key={level.level} className={level.level <= earlier ? 'muted' : undefined}>
                <th scope="row">Level {level.level}</th>
                <td>
                  {name} {level.classLevel}
                </td>
                <td>d{level.die}</td>
                <td>
                  {level.fixed || average ? (
                    <>
                      <strong>{level.gain}</strong>{' '}
                      <span className="muted small">{level.fixed ? 'full die at level 1' : 'average'}</span>
                    </>
                  ) : (
                    <span className="row">
                      <WholeNumberInput
                        className="cb-number"
                        label={`Hit points rolled at level ${level.level}`}
                        value={level.roll}
                        min={1}
                        max={level.die}
                        placeholder={String(fallback)}
                        onChange={(value) => onRoll(level.level, value)}
                      />
                      <Button
                        icon="dice"
                        label={`Roll d${level.die}`}
                        onClick={() => onRoll(level.level, 1 + Math.floor(Math.random() * level.die))}
                      />
                      {level.roll === null && <span className="muted small">counts as {fallback} until rolled</span>}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {earlier > 0 && (
        <Button
          variant="ghost"
          icon={showEarlier ? 'chevronUp' : 'chevronDown'}
          label={showEarlier ? 'Hide earlier levels' : `Show levels 1–${earlier}`}
          onClick={() => setShowEarlier(!showEarlier)}
        />
      )}
    </section>
  );
}

/** The "add a class" picker as a choice: the classes the multiclass rules allow, the others with the reason. */
function useMulticlassEntry(
  props: Pick<ClassPanelProps, 'elements' | 'build' | 'expansion'>,
  label: string,
): StepChoice {
  const { elements, build, expansion } = props;
  return useMemo(() => {
    const choice: AuroraChoice = {
      key: MULTICLASS_KEY,
      name: label,
      type: 'Class',
      number: 1,
      optional: true,
      origin: '',
      characterLevel: 1,
      ...multiclassOptions(elements.byType, build, expansion),
      classId: null,
      chosen: [''],
    };
    return { choice, label, open: false };
  }, [elements, build, expansion, label]);
}

/** Starting class, levels per class with further classes, and the hit points per level. */
export function ClassStep(props: ClassPanelProps) {
  const { elements, build, expansion, activeKey, met, onToggle, onClasses } = props;
  const { index } = elements;
  const start = build.classes[0] ?? '';
  const counts = classCounts(build.classes);
  const multiclass = useMulticlassEntry(props, 'Add a class (multiclass)');
  const classChoice = expansion.choices.find((c) => c.key === CLASS_KEY);
  const classEntry: StepChoice | null = classChoice
    ? { choice: classChoice, label: 'Starting class', open: start === '' }
    : null;
  // Without a class its picker is what the step is about.
  const unfolded = activeKey ?? (start === '' ? CLASS_KEY : null);
  const handlers = { index, met, onToggle };
  return (
    <>
      <section className="cb-group">
        {classEntry && (
          <ChoiceSection
            {...handlers}
            entry={classEntry}
            expanded={unfolded === CLASS_KEY}
            accent={start === ''}
            onChoose={(_, chosen) => onClasses(withStartingClass(build.classes, chosen[0] ?? ''))}
          />
        )}
      </section>
      {start !== '' && (
        <>
          <section className="cb-group">
            <h4>Levels · character level {build.classes.length}</h4>
            {counts.map(([classId, count], i) => {
              const name = index.get(classId)?.attributes.name ?? 'Class';
              const most = count + MAX_LEVEL - build.classes.length;
              return (
                <div key={classId} className="row cb-class-row">
                  <strong className="cb-class-name">{name}</strong>
                  <span className="badge">d{auroraHitDie(index, classId)}</span>
                  <label className="row">
                    <span className="muted small">Level</span>
                    <select
                      value={count}
                      onChange={(e) => onClasses(withClassLevels(build.classes, classId, Number(e.target.value), 0))}
                    >
                      {Array.from({ length: most }, (_, n) => (
                        <option key={n} value={n + 1}>
                          {n + 1}
                        </option>
                      ))}
                    </select>
                  </label>
                  {i > 0 && (
                    <Button
                      icon="trash"
                      label={`Remove ${name}`}
                      iconOnly
                      variant="ghost"
                      className="row-delete"
                      onClick={() => onClasses(withClassLevels(build.classes, classId, 0, 0))}
                    />
                  )}
                </div>
              );
            })}
            {build.classes.length < MAX_LEVEL && (
              <ChoiceSection
                {...handlers}
                entry={multiclass}
                expanded={unfolded === MULTICLASS_KEY}
                accent={false}
                onChoose={(_, chosen) => onClasses(withClassLevels(build.classes, chosen[0] ?? '', 1, 0))}
              />
            )}
          </section>
          <HitPoints
            index={index}
            build={build}
            total={props.hitPoints}
            earlier={0}
            onAverage={props.onAverageHp}
            onRoll={props.onHpRoll}
          />
        </>
      )}
    </>
  );
}

interface LevelStepProps extends ClassPanelProps {
  /** Level of the character before the level-up. */
  startLevel: number;
  /** The choices the new levels open. */
  groups: ChoiceGroup[];
  /** The unfolded choice's pick button is the accent of the screen. */
  accent: boolean;
  onChoose: ChoiceHandlers['onChoose'];
}

/** A level-up: which class each new level goes to, its hit points and only the choices the new levels open. */
export function LevelStep(props: LevelStepProps) {
  const { elements, build, activeKey, met, onToggle, onClasses, startLevel } = props;
  const { index } = elements;
  const { classes } = build;
  const counts = classCounts(classes);
  const multiclass = useMulticlassEntry(props, 'Take the level in a new class (multiclass)');
  const added = classes.slice(startLevel);
  const addClass = (classId: string) =>
    onClasses(added.length > 0 ? [...classes.slice(0, -1), classId] : [...classes, classId]);
  return (
    <>
      <section className="cb-group">
        <h4>
          {added.length > 0 ? `Level ${startLevel} → ${classes.length}` : `Level ${startLevel}: no new level yet`}
        </h4>
        {added.map((classId, i) => {
          const level = startLevel + i + 1;
          const name = index.get(classId)?.attributes.name ?? 'Class';
          const classLevel = classes.slice(0, level).filter((id) => id === classId).length;
          return (
            <div key={level} className="row cb-class-row">
              <strong className="cb-class-name">Level {level}</strong>
              {counts.length > 1 ? (
                <select
                  aria-label={`Class of level ${level}`}
                  value={classId}
                  onChange={(e) => onClasses(classes.map((id, at) => (at === level - 1 ? e.target.value : id)))}
                >
                  {counts.map(([id]) => (
                    <option key={id} value={id}>
                      {index.get(id)?.attributes.name ?? id}
                    </option>
                  ))}
                </select>
              ) : null}
              <span>
                {name} {classLevel}
              </span>
              <span className="badge">d{auroraHitDie(index, classId)}</span>
            </div>
          );
        })}
        <div className="row">
          <Button
            icon="plus"
            label="Add level"
            disabled={classes.length >= MAX_LEVEL}
            onClick={() => onClasses([...classes, classes.at(-1) ?? ''])}
          />
          <Button
            icon="undo"
            label="Remove level"
            disabled={added.length === 0}
            onClick={() => onClasses(classes.slice(0, -1))}
          />
        </div>
        <ChoiceSection
          index={index}
          met={met}
          onToggle={onToggle}
          entry={multiclass}
          expanded={activeKey === MULTICLASS_KEY}
          accent={false}
          onChoose={(_, chosen) => addClass(chosen[0] ?? '')}
        />
      </section>
      <HitPoints
        index={index}
        build={build}
        total={props.hitPoints}
        earlier={startLevel}
        onAverage={props.onAverageHp}
        onRoll={props.onHpRoll}
      />
      <ChoiceList
        index={index}
        met={met}
        onToggle={onToggle}
        onChoose={props.onChoose}
        groups={props.groups}
        activeKey={activeKey}
        accent={props.accent}
      />
      {added.length > 0 && props.groups.length === 0 && (
        <p className="muted">
          {added.length === 1 ? `Level ${classes.length} opens` : 'The new levels open'} no choices.
        </p>
      )}
    </>
  );
}
