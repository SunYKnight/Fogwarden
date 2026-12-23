import { memo, useCallback, useRef } from 'react';
import type { Combatant, Creature } from '@/core/model';
import { SIDE_COLORS } from '@/render/tokens/tokenMaterials';
import { currentCombatant, missingInitiative, moveCombatant } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { useViewLinksStore } from '@/sync/views';
import { OptionalNumberInput } from '../creature/creatureFields';
import { Button, Icon, openContextMenu } from '../kit';
import { clickCombatant, patchCombatant, rollInitiativeFor, sortInitiative, stepTurn } from './combatantCommands';
import { useCreature } from './creatureLookup';
import { useEncounterFields } from './encounterFields';
import { activeGroup, useEncounterUi } from './encounterUiStore';
import { HpBar } from './HpBar';
import { openCombatantMenu } from './tokenMenu';

interface RowProps {
  c: Combatant;
  current: boolean;
  selected: boolean;
  /** Its player was asked to roll its initiative and has not yet. */
  waiting: boolean;
  index: number;
  /** The row a drag began on; null once it is over. */
  onDrag: (index: number | null) => void;
  onDrop: (index: number) => void;
}

/**
 * "Thorin (dwarf fighter)" reads as Thorin with "dwarf fighter" beneath, so short names never get cut; other
 * names get their creature beneath: level for characters, size and type for monsters.
 */
function rowNames(c: Combatant, creature: Creature | null): { name: string; subtitle: string } {
  const match = /^(.+?)\s*\(([^()]+)\)$/.exec(c.name.trim());
  let subtitle = '';
  if (creature?.kind === 'player') {
    subtitle = creature.level === null ? '' : `Level ${creature.level}`;
  } else if (creature) {
    subtitle = `${creature.size} ${creature.type}`;
  }
  return match ? { name: match[1]!, subtitle: match[2]! } : { name: c.name, subtitle };
}

