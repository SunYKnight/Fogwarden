import { useState } from 'react';
import { SPEEDS, type DeathSaves } from '@/core/model';
import { PLAYER_NOTE_MAX, type PlayerEncounter, type PlayerSheet } from '@/sync/protocol';
import { HpBar } from '../encounter/HpBar';
import { conditionRule, Icon, Tabs, Term } from '../kit';
import {
  SheetEditNumber,
  SheetLinksContext,
  SheetNumber,
  sheetTabsFor,
  SheetTabBody,
  type SheetEditor,
  type SheetEditRequests,
  type SheetNotes,
} from '../sheet/CharacterSheetTabs';
import { SelfEffects } from './actions/SelfEffects';
import { conditionLabel } from './conditionLabel';
import { RollModes, type DiceProps } from './PlayerDice';
import { PLAYER_SHEET_LINKS } from './PlayerReference';
import type { PlayerSend } from './playerSend';
import { sheetDetails, usePlayerStore } from './playerStore';
import { waitingEdit } from './waitingEdits';

const COMBAT_TAB = { id: 'combat', label: 'Combat' };
// Beyond any spell or feature; the DM refuses more.
const TEMP_HP_MAX = 999;

function speedText(speeds: PlayerSheet['speeds']): string {
  return SPEEDS.flatMap((kind) => {
    const feet = speeds[kind];
    return feet === undefined ? [] : [kind === 'walk' ? `${feet} ft` : `${kind} ${feet} ft`];
  }).join(', ');
}

/** Filled dots for what is left, hollow ones for what is spent or failed. */
function Dots({ filled, total, label }: { filled: number; total: number; label: string }) {
  return (
    <span className="sheet-dots" role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={i < filled ? 'dot filled' : 'dot'} />
      ))}
    </span>
  );
}

/** Death save successes and failures, one edit for both; the pair asked for shows until the DM answers. */
function DeathSaveFields({ saves, edit }: { saves: DeathSaves; edit: SheetEditRequests }) {
  const confirmed = { field: 'deathSaves', successes: saves.successes, failures: saves.failures } as const;
  const waiting = edit.waiting(confirmed);
  const shown = waiting ?? confirmed;
  return (
    <>
      <SheetNumber
        value={shown.successes}
        min={0}
        max={3}
        label="Death save successes"
        waiting={shown.successes !== saves.successes}
        onChange={(successes) => edit.send({ ...shown, successes }, confirmed)}
      />
      <SheetNumber
        value={shown.failures}
        min={0}
        max={3}
        label="Death save failures"
        waiting={shown.failures !== saves.failures}
        onChange={(failures) => edit.send({ ...shown, failures }, confirmed)}
      />
    </>
  );
}

type SheetFlags = Pick<PlayerEncounter, 'notes' | 'sheetEdits' | 'selfEffects'>;

/**
 * Hit points, armour class, speed, conditions, death saves, spell slots and hit dice; with `edit` the player
 * changes hit points, temporary hit points, death saves, spent slots and hit dice, and while the campaign lets
 * players set their own conditions, those and concentration.
 */
function CombatTab(props: {
  sheet: PlayerSheet;
  edit: SheetEditor;
  selfEffects: SheetFlags['selfEffects'];
  send: PlayerSend;
}) {
  const { sheet, edit, selfEffects, send } = props;
  const { hp, hitDice } = sheet;
  const speed = speedText(sheet.speeds);
  return (
    <>
      <div className="sheet-hp">
        {edit ? (
          <>
            <div className="sheet-hp-row">
              <Term k="hp">HP</Term>
              <SheetEditNumber
                edit={edit}
                confirmed={{ field: 'hp', value: Math.max(0, hp.current) }}
                min={0}
                max={hp.max}
                label="Hit points"
              />
              <span className="muted">/ {hp.max}</span>
            </div>
            <div className="sheet-hp-row">
              <Term k="tempHp">Temp HP</Term>
              <SheetEditNumber
                edit={edit}
                confirmed={{ field: 'tempHp', value: hp.temp }}
                min={0}
                max={TEMP_HP_MAX}
                label="Temporary hit points"
              />
            </div>
          </>
        ) : (
          <span>
            <Term k="hp">HP</Term>{' '}
            <strong>
              {hp.current}/{hp.max}
            </strong>
            {hp.temp > 0 && (
              <>
                {' · '}
                <Term k="tempHp">Temp HP</Term> <strong>{hp.temp}</strong>
              </>
            )}
          </span>
        )}
        <HpBar hp={hp} />
      </div>
      <div className="row wrap">
        <span className="sheet-stat">
          <Icon name="shield" /> <Term k="ac">AC</Term> <strong>{sheet.armorClass}</strong>
        </span>
        {speed !== '' && <span className="sheet-stat">Speed {speed}</span>}
      </div>
      {selfEffects ? (
        <SelfEffects sheet={sheet} mode={selfEffects} send={send} />
      ) : (
        <div className="row wrap sheet-chips" aria-label="Conditions">
          {sheet.conditions.length === 0 && !sheet.concentrating && <span className="muted">No conditions</span>}
          {sheet.conditions.map((c) => (
            <span key={c} className="chip" title={conditionRule(c)} tabIndex={0}>
              {conditionLabel(sheet, c)}
            </span>
          ))}
          {sheet.concentrating && (
            <span className="chip">
              <Term k="concentration">Concentrating</Term>
            </span>
          )}
        </div>
      )}
      {sheet.deathSaves && (
        <div className="sheet-saves">
          <Term k="deathSaves">Death saves</Term>
          {sheet.deathSaves.stable && <strong>Stable</strong>}
          {edit ? (
            <DeathSaveFields saves={sheet.deathSaves} edit={edit} />
          ) : (
            <>
              <Dots
                filled={sheet.deathSaves.successes}
                total={3}
                label={`${sheet.deathSaves.successes} of 3 successes`}
              />
              <Dots filled={sheet.deathSaves.failures} total={3} label={`${sheet.deathSaves.failures} of 3 failures`} />
            </>
          )}
        </div>
      )}
      {sheet.slots.length > 0 && (
        <div className="sheet-slots" aria-label="Spell slots">
          {sheet.slots.map((s) => (
            <div key={s.level} className="row">
              <span className="sheet-slot-level">Level {s.level}</span>
              <Dots filled={Math.max(0, s.max - s.used)} total={s.max} label={`${s.max - s.used} of ${s.max} left`} />
              {edit && (
                <SheetEditNumber
                  edit={edit}
                  confirmed={{ field: 'slotsUsed', level: s.level, value: s.used }}
                  min={0}
                  max={s.max}
                  label={`Level ${s.level} slots used`}
                />
              )}
            </div>
          ))}
        </div>
      )}
      {hitDice && (
        <div className="row wrap" aria-label="Hit dice">
          <span className="sheet-slot-level">
            <Term k="hitDice">Hit dice</Term>
          </span>
          <Dots
            filled={Math.max(0, hitDice.max - hitDice.used)}
            total={hitDice.max}
            label={`${hitDice.max - hitDice.used} of ${hitDice.max} left`}
          />
          {edit && (
            <SheetEditNumber
              edit={edit}
              confirmed={{ field: 'hitDiceUsed', value: hitDice.used }}
              min={0}
              max={hitDice.max}
              label="Hit dice spent"
            />
          )}
        </div>
      )}
    </>
  );
}

