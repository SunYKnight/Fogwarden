import { useEffect, useState } from 'react';
import { DiceError, parseDice, type RollMode } from '@/core/rules/dice';
import { GLOSSARY } from '@/core/rules/glossary';
import { PLAYER_DICE_PATTERN, PLAYER_LABEL_MAX, type SyncPayload } from '@/sync/protocol';
import { Icon } from '../kit';
import { usePlayerStore } from './playerStore';
import { typedRoll, type AttackRolls, type QuickRoll, type QuickRolls } from './quickRolls';
import { rollHeadline } from './rollHistory';

const QUICK_DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100'];
const MODES: { mode: RollMode; label: string }[] = [
  { mode: 'normal', label: 'Normal' },
  { mode: 'advantage', label: 'Advantage' },
  { mode: 'disadvantage', label: 'Disadvantage' },
];
// Long enough to read the number, short enough not to cover the next turn.
const ROLL_SHOW_MS = 1500;

/** Checks a roll, then sends it; the DM rolls, logs and answers. */
export type Roll = (dice: string, mode: RollMode, label: string) => void;

/** Whether everyone sees the next rolls; only while the campaign lets players share rolls. */
export interface Share {
  on: boolean;
  set: (on: boolean) => void;
}

export interface DiceProps {
  roll: Roll;
  mode: RollMode;
  setMode: (mode: RollMode) => void;
  share: Share | null;
}

/**
 * Sends rolls after the same checks the DM's roll makes, so a typo is explained here; `problem` is the last
 * refusal, cleared by the next roll that passes.
 */
export function usePlayerRoll(
  send: (payload: SyncPayload) => void,
  share: boolean,
): { roll: Roll; problem: string | null } {
  const [problem, setProblem] = useState<string | null>(null);
  const roll: Roll = (expression, rollMode, label) => {
    try {
      const parsed = parseDice(expression);
      if (!PLAYER_DICE_PATTERN.test(expression)) {
        throw new DiceError('Use only digits, d, + and -', expression);
      }
      if (rollMode !== 'normal' && !parsed.terms.some((t) => t.count === 1 && t.sides === 20)) {
        throw new DiceError(`${rollMode} needs a single d20 term`, expression);
      }
      send({ type: 'roll', dice: expression, mode: rollMode, label, ...(share && { share: true }) });
      setProblem(null);
    } catch (error) {
      if (!(error instanceof DiceError)) throw error;
      setProblem(error.message);
    }
  };
  return { roll, problem };
}

/** Roll mode buttons and, while the campaign lets players share rolls, whether everyone sees the next ones. */
export function RollModes(props: { mode: RollMode; setMode: (mode: RollMode) => void; share: Share | null }) {
  const { mode, setMode, share } = props;
  return (
    <div className="row wrap" role="group" aria-label="Roll mode">
      {MODES.map((m) => (
        <button
          key={m.mode}
          className={mode === m.mode ? 'active' : ''}
          aria-pressed={mode === m.mode}
          title={m.mode === 'normal' ? undefined : GLOSSARY.advantage}
          onClick={() => setMode(m.mode)}
        >
          {m.label}
        </button>
      ))}
      {share && (
        <label className="sheet-share" title="Shared rolls show in the chat of every player">
          <input type="checkbox" checked={share.on} onChange={(e) => share.set(e.target.checked)} /> Show everyone
        </label>
      )}
    </div>
  );
}

