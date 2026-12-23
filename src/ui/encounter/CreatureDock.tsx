import { useMemo, useState } from 'react';
import type { AreaMarker, Combatant, CreatureAction, Encounter } from '@/core/model';
import { standingIn } from '@/core/rules/areaEffects';
import { difficultSquares, NO_SQUARES, type MoveCost } from '@/core/rules/movement';
import { SIDE_COLORS } from '@/render/tokens/tokenMaterials';
import { useAppStore } from '@/state/appStore';
import { areasOf } from '@/state/areaLifetime';
import { currentCombatant, movedThisTurn } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { Button, conditionRule, Icon, Tabs, Term, type TabSpec } from '../kit';
import { STANDING_RULES } from './AreaBadges';
import { changeHp, changeHpOfAll, clickCombatant } from './combatantCommands';
import { useCreature, useHeldPackOf } from './creatureLookup';
import { ActionsTab, EffectsTab, NotesTab, StatsTab, TokenTab } from './DockTabs';
import { activeGroup, startTargeting, useEncounterUi, type DockTab, type HpChange } from './encounterUiStore';
import { useEncounterFields } from './encounterFields';
import { HpBar } from './HpBar';
import { UnplacedChip } from './UnplacedChip';

/** What the dock shows of the encounter besides the creature itself. */
type DockEncounter = Pick<Encounter, 'combatants' | 'round' | 'turnIndex' | 'turnStart' | 'markers'>;

/** Whole positive number typed into an amount field, else null. */
function amountOf(text: string): number | null {
  const value = Math.round(Number(text));
  return text.trim() !== '' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Active conditions with their rules on hover; adding and removing them lives in the Effects tab. */
function ConditionChips({ c }: { c: Combatant }) {
  return (
    <div className="chips">
      {c.conditions.map((cond) => (
        <span key={cond} className="chip active" title={conditionRule(cond)}>
          {cond}
          {cond === 'exhaustion' && ` ${c.exhaustionLevel ?? 1}`}
        </span>
      ))}
      <Button
        icon="plus"
        label="Condition"
        title="Add or remove conditions and timed effects in the Effects tab"
        onClick={() => useEncounterUi.setState({ dockTab: 'effects', dockCollapsed: false })}
      />
    </div>
  );
}

/**
 * Rules of the ground the creature stands on (placed areas and map regions), each explained on hover. Shown
 * only while there is something to say, so the dock keeps its height elsewhere.
 */
function StandingChips({ c, markers }: { c: Combatant; markers: AreaMarker[] }) {
  const map = useEncounterStore((s) => s.map);
  const standing = useMemo(
    () => (map ? standingIn({ position: c.position, size: c.size }, map, markers) : []),
    [map, markers, c.position, c.size],
  );
  const unseen = standing.some((s) => s.kind === 'obscured' || s.kind === 'magical-darkness');
  return standing.length > 0 ? (
    <div className="standing">
      <div className="chips">
        {standing.map((s) => {
          const rule = STANDING_RULES[s.kind];
          const where = `${s.source}${s.note.trim() === '' ? '' : `: ${s.note}`}`;
          return (
            <span key={s.kind} className="chip standing-chip" title={where}>
              <Icon name={rule.icon} size={12} />
              {rule.term ? <Term k={rule.term}>{rule.text}</Term> : rule.text}
              <span className="muted"> · {s.source}</span>
            </span>
          );
        })}
      </div>
      {unseen && (
        <p className="muted small">
          <Term k="heavilyObscured">Heavily obscured</Term>: attacks at disadvantage, straight when neither side sees
          the other.
        </p>
      )}
    </div>
  ) : null;
}

function DockName({ c }: { c: Combatant }) {
  return (
    <span className="dock-name" title={c.name}>
      <span className="side-bar" style={{ background: SIDE_COLORS[c.side] }} />
      <strong>{c.name}</strong>
    </span>
  );
}

function HpReadout({ c }: { c: Combatant }) {
  return (
    <span className="hp">
      HP {c.hp.current} / {c.hp.max}
      {c.hp.temp > 0 && <span className="muted"> + {c.hp.temp} temp</span>}
    </span>
  );
}

/**
 * The attack `c` rolled against its picked target: the sentence, a reach or range warning, the target to
 * inspect and its damage ready to apply (the DM may change the amount, e.g. for a resistance).
 */
function AttackOutcome({ c, combatants }: { c: Combatant; combatants: Combatant[] }) {
  const result = useEncounterUi((s) => (s.attackResult?.attackerId === c.id ? s.attackResult : null));
  const [amount, setAmount] = useState('');
  const [amountFor, setAmountFor] = useState<typeof result>(null);
  // Prefilled once per roll, so an edited amount stays while it waits.
  if (result !== amountFor) {
    setAmountFor(result);
    setAmount(result && result.damage > 0 ? String(result.damage) : '');
  }
  const target = result && combatants.find((t) => t.id === result.targetId);
  const value = amountOf(amount);
  const dismiss = () => useEncounterUi.setState({ attackResult: null });
  const apply = () => {
    if (target && value !== null) {
      changeHp(target.id, 'damage', value, result.outcome === 'critical');
      dismiss();
    }
  };
  return (
    result &&
    target && (
      <div className="attack-outcome" role="status">
        <p className={result.damage > 0 ? 'attack-sentence hit' : 'attack-sentence'} title={result.detail}>
          {result.sentence}
        </p>
        {result.warning && <p className="attack-warning small">{result.warning}</p>}
        <div className="row wrap">
          <button
            type="button"
            className="chip"
            title={`Show ${target.name} · AC ${target.armorClass}`}
            onClick={() => clickCombatant(target.id, false)}
          >
            {target.name} · HP {target.hp.current}/{target.hp.max}
          </button>
          <div className="spacer" />
          <Button icon="close" label="Dismiss" iconOnly variant="ghost" onClick={dismiss} />
        </div>
        {result.damage > 0 && (
          <div className="row">
            <input
              type="number"
              min={1}
              aria-label={`Damage to ${target.name}`}
              value={amount}
              className="grow"
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') apply();
              }}
            />
            <Button
              icon="swords"
              label={`Apply ${value ?? ''} damage`}
              variant="danger"
              disabled={value === null}
              onClick={apply}
            />
          </div>
        )}
      </div>
    )
  );
}

