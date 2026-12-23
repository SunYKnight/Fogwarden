import { useState } from 'react';
import { CONDITIONS, SELF_EFFECT_SPELL_MAX, type PlayerChange, type SheetEditMode } from '@/core/model';
import type { PlayerSheet } from '@/sync/protocol';
import { Button, conditionRule, Icon, Popover, Term } from '../../kit';
import { conditionLabel } from '../conditionLabel';
import type { PlayerSend } from '../playerSend';
import { usePlayerStore } from '../playerStore';
import { waitingEdit } from '../waitingEdits';

type Toggle = Extract<PlayerChange, { field: 'condition' | 'concentration' }>;

/**
 * The player's own conditions and concentration, sent as `selfEffect`: the active conditions as chips that
 * remove themselves, an "Add condition" list with each rule, and concentration. In 'approve' mode a change
 * shows the asked-for value, marked as waiting, until the DM answers, like a sheet edit.
 */
export function SelfEffects(props: { sheet: PlayerSheet; mode: Exclude<SheetEditMode, 'off'>; send: PlayerSend }) {
  const { sheet, mode, send } = props;
  const waitingEdits = usePlayerStore((s) => s.waitingEdits);
  const waitForEdit = usePlayerStore((s) => s.waitForEdit);
  const [spell, setSpell] = useState('');
  const approve = mode === 'approve';
  const toggle = (confirmed: Toggle, change: Toggle) => {
    const sent = send({ type: 'selfEffect', combatantId: sheet.id, effect: change });
    if (approve && sent) waitForEdit(change, confirmed);
  };
  const concentration: Toggle = { field: 'concentration', spell: '', value: sheet.concentrating };
  const concentrating = ((approve && waitingEdit(waitingEdits, concentration)) || concentration).value;
  const concentrationWaits = concentrating !== sheet.concentrating;
  const conditions = CONDITIONS.map((condition) => {
    const confirmed: Toggle = { field: 'condition', condition, value: sheet.conditions.includes(condition) };
    const on = ((approve && waitingEdit(waitingEdits, confirmed)) || confirmed).value;
    const label = conditionLabel(sheet, condition);
    return { condition, label, confirmed, on, waits: on !== confirmed.value };
  });
  // A removal still waiting for the DM keeps its chip, marked as asked.
  const shown = conditions.filter((c) => c.on || c.waits);
  const addable = conditions.filter((c) => !c.on && !c.waits);
  return (
    <div className="self-effects" aria-label="Your conditions">
      <div className="row wrap sheet-chips" role="group" aria-label="Conditions">
        {shown.length === 0 && <span className="muted">No conditions</span>}
        {shown.map(({ condition, label, confirmed, on, waits }) => (
          <button
            key={condition}
            type="button"
            className={['chip', on ? 'active' : '', waits ? 'asked' : ''].join(' ').trim()}
            aria-label={waits ? `${label}, waiting for the DM` : `Remove ${label}`}
            title={`${conditionRule(condition)}\n${waits ? 'Waiting for the DM' : 'Tap to remove'}`}
            onClick={() => toggle(confirmed, { field: 'condition', condition, value: !on })}
          >
            {label}
            {on && !waits && <Icon name="close" size={12} />}
          </button>
        ))}
        <Popover
          label="Add condition"
          trigger={(open, toggleOpen) => (
            <Button icon="plus" label="Add condition" variant="ghost" active={open} onClick={toggleOpen} />
          )}
        >
          {(close) => (
            <div className="condition-picker" role="menu" aria-label="Add condition">
              {addable.map(({ condition, confirmed }) => (
                <button
                  key={condition}
                  type="button"
                  role="menuitem"
                  className="menu-item condition-option"
                  onClick={() => {
                    toggle(confirmed, { field: 'condition', condition, value: true });
                    close();
                  }}
                >
                  <strong>{condition}</strong>
                  <span className="muted small">{conditionRule(condition)}</span>
                </button>
              ))}
            </div>
          )}
        </Popover>
      </div>
      <div className="row wrap">
        {concentrating ? (
          <span className={concentrationWaits ? 'chip active asked' : 'chip active'}>
            <Term k="concentration">Concentrating</Term>
          </span>
        ) : (
          <input
            className="self-effects-spell"
            value={spell}
            maxLength={SELF_EFFECT_SPELL_MAX}
            placeholder="Spell (optional)"
            aria-label="Spell you concentrate on"
            onChange={(e) => setSpell(e.target.value)}
          />
        )}
        <Button
          icon="target"
          label={concentrating ? 'Stop concentrating' : 'Concentrate'}
          active={concentrating}
          className={concentrationWaits ? 'asked' : undefined}
          title={concentrationWaits ? 'Waiting for the DM' : undefined}
          onClick={() => {
            const change = concentrating ? '' : spell.trim();
            toggle(concentration, { field: 'concentration', spell: change, value: !concentrating });
            setSpell('');
          }}
        />
      </div>
      {approve && <p className="muted small">The DM accepts each change.</p>}
    </div>
  );
}