/** Rolls this view saw, newest first: its own answered by the DM, and the ones shared in the chat. */
function RollHistory() {
  const rolls = usePlayerStore((s) => s.rollHistory);
  return rolls.length === 0 ? (
    <p className="muted small">No rolls yet. Results of your rolls and of rolls shared with everyone show here.</p>
  ) : (
    <ol className="roll-history" aria-label="Rolls, newest first">
      {rolls.map((r) => (
        <li key={r.id} className={r.via === 'chat' ? 'roll-entry' : 'roll-entry own'}>
          <strong className="roll-total">{r.total ?? '–'}</strong>
          <span>{r.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** One quick roll; d20 rolls take the chosen roll mode. */
function QuickRollButton({ quick, dice }: { quick: QuickRoll; dice: DiceProps }) {
  return (
    <button
      type="button"
      className="quick-roll"
      aria-label={`Roll ${quick.label} (${quick.dice})`}
      onClick={() => dice.roll(quick.dice, quick.d20 ? dice.mode : 'normal', quick.label)}
    >
      {quick.text}
    </button>
  );
}

/** The character's attacks: to hit and damage, side by side; damage types, reach and range as a tooltip. */
export function AttackButtons({ attacks, dice }: { attacks: AttackRolls[]; dice: DiceProps }) {
  return (
    <div className="row wrap quick-rolls" role="group" aria-label="Attacks">
      {attacks.map((a) => (
        <span
          key={a.key}
          className="quick-attack"
          title={[a.bonusAction ? 'Bonus action' : '', a.detail].filter((part) => part !== '').join(' · ')}
        >
          <QuickRollButton quick={a.hit} dice={dice} />
          {a.damage && <QuickRollButton quick={a.damage} dice={dice} />}
        </span>
      ))}
    </div>
  );
}

/**
 * The Dice tab: dice text (with "adv" or "dis" after it if wanted) and a label, roll modes, quick dice, the
 * character's attacks, saves and skills, and the rolls this view saw.
 */
export function DiceTab(props: DiceProps & { rolls: QuickRolls }) {
  const { roll, mode, setMode, share, rolls } = props;
  const [dice, setDice] = useState('1d20');
  const [label, setLabel] = useState('');
  const rollTyped = () => {
    const typed = typedRoll(dice);
    roll(typed.dice, typed.mode ?? mode, label.trim());
  };
  return (
    <>
      <div className="sheet-dice">
        <div className="row">
          <input
            className="grow"
            aria-label="Dice expression, e.g. 1d20+5 or 1d20+5 adv"
            placeholder="e.g. 1d20+5 or 1d20+5 adv"
            value={dice}
            onChange={(e) => setDice(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') rollTyped();
            }}
          />
          <button className="primary" onClick={rollTyped}>
            <Icon name="dice" /> Roll
          </button>
        </div>
        <input
          aria-label="What the roll is for"
          placeholder="For (optional), e.g. Perception"
          maxLength={PLAYER_LABEL_MAX}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <RollModes mode={mode} setMode={setMode} share={share} />
        <div className="row wrap dice-buttons">
          {QUICK_DICE.map((die) => (
            // Advantage only exists for d20 rolls.
            <button key={die} onClick={() => roll(`1${die}`, die === 'd20' ? mode : 'normal', label.trim())}>
              {die}
            </button>
          ))}
        </div>
        {rolls.attacks.length > 0 && (
          <section className="quick-roll-group">
            <h4>Attacks</h4>
            <AttackButtons attacks={rolls.attacks} dice={props} />
          </section>
        )}
        {rolls.saves.length > 0 && (
          <section className="quick-roll-group">
            <h4>Saving throws</h4>
            <div className="row wrap quick-rolls" role="group" aria-label="Saving throws">
              {rolls.saves.map((q) => (
                <QuickRollButton key={q.label} quick={q} dice={props} />
              ))}
            </div>
          </section>
        )}
        {rolls.skills.length > 0 && (
          <section className="quick-roll-group">
            <h4>Skills</h4>
            <div className="row wrap quick-rolls" role="group" aria-label="Skills">
              {rolls.skills.map((q) => (
                <QuickRollButton key={q.label} quick={q} dice={props} />
              ))}
            </div>
          </section>
        )}
      </div>
      <RollHistory />
    </>
  );
}

/** The total of the newest live roll, big over the map for a moment: this view's own or one shared with it. */
export function DiceOverlay() {
  const shown = usePlayerStore((s) => s.rollShown);
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => {
    const timer = shown && window.setTimeout(() => setGone(shown.id), ROLL_SHOW_MS);
    return () => {
      if (timer) window.clearTimeout(timer);
    };
  }, [shown]);
  return shown && shown.total !== null && gone !== shown.id ? (
    <div key={shown.id} className={shown.via === 'chat' ? 'dice-overlay' : 'dice-overlay own'} role="status">
      <Icon name="dice" size={36} />
      <strong className="dice-overlay-total">{shown.total}</strong>
      <span className="dice-overlay-what">{rollHeadline(shown.text)}</span>
    </div>
  ) : null;
}
