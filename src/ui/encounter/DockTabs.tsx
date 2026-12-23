import { useState } from 'react';
import { SENSES, SIZES, sideSchema, type Combatant, type Creature, type CreatureAction } from '@/core/model';
import { formatCr } from '@/core/rules/abilities';
import type { RollMode } from '@/core/rules/dice';
import { useAppStore } from '@/state/appStore';
import { CheckboxField, NumberField, SelectField, TextField } from '../components/fields';
import { OptionalNumberField } from '../creature/creatureFields';
import { StatBlock, titleCase } from '../creature/StatBlock';
import { Button, Term } from '../kit';
import { AreasFrom } from './AreasFrom';
import { attackActions, attackLabel } from './attacks';
import {
  confirmRemoveFromEncounter,
  patchCombatant,
  removeFromMap,
  setCurrentHp,
  setHidden,
} from './combatantCommands';
import { CarriedLightField, ConditionsSection, DeathSaves, EffectsSection, ResourcesSection } from './CombatantRules';
import type { HeldPack } from './creatureLookup';
import { startPlacing, useEncounterUi } from './encounterUiStore';

export const ROLL_MODE_LABEL: Record<RollMode, string> = {
  normal: 'Normal',
  advantage: 'Advantage',
  disadvantage: 'Disadvantage',
};
export const ROLL_MODES = Object.keys(ROLL_MODE_LABEL) as RollMode[];

export type Attack = (action: CreatureAction) => void;

/** Fixed-height line: a roll never pushes the controls around it. */
export function AttackResultLine({ result }: { result: string | null }) {
  return (
    <output className={result ? 'attack-result' : 'attack-result muted'} title={result ?? undefined}>
      {result ?? 'No attack rolled this turn'}
    </output>
  );
}

