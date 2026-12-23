import { useState } from 'react';
import type { GlossaryKey } from '@/core/rules/glossary';
import type { PlayerSheet } from '@/sync/protocol';
import { Term } from '../../kit';
import { AttackButtons, type DiceProps } from '../PlayerDice';
import type { AttackRolls } from '../quickRolls';

type Step = 'move' | 'action' | 'bonus' | 'reaction';

const STEPS: { step: Step; term: GlossaryKey; label: string }[] = [
  { step: 'move', term: 'movement', label: 'Move' },
  { step: 'action', term: 'action', label: 'Action' },
  { step: 'bonus', term: 'bonusAction', label: 'Bonus action' },
  { step: 'reaction', term: 'reaction', label: 'Reaction' },
];

/**
 * What the character may still do this turn, ticked off by the player (move with its speed, action, bonus
 * action, reaction), and its attack buttons. Only a reminder: nothing is enforced or sent. Rendered with a key
 * per turn, so the ticks start empty each turn.
 */
export function TurnHelper(props: { sheet: PlayerSheet; attacks: AttackRolls[]; dice: DiceProps }) {
  const { sheet, attacks, dice } = props;
  const [used, setUsed] = useState<ReadonlySet<Step>>(new Set());
  const speed = sheet.speeds.walk;
  return (
    <section className="turn-helper" aria-label="This turn">
      <div className="turn-helper-steps" role="group" aria-label="Used this turn">
        {STEPS.map(({ step, term, label }) => (
          <label key={step} className={used.has(step) ? 'turn-step used' : 'turn-step'}>
            <input
              type="checkbox"
              checked={used.has(step)}
              onChange={(e) => {
                const next = new Set(used);
                if (e.target.checked) next.add(step);
                else next.delete(step);
                setUsed(next);
              }}
            />
            <Term k={term}>{label}</Term>
            {step === 'move' && speed !== undefined && <span className="muted small">{speed} ft</span>}
          </label>
        ))}
      </div>
      {attacks.length > 0 && <AttackButtons attacks={attacks} dice={dice} />}
      {dice.mode !== 'normal' && <span className="muted small">d20 rolls with {dice.mode}</span>}
    </section>
  );
}