interface SummaryProps {
  c: Combatant;
  encounter: DockEncounter;
  /** Movement spent since its turn began; null when it isn't its turn. */
  moved: MoveCost | null;
  walk: number | undefined;
}

/** Always visible part of the dock: who it is, hit points, the last attack's outcome, quick HP, conditions. */
function CreatureSummary({ c, encounter, moved, walk }: SummaryProps) {
  const [amount, setAmount] = useState('');
  const value = amountOf(amount);

  const apply = (change: HpChange) => {
    if (value !== null) {
      changeHp(c.id, change, value);
      setAmount('');
    }
  };

  return (
    <div className="dock-summary">
      <div className="row">
        <DockName c={c} />
        <div className="spacer" />
        <span className="muted">AC {c.armorClass}</span>
      </div>
      <div className="row">
        <strong>
          <HpReadout c={c} />
        </strong>
        <div className="spacer" />
        {moved !== null && (
          <span
            className="muted small"
            title="Movement from where this turn began, straight to where it stands; difficult terrain counts double"
          >
            Moved {moved.feet}
            {walk !== undefined ? ` / ${walk}` : ''} ft
            {moved.difficult && (
              <>
                {' · '}
                <Term k="difficultTerrain">difficult terrain</Term>
              </>
            )}
          </span>
        )}
      </div>
      <HpBar hp={c.hp} />
      <AttackOutcome c={c} combatants={encounter.combatants} />
      <div className="row">
        <input
          type="number"
          min={1}
          placeholder="Amount"
          aria-label={`Hit points for ${c.name}`}
          value={amount}
          className="grow"
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply('damage');
          }}
        />
        <Button
          icon="minus"
          label="Damage"
          iconOnly
          variant="danger"
          disabled={value === null}
          onClick={() => apply('damage')}
        />
        <Button icon="plus" label="Heal" iconOnly disabled={value === null} onClick={() => apply('heal')} />
        <Button label="Temp" disabled={value === null} onClick={() => apply('temp')} />
      </div>
      <ConditionChips c={c} />
      <StandingChips c={c} markers={encounter.markers} />
    </div>
  );
}

/**
 * What the attack result line says: the target to pick while targeting, else the dice of the creature's last
 * attack. Attacking out of turn (a reaction) is allowed and said.
 */
