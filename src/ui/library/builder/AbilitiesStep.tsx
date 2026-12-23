import { useState } from 'react';
import { AURORA_ABILITIES, type AuroraAbility } from '@/core/import/auroraBuilder';
import type { Ability, Creature } from '@/core/model';
import { abilityModifier, formatModifier } from '@/core/rules/abilities';
import { Button, Icon } from '../../kit';
import {
  assignScore,
  POINT_BUDGET,
  POINT_MAX,
  POINT_MIN,
  pointsSpent,
  rollScores,
  SCORE_MAX,
  SCORE_MIN,
  scoresFor,
  scoresFromList,
  STANDARD_ARRAY,
  stepPoint,
  swapScores,
  type ScoreMethod,
  type Scores,
} from './abilities';
import { WholeNumberInput } from './WholeNumberInput';

const METHODS: { id: ScoreMethod; label: string }[] = [
  { id: 'array', label: 'Standard array' },
  { id: 'points', label: 'Point buy' },
  { id: 'manual', label: 'Manual / rolled' },
];

interface AbilitiesStepProps {
  scores: Scores;
  /** Final scores with every bonus, from the sheet of the build. */
  final: Creature['abilities'];
  /** Ability score improvements taken per ability (levels 4, 8, …). */
  improvements: Record<AuroraAbility, number>;
  method: ScoreMethod;
  onMethod: (method: ScoreMethod) => void;
  onChange: (scores: Scores) => void;
}

/**
 * Base ability scores by standard array, point buy or typed and rolled values, with the bonuses of race,
 * feats and improvements and the resulting score and modifier per ability.
 */
export function AbilitiesStep({ scores, final, improvements, method, onMethod, onChange }: AbilitiesStepProps) {
  const [dragged, setDragged] = useState<AuroraAbility | null>(null);
  const spent = pointsSpent(scores);
  const left = POINT_BUDGET - (spent ?? 0);
  const choose = (next: ScoreMethod) => {
    onMethod(next);
    onChange(scoresFor(scores, next));
  };
  const roll = () => onChange(scoresFromList(rollScores(() => 1 + Math.floor(Math.random() * 6))));
  return (
    <div className="col cb-abilities">
      <div className="row wrap">
        <div className="segmented" role="group" aria-label="Method">
          {METHODS.map((m) => (
            <Button key={m.id} label={m.label} active={method === m.id} onClick={() => choose(m.id)} />
          ))}
        </div>
        {method === 'manual' && <Button icon="dice" label="Roll 4d6, drop lowest" onClick={roll} />}
        {method === 'points' && (
          <span className={left === 0 ? 'muted' : undefined}>
            <strong>{left}</strong> of {POINT_BUDGET} points left
          </span>
        )}
      </div>
      <p className="muted small">
        {method === 'array'
          ? `Assign ${STANDARD_ARRAY.join(', ')}: pick a score per ability, or drag a grip onto another to swap.`
          : method === 'points'
            ? `Every score starts at ${POINT_MIN} and goes up to ${POINT_MAX}; 14 and 15 cost 2 points each.`
            : 'Type your scores, or roll six and drag the grips to put them where you want them.'}
      </p>
      <table className="cb-score-table">
        <thead>
          <tr>
            <th scope="col">Ability</th>
            <th scope="col">Base</th>
            <th scope="col">Bonus</th>
            <th scope="col">Score</th>
            <th scope="col">Modifier</th>
          </tr>
        </thead>
        <tbody>
          {AURORA_ABILITIES.map((ability) => {
            const name = ability.charAt(0).toUpperCase() + ability.slice(1);
            const total = final[ability.slice(0, 3) as Ability];
            const improved = improvements[ability];
            const other = total - scores[ability] - improved;
            const bonuses = [
              other !== 0 ? `${formatModifier(other)} race and features` : '',
              improved > 0 ? `${formatModifier(improved)} improvement` : '',
            ].filter((b) => b !== '');
            return (
              <tr
                key={ability}
                className={dragged !== null && dragged !== ability ? 'cb-drop' : undefined}
                onDragOver={(e) => dragged !== null && e.preventDefault()}
                onDrop={() => {
                  if (dragged !== null && dragged !== ability) {
                    onChange(swapScores(scores, dragged, ability));
                  }
                  setDragged(null);
                }}
              >
                <th scope="row">
                  <span
                    className="cb-grip"
                    draggable
                    title={`Drag onto another ability to swap its score with ${name}`}
                    onDragStart={() => setDragged(ability)}
                    onDragEnd={() => setDragged(null)}
                  >
                    <Icon name="grip" size={14} />
                  </span>
                  {name}
                </th>
                <td>
                  {method === 'array' && (
                    <select
                      aria-label={`${name} base score`}
                      value={scores[ability]}
                      onChange={(e) => onChange(assignScore(scores, ability, Number(e.target.value)))}
                    >
                      {STANDARD_ARRAY.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  )}
                  {method === 'points' && (
                    <span className="row cb-stepper">
                      <Button
                        icon="minus"
                        label={`Lower ${name}`}
                        iconOnly
                        disabled={stepPoint(scores, ability, -1) === scores}
                        onClick={() => onChange(stepPoint(scores, ability, -1))}
                      />
                      <strong>{scores[ability]}</strong>
                      <Button
                        icon="plus"
                        label={`Raise ${name}`}
                        iconOnly
                        disabled={stepPoint(scores, ability, 1) === scores}
                        onClick={() => onChange(stepPoint(scores, ability, 1))}
                      />
                    </span>
                  )}
                  {method === 'manual' && (
                    <WholeNumberInput
                      className="cb-number"
                      label={`${name} base score`}
                      value={scores[ability]}
                      min={SCORE_MIN}
                      max={SCORE_MAX}
                      onChange={(value) => onChange({ ...scores, [ability]: value })}
                    />
                  )}
                </td>
                <td className="small">{bonuses.length > 0 ? bonuses.join(', ') : <span className="muted">—</span>}</td>
                <td>
                  <strong>{total}</strong>
                </td>
                <td>{formatModifier(abilityModifier(total))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