export function ActionsTab(props: { c: Combatant; creature: Creature | null; result: string | null; attack: Attack }) {
  const { c, creature, result, attack } = props;
  const rollMode = useEncounterUi((s) => s.rollMode);
  const attacks = attackActions(creature);
  return (
    <div className="col">
      <div className="dock-attacks">
        {attacks.map((a) => (
          <Button
            key={a.name}
            icon="swords"
            label={attackLabel(a)}
            title="Roll to hit and damage"
            onClick={() => attack(a)}
          />
        ))}
        {attacks.length > 0 ? (
          <select
            aria-label="Roll mode"
            value={rollMode}
            onChange={(e) =>
              useEncounterUi.setState({ rollMode: ROLL_MODES.find((m) => m === e.target.value) ?? 'normal' })
            }
          >
            {ROLL_MODES.map((m) => (
              <option key={m} value={m}>
                {ROLL_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        ) : (
          <span className="muted small">No attack rolls; Stats shows everything {c.name} can do.</span>
        )}
      </div>
      <AttackResultLine result={result} />
      {creature && <ResourcesSection c={c} creature={creature} />}
    </div>
  );
}

/** The one place for conditions, concentration, timed effects and the areas the creature cast or threw. */
export function EffectsTab({ c }: { c: Combatant }) {
  return (
    <div className="col">
      {c.side === 'player' && c.hp.current <= 0 && <DeathSaves c={c} />}
      <ConditionsSection c={c} />
      <EffectsSection c={c} />
      <AreasFrom c={c} />
    </div>
  );
}

function MapPlacement({ c }: { c: Combatant }) {
  const placingId = useEncounterUi((s) => s.placingId);
  return c.position ? (
    <div className="row">
      <NumberField
        label="Elevation"
        suffix="ft"
        value={c.position.elevationFt}
        onChange={(v) =>
          patchCombatant(c.id, `Elevation of ${c.name}`, (d) => void (d.position && (d.position.elevationFt = v)))
        }
      />
      <Button icon="close" label="Remove from map" onClick={() => removeFromMap(c.id)} />
    </div>
  ) : (
    <Button icon="map" label="Place on map" active={placingId === c.id} onClick={() => startPlacing(c.id, false)} />
  );
}

export function TokenTab({ c, hasMap }: { c: Combatant; hasMap: boolean }) {
  const reportError = useAppStore((s) => s.reportError);
  return (
    <div className="col">
      <CheckboxField label="Hidden" value={c.hiddenFromPlayers} onChange={(v) => setHidden(c.id, v)} />
      <CheckboxField
        label="Vision source"
        value={c.visionSource}
        onChange={(v) => patchCombatant(c.id, `Vision of ${c.name}`, (d) => void (d.visionSource = v))}
      />
      <CarriedLightField c={c} />
      {hasMap && <MapPlacement c={c} />}
      <Button
        icon="trash"
        label="Remove from encounter"
        variant="danger"
        onClick={() => void confirmRemoveFromEncounter(c.id).catch(reportError)}
      />
    </div>
  );
}

/** The stat block as this combatant plays: its name, size, AC, maximum HP and senses may differ. */
function asPlayed(c: Combatant, creature: Creature): Creature {
  return {
    ...creature,
    name: c.name,
    size: c.size,
    armorClass: c.armorClass,
    armorNote: c.armorClass === creature.armorClass ? creature.armorNote : '',
    hitPoints: { ...creature.hitPoints, average: c.hp.max },
    senses: c.senses,
  };
}

/** What changes during play, read-only; rules words explain themselves on hover. */
function CurrentStats({ c, creature }: { c: Combatant; creature: Creature | null }) {
  const senses = SENSES.filter((s) => c.senses[s] !== undefined).map((s) => `${titleCase(s)} ${c.senses[s]} ft`);
  return (
    <div className="stats-now grow">
      <span>
        <Term k="ac">AC</Term> <strong>{c.armorClass}</strong>
      </span>
      <span>
        <Term k="hp">HP</Term>{' '}
        <strong>
          {c.hp.current} of {c.hp.max}
        </strong>
      </span>
      {c.hp.temp > 0 && (
        <span>
          <Term k="tempHp">Temp HP</Term> <strong>{c.hp.temp}</strong>
        </span>
      )}
      {creature && (
        <span>
          <Term k="cr">CR</Term> <strong>{formatCr(creature.challenge)}</strong>
        </span>
      )}
      {c.level !== null && <span>Level {c.level}</span>}
      <span className="muted">
        {titleCase(c.size)} · {titleCase(c.side)}
      </span>
      {!creature && senses.length > 0 && <span className="muted">{senses.join(', ')}</span>}
    </div>
  );
}

function StatsForm({ c }: { c: Combatant }) {
  return (
    <div className="col stats-edit">
      <TextField
        label="Name"
        value={c.name}
        onChange={(v) => patchCombatant(c.id, `Rename ${c.name}`, (d) => void (d.name = v))}
      />
      {c.side === 'player' && (
        <OptionalNumberField
          label="Level"
          value={c.level ?? undefined}
          onChange={(v) =>
            patchCombatant(c.id, `Level of ${c.name}`, (d) => {
              d.level = v === undefined ? null : Math.min(20, Math.max(1, Math.round(v)));
            })
          }
        />
      )}
      <SelectField
        label="Side"
        value={c.side}
        options={sideSchema.options}
        onChange={(v) => patchCombatant(c.id, `Side of ${c.name}`, (d) => void (d.side = v))}
      />
      <SelectField
        label="Size"
        value={c.size}
        options={SIZES}
        onChange={(v) => patchCombatant(c.id, `Size of ${c.name}`, (d) => void (d.size = v))}
      />
      <NumberField
        label="Armor class"
        value={c.armorClass}
        onChange={(v) => patchCombatant(c.id, `AC of ${c.name}`, (d) => void (d.armorClass = v))}
      />
      <NumberField label="Current HP" value={c.hp.current} onChange={(v) => setCurrentHp(c.id, Math.round(v))} />
      <NumberField
        label="Max HP"
        min={0}
        value={c.hp.max}
        onChange={(v) => patchCombatant(c.id, `Max HP of ${c.name}`, (d) => void (d.hp.max = Math.round(v)))}
      />
      {SENSES.map((s) => (
        <OptionalNumberField
          key={s}
          label={titleCase(s)}
          suffix="ft"
          value={c.senses[s]}
          onChange={(v) =>
            patchCombatant(c.id, `${titleCase(s)} of ${c.name}`, (d) => {
              if (v === undefined) delete d.senses[s];
              else d.senses[s] = Math.max(0, v);
            })
          }
        />
      ))}
    </div>
  );
}

interface StatsProps {
  c: Combatant;
  creature: Creature | null;
  /** Pack holding the stat block back: disabled, or hiding its creatures. */
  heldPack: HeldPack | null;
  result: string | null;
  attack: Attack;
}

/** Reads like a stat block with the combatant's current values; Edit opens the form. */
export function StatsTab({ c, creature, heldPack, result, attack }: StatsProps) {
  // Remembers whose form is open, so selecting another combatant closes it.
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = editingId === c.id;
  return (
    <div className="col">
      <div className="row stats-head">
        <CurrentStats c={c} creature={creature} />
        <Button
          icon={editing ? 'check' : 'edit'}
          label={editing ? 'Done' : 'Edit'}
          title={editing ? 'Close the form' : 'Change name, side, size, AC, HP and senses'}
          active={editing}
          onClick={() => setEditingId(editing ? null : c.id)}
        />
      </div>
      {editing && <StatsForm c={c} />}
      {creature && (
        <>
          <AttackResultLine result={result} />
          <StatBlock creature={asPlayed(c, creature)} onAttack={attack} />
        </>
      )}
      {heldPack && (
        <div className="hint-bar" role="note">
          {heldPack.hidden
            ? `No stat block: the pack "${heldPack.name}" holding this creature hides its creatures. Show them under ` +
              'Settings > Content.'
            : `No stat block: this creature is in the disabled pack "${heldPack.name}". Enable it under Settings > ` +
              'Content.'}
          <Button
            label="Open Settings > Content"
            variant="ghost"
            onClick={() => useAppStore.getState().navigate({ page: 'settings', section: 'content' })}
          />
        </div>
      )}
    </div>
  );
}

export function NotesTab({ c }: { c: Combatant }) {
  return (
    <TextField
      label="Notes"
      multiline
      value={c.notes}
      onChange={(v) => patchCombatant(c.id, `Notes of ${c.name}`, (d) => void (d.notes = v))}
    />
  );
}