function useAttackLine(c: Combatant, isCurrent: boolean, started: boolean): string | null {
  const targeting = useEncounterUi((s) => (s.targeting?.attackerId === c.id ? s.targeting : null));
  const detail = useEncounterUi((s) => (s.attackResult?.attackerId === c.id ? s.attackResult.detail : null));
  const outOfTurn = started && !isCurrent ? ' (out of turn)' : '';
  return targeting ? `Pick the target for ${targeting.attack.name}${outOfTurn} · Esc cancels` : detail;
}

interface CreatureViewProps {
  c: Combatant;
  encounter: DockEncounter;
  hasMap: boolean;
  isCurrent: boolean;
}

function CreatureView({ c, encounter, hasMap, isCurrent }: CreatureViewProps) {
  const rule = useAppStore((s) => s.settings?.diagonalRule ?? '5-5-5');
  const tab = useEncounterUi((s) => s.dockTab);
  const map = useEncounterStore((s) => s.map);
  const creature = useCreature(c.creature);
  const heldPack = useHeldPackOf(c.creature);
  const { markers } = encounter;
  const difficult = useMemo(() => (map ? difficultSquares(map, markers) : NO_SQUARES), [map, markers]);
  const moved = isCurrent && map ? movedThisTurn(encounter, map.grid, rule, difficult) : null;
  const result = useAttackLine(c, isCurrent, encounter.round > 0);
  // The roll waits for the target, so its armor class and distance count.
  const attack = (action: CreatureAction) => startTargeting(c.id, action);
  // A timed effect imposing a condition counts once, with its condition; the
  // areas it cast are listed there too.
  const active =
    c.conditions.length +
    c.effects.filter((e) => e.condition === null || !c.conditions.includes(e.condition)).length +
    areasOf(encounter, c.id).length;

  const tabs: TabSpec<DockTab>[] = [
    { id: 'actions', label: 'Actions', icon: 'swords' },
    {
      id: 'effects',
      label: 'Effects',
      icon: 'clock',
      badge: active > 0 ? String(active) : undefined,
    },
    { id: 'token', label: 'Token', icon: 'user' },
    { id: 'stats', label: 'Stats', icon: 'book' },
    { id: 'notes', label: 'Notes', icon: 'journal' },
  ];

  return (
    <>
      <CreatureSummary c={c} encounter={encounter} moved={moved} walk={creature?.speeds.walk} />
      <div className="dock-main">
        <Tabs tabs={tabs} value={tab} onChange={(id) => useEncounterUi.setState({ dockTab: id })} label="Creature" />
        <div className="dock-body" role="tabpanel">
          {tab === 'actions' && <ActionsTab c={c} creature={creature} result={result} attack={attack} />}
          {tab === 'effects' && <EffectsTab c={c} />}
          {tab === 'token' && <TokenTab c={c} hasMap={hasMap} />}
          {tab === 'stats' && (
            <StatsTab c={c} creature={creature} heldPack={heldPack} result={result} attack={attack} />
          )}
          {tab === 'notes' && <NotesTab c={c} />}
        </div>
      </div>
    </>
  );
}

/** Several creatures picked with Shift+click: the same damage or healing for all, halved on a saved area. */
function GroupBar({ members }: { members: Combatant[] }) {
  const [amount, setAmount] = useState('');
  const [half, setHalf] = useState(false);
  const typed = amountOf(amount);
  const value = typed === null ? null : half ? Math.floor(typed / 2) : typed;
  const ids = members.map((m) => m.id);
  const apply = (change: HpChange) => {
    if (value !== null && value > 0) {
      changeHpOfAll(ids, change, value);
      setAmount('');
    }
  };
  return (
    <div className="dock-group">
      <div className="row wrap">
        <strong>{members.length} selected</strong>
        {members.map((m) => (
          <button
            key={m.id}
            type="button"
            className="chip"
            title={`Take ${m.name} out of the group`}
            onClick={() => clickCombatant(m.id, true)}
          >
            {m.name} · {m.hp.current}/{m.hp.max}
          </button>
        ))}
        <Button label="Clear" variant="ghost" onClick={() => useEncounterUi.setState({ groupIds: [] })} />
      </div>
      <div className="row">
        <input
          type="number"
          min={1}
          placeholder="Amount"
          aria-label="Hit points for the group"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply('damage');
          }}
        />
        <label className="row" title="Each creature that made its save takes half, rounded down">
          <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} />
          Half (saved)
        </label>
        <Button
          icon="minus"
          label={`Damage all${value !== null && half ? ` (${value})` : ''}`}
          variant="danger"
          disabled={value === null || value === 0}
          onClick={() => apply('damage')}
        />
        <Button icon="plus" label="Heal all" disabled={value === null || value === 0} onClick={() => apply('heal')} />
      </div>
      <p className="muted small">Shift+click tokens or initiative rows to add or remove them.</p>
    </div>
  );
}