/**
 * The character's notes on its own link: the text written here until the DM holds it, else the DM's. The notes
 * tab counts them as saved only once the DM confirmed them.
 */
function usePlayerNotes(on: boolean, send: PlayerSend): SheetNotes | null {
  const text = usePlayerStore((s) => (s.notes === null ? null : (s.ownNote ?? s.notes)));
  const unsent = usePlayerStore((s) => s.ownNote !== null && !s.online);
  const receive = usePlayerStore((s) => s.receive);
  const writeNote = usePlayerStore((s) => s.writeNote);
  const onCommit = (notes: string) => {
    let saved: Promise<unknown>;
    if (notes.length > PLAYER_NOTE_MAX) {
      const message = `Notes may have at most ${PLAYER_NOTE_MAX} characters; shorten them to save`;
      receive({ type: 'notice', text: message });
      saved = Promise.reject(new Error(message));
    } else {
      saved = writeNote(send, notes);
    }
    return saved;
  };
  return on && text !== null ? { text, unsent, onCommit } : null;
}

/**
 * The Sheet tab of the player panel: the Combat part (hit points, armour class, speed, conditions, death
 * saves, spell slots, hit dice), while the DM shares the full sheet the parts of `SHEET_TABS` with roll buttons
 * for saves and skills (rolled with `dice`), and the notes while the campaign keeps player notes. Values become
 * editable while the campaign lets players change them.
 */
export function PlayerSheetTab(props: { sheet: PlayerSheet; flags: SheetFlags; send: PlayerSend; dice: DiceProps }) {
  const { sheet, flags, send, dice } = props;
  const [tab, setTab] = useState(COMBAT_TAB.id);
  const received = usePlayerStore((s) => s.details);
  const waitingEdits = usePlayerStore((s) => s.waitingEdits);
  const waitForEdit = usePlayerStore((s) => s.waitForEdit);
  const notes = usePlayerNotes(flags.notes === true, send);
  const details = sheetDetails(received, sheet);
  const tabs = sheetTabsFor(details, notes);
  const detailTab = tabs.find((t) => t.id === tab);
  const approve = flags.sheetEdits === 'approve';
  // 'auto' applies an edit at once, so the sheet's value is never behind.
  const edit: SheetEditor = flags.sheetEdits
    ? {
        send: (change, confirmed) => {
          const sent = send({ type: 'sheetEdit', combatantId: sheet.id, edit: change });
          if (approve && sent) waitForEdit(change, confirmed);
        },
        waiting: (confirmed) => (approve ? waitingEdit(waitingEdits, confirmed) : null),
      }
    : null;
  const rolls = detailTab?.kind === 'details' && detailTab.rolls === true;

  return (
    <>
      {tabs.length > 0 && (
        <Tabs
          tabs={[COMBAT_TAB, ...tabs]}
          value={detailTab?.id ?? COMBAT_TAB.id}
          onChange={setTab}
          label="Sheet parts"
        />
      )}
      <div className="sheet-body">
        {edit && approve && (detailTab === undefined || detailTab.id === 'inventory') && (
          <p className="muted small">The DM accepts each change before it counts.</p>
        )}
        {detailTab ? (
          <>
            <SheetLinksContext.Provider value={PLAYER_SHEET_LINKS}>
              <SheetTabBody
                key={`${sheet.id}:${detailTab.id}`}
                tab={detailTab}
                details={details}
                notes={notes}
                roll={(expression, label) => dice.roll(expression, dice.mode, label)}
                edit={edit}
              />
            </SheetLinksContext.Provider>
            {rolls && <RollModes mode={dice.mode} setMode={dice.setMode} share={dice.share} />}
          </>
        ) : (
          <CombatTab sheet={sheet} edit={edit} selfEffects={flags.selfEffects} send={send} />
        )}
      </div>
    </>
  );
}