/** One combatant; it renders again only when it changes itself, not with every other row. */
const StripRow = memo(function StripRow({ c, current, selected, waiting, index, onDrag, onDrop }: RowProps) {
  const classes = ['strip-row', current ? 'current' : '', selected ? 'selected' : '', c.hp.current <= 0 ? 'down' : ''];
  const { name, subtitle } = rowNames(c, useCreature(c.creature));
  return (
    <div
      draggable
      role="button"
      tabIndex={0}
      aria-current={current ? 'step' : undefined}
      className={classes.join(' ')}
      onClick={(e) => clickCombatant(c.id, e.shiftKey)}
      onKeyDown={(e) => {
        // Keys typed into the initiative box stay there.
        const own = e.target === e.currentTarget;
        const box = e.currentTarget.getBoundingClientRect();
        if (own && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          clickCombatant(c.id, e.shiftKey);
        } else if (own && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
          e.preventDefault();
          openCombatantMenu(c.id, box.left, box.bottom);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openCombatantMenu(c.id, e.clientX, e.clientY);
      }}
      onDragStart={() => onDrag(index)}
      onDragEnd={() => onDrag(null)}
      onDragOver={(e) => e.preventDefault()}
      onDrop={() => onDrop(index)}
      title={`${c.name} · ${c.side} · AC ${c.armorClass} · Shift+click adds to the selection, right-click for actions`}
    >
      <span className="turn-marker">{current && <Icon name="play" size={12} title="Current turn" />}</span>
      <span className="side-bar" style={{ background: SIDE_COLORS[c.side] }} />
      <div className="strip-main">
        <div className="strip-name">
          <span className="strip-label">{name}</span>
          {c.hiddenFromPlayers && <Icon name="eyeOff" size={14} title="Hidden from players" />}
          {!c.position && <span className="muted small">off map</span>}
        </div>
        {subtitle && <div className="muted small strip-subtitle">{subtitle}</div>}
        <div className="strip-hp">
          <HpBar hp={c.hp} />
          <span className="hp small">
            {c.hp.current}/{c.hp.max}
            {c.hp.temp > 0 && <span className="muted">+{c.hp.temp}</span>}
          </span>
        </div>
        {c.conditions.length > 0 && <div className="muted small strip-conditions">{c.conditions.join(', ')}</div>}
      </div>
      <OptionalNumberInput
        className="init-input"
        placeholder={waiting ? '…' : 'init'}
        label={`Initiative of ${c.name}`}
        value={c.initiative ?? undefined}
        onChange={(v) => patchCombatant(c.id, `Initiative of ${c.name}`, (d) => void (d.initiative = v ?? null))}
      />
    </div>
  );
});

/**
 * Rounds and turns: Previous and Next turn during combat, rolling and starting before it. The one primary
 * button of Play lives here.
 */
function TurnNavigation({ round, empty }: { round: number; empty: boolean }) {
  const ownInitiative = useViewLinksStore((s) => s.features.ownInitiative);
  const groupInitiative = useEncounterUi((s) => s.groupInitiative);
  return round > 0 ? (
    <div className="strip-turn">
      <Button
        icon="previous"
        label="Previous turn"
        iconOnly
        shortcut="Shift+Space"
        onClick={() => stepTurn('previous')}
      />
      <Button
        icon="next"
        label="Next turn"
        variant="primary"
        className="grow"
        shortcut="Space"
        data-guide="next-turn"
        onClick={() => stepTurn('next')}
      />
    </div>
  ) : (
    <div className="strip-turn setup">
      <Button
        icon="dice"
        label="Roll initiative"
        disabled={empty}
        title={
          ownInitiative
            ? 'Roll initiative and sort the order; connected players roll their own'
            : 'Roll initiative for everyone and sort the order'
        }
        data-guide="roll-initiative"
        onClick={() => rollInitiativeFor(null)}
      />
      <label className="row small" title="One roll per kind of monster, so identical ones act together">
        <input
          type="checkbox"
          checked={groupInitiative}
          onChange={(e) => useEncounterUi.setState({ groupInitiative: e.target.checked })}
        />
        Group identical monsters
      </label>
      <Button
        icon="next"
        label="Start combat"
        variant={empty ? 'default' : 'primary'}
        shortcut="Space"
        disabled={empty}
        data-guide="start-combat"
        onClick={() => stepTurn('next')}
      />
    </div>
  );
}

/** The characters whose players still have to roll the initiative the DM asked for; the DM may roll instead. */
function MissingInitiative({ missing }: { missing: Combatant[] }) {
  return (
    <div className="strip-missing" role="status">
      <span className="small">
        <Icon name="dice" size={14} /> Waiting for {missing.map((c) => c.name).join(', ')}
      </span>
      <Button
        label="Roll for them"
        title="Roll their initiative here instead of waiting for their players"
        onClick={() => rollInitiativeFor(missing.map((c) => c.id))}
      />
    </div>
  );
}

/** Left column of Play: the turn order and turn changes; everything else about a combatant is in the dock. */
export function InitiativeStrip() {
  const encounter = useEncounterFields('combatants', 'round', 'turnIndex', 'initiativeAsked');
  const selectedId = useEncounterStore((s) => s.selectedCombatantId);
  const groupIds = useEncounterUi((s) => s.groupIds);
  const group = activeGroup(groupIds, selectedId);
  const update = useEncounterStore((s) => s.update);
  // The row being dragged; nothing on screen depends on it.
  const dragged = useRef<number | null>(null);
  const drag = useCallback((index: number | null) => void (dragged.current = index), []);
  const drop = useCallback(
    (index: number) => {
      const from = dragged.current;
      if (from !== null && from !== index) update((d) => moveCombatant(d, from, index), 'Reorder');
    },
    [update],
  );
  const combatants = encounter?.combatants ?? [];
  const round = encounter?.round ?? 0;
  const currentId = encounter && currentCombatant(encounter)?.id;
  const empty = combatants.length === 0;
  const missing = encounter ? missingInitiative(encounter) : [];

  return (
    <aside className="play-strip" aria-label="Initiative">
      <div className="strip-head">
        <h2>Initiative</h2>
        <span className="muted small">{round > 0 ? `Round ${round}` : 'Not started'}</span>
      </div>
      <TurnNavigation round={round} empty={empty} />
      {missing.length > 0 && <MissingInitiative missing={missing} />}
      <div className="strip-list">
        {combatants.map((c, i) => (
          <StripRow
            key={c.id}
            c={c}
            current={c.id === currentId}
            selected={c.id === selectedId || group.includes(c.id)}
            waiting={missing.includes(c)}
            index={i}
            onDrag={drag}
            onDrop={drop}
          />
        ))}
        {empty && <p className="muted small strip-empty">Add creatures and player characters to start.</p>}
      </div>
      <div className="strip-foot">
        <div className="row">
          <Button
            icon="plus"
            label="Add"
            className="grow"
            variant={empty ? 'primary' : 'default'}
            onClick={() => useEncounterUi.setState({ addDialogOpen: true })}
          />
          <Button
            icon="more"
            label="More initiative actions"
            iconOnly
            disabled={empty}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              openContextMenu(box.left, box.bottom, [
                { label: 'Roll for everyone', icon: 'dice', run: () => rollInitiativeFor(null) },
                {
                  label: 'Roll for NPCs only',
                  icon: 'dice',
                  run: () => rollInitiativeFor(combatants.filter((c) => c.side !== 'player').map((c) => c.id)),
                },
                { label: 'Sort by initiative (ties by Dex)', icon: 'list', run: sortInitiative },
                {
                  label: 'Group identical monsters (one roll per kind)',
                  icon: useEncounterUi.getState().groupInitiative ? 'check' : undefined,
                  run: () => useEncounterUi.setState((s) => ({ groupInitiative: !s.groupInitiative })),
                },
              ]);
            }}
          />
        </div>
      </div>
    </aside>
  );
}