/** Digits typed on the map (see `useQuickHp`): what they will do and to whom. */
function QuickAmount({ names }: { names: string }) {
  const amount = useEncounterUi((s) => s.quickAmount);
  return (
    amount !== '' && (
      <div className="quick-hp" role="status">
        <strong>{amount}</strong> {names}: Enter or − damages, + heals · Esc
      </div>
    )
  );
}

/** One line before anything is selected, so the map keeps the height: set-up hints and the unplaced tray. */
function IdleDock({ empty, round, hasMap }: { empty: boolean; round: number; hasMap: boolean }) {
  let hint = 'Select a creature on the map or in the initiative list to see it here.';
  if (empty) {
    hint = 'Add creatures and player characters to start.';
  } else if (round === 0) {
    const start = 'roll initiative and start combat in the initiative list.';
    hint = hasMap ? `Place the tokens, then ${start}` : `To begin, ${start}`;
  }
  return (
    <section className="creature-dock idle" aria-label="Creature" data-guide="creature-dock">
      <div className="dock-bar">
        <span className="muted">{hint}</span>
        {round === 0 && hasMap && <UnplacedChip />}
      </div>
    </section>
  );
}

/**
 * Bottom of Play under the map: the selected creature, else the one whose turn it is, with hit points and
 * conditions on the left and its actions, effects, token, stats and notes as tabs; a Shift+click group gets
 * the group bar instead. Nothing to show: one line of hints.
 */
export function CreatureDock({ hasMap }: { hasMap: boolean }) {
  const encounter = useEncounterFields('combatants', 'round', 'turnIndex', 'turnStart', 'markers');
  const selectedId = useEncounterStore((s) => s.selectedCombatantId);
  const collapsed = useEncounterUi((s) => s.dockCollapsed);
  const groupIds = useEncounterUi((s) => s.groupIds);
  const combatants = encounter?.combatants ?? [];
  const current = encounter && currentCombatant(encounter);
  const shown = combatants.find((c) => c.id === selectedId) ?? current;
  const group = activeGroup(groupIds, selectedId);
  const members = combatants.filter((c) => group.includes(c.id));
  const selected = combatants.find((c) => c.id === selectedId);
  const quickNames = members.length > 1 ? `${members.length} selected` : (selected?.name ?? '');
  // Keyed: an amount typed for one creature never carries over to the next.
  let body = shown && encounter && (
    <CreatureView key={shown.id} c={shown} encounter={encounter} hasMap={hasMap} isCurrent={shown.id === current?.id} />
  );
  if (collapsed) {
    body = (
      <div className="dock-bar">
        {shown && <DockName c={shown} />}
        {shown && <HpReadout c={shown} />}
        {shown && <span className="muted">AC {shown.armorClass}</span>}
        {members.length > 1 && <span className="muted">{members.length} selected</span>}
      </div>
    );
  } else if (members.length > 1) {
    body = <GroupBar members={members} />;
  }
  return shown ? (
    <section
      className={collapsed ? 'creature-dock collapsed' : 'creature-dock'}
      aria-label="Creature"
      data-guide="creature-dock"
    >
      {body}
      <QuickAmount names={quickNames} />
      <Button
        className="dock-collapse"
        icon={collapsed ? 'chevronUp' : 'chevronDown'}
        label={collapsed ? 'Show the creature dock' : 'Hide the creature dock for more map'}
        iconOnly
        variant="ghost"
        onClick={() => useEncounterUi.setState({ dockCollapsed: !collapsed })}
      />
    </section>
  ) : (
    <IdleDock empty={combatants.length === 0} round={encounter?.round ?? 0} hasMap={hasMap} />
  );
}
