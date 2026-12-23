import type { Draft } from 'immer';
import type { AttackRoll, CarriedLight, Combatant, Condition, Encounter, LogEntry } from '@/core/model';
import { standingIn } from '@/core/rules/areaEffects';
import { useAppStore } from '@/state/appStore';
import { advanceTurn, leaveCombat, removeFromFight, setCondition, settleHpChange } from '@/state/combatRules';
import {
  addLog,
  applyDamage,
  applyHealing,
  currentCombatant,
  describeAttack,
  describeRoll,
  grantTempHp,
  identicalGroups,
  previousTurn,
  rollAttack,
  rollInitiative,
  sortByInitiative,
  type HitPoints,
} from '@/state/encounterActions';
import { areasOf } from '@/state/areaLifetime';
import { useEncounterStore } from '@/state/encounterStore';
import { useConnectedViewsStore } from '@/sync/connectedViews';
import { ownCharacter } from '@/sync/playerFilter';
import { useViewLinksStore } from '@/sync/views';
import { choiceDialog } from '../kit';
import { COMBAT_ENDED_TEXT } from '../library/encounterStatus';
import { attackOutcome, attackSentence, creatureDistanceFt, damageTotal, isHit, rangeWarning } from './attacks';
import { dexScore, findCreature } from './creatureLookup';
import { activeGroup, queueConcentrationChecks, useEncounterUi, type HpChange } from './encounterUiStore';

/**
 * Play commands shared by the initiative strip, turn bar, inspector, token context menu and shortcuts.
 * Each is one labelled undo step.
 */

type CombatantRecipe = (combatant: Draft<Combatant>, encounter: Draft<Encounter>) => void;

function nameOf(id: string): string {
  return useEncounterStore.getState().encounter?.combatants.find((c) => c.id === id)?.name ?? 'combatant';
}

/** Changes one combatant as one undo step named `label`. */
export function patchCombatant(id: string, label: string, recipe: CombatantRecipe): void {
  useEncounterStore.getState().update((d) => {
    const target = d.combatants.find((c) => c.id === id);
    if (target) recipe(target, d);
  }, label);
}

const HP_CHANGES: Record<HpChange, { apply: (hp: HitPoints, n: number) => HitPoints; log: LogEntry['kind'] }> = {
  damage: { apply: applyDamage, log: 'damage' },
  heal: { apply: applyHealing, log: 'heal' },
  temp: { apply: grantTempHp, log: 'note' },
};

export const HP_CHANGE_LABEL: Record<HpChange, string> = { damage: 'Damage', heal: 'Heal', temp: 'Temp HP' };

function hpLogText(change: HpChange, name: string, amount: number, before: number, after: number): string {
  const verb = change === 'damage' ? `takes ${amount} damage` : `heals ${amount}`;
  return change === 'temp' ? `${name} gains ${amount} temporary HP` : `${name} ${verb}: ${before} → ${after} HP`;
}

/**
 * Damage also settles death saves, where a `critical` hit counts twice, and concentration, and asks for the
 * concentration save it calls for.
 */
export function changeHp(id: string, change: HpChange, amount: number, critical = false): void {
  changeHpOfAll([id], change, amount, critical);
}

/** `changeHp` for each of `ids` as one undo step, e.g. an area's damage to a Shift+click group. */
export function changeHpOfAll(ids: readonly string[], change: HpChange, amount: number, critical = false): void {
  const owed: Record<string, number> = {};
  const who = ids.length === 1 ? nameOf(ids[0]!) : `${ids.length} creatures`;
  useEncounterStore.getState().update((d) => {
    d.combatants
      .filter((c) => ids.includes(c.id))
      .forEach((c) => {
        const before = { ...c.hp };
        c.hp = HP_CHANGES[change].apply(c.hp, amount);
        addLog(d, HP_CHANGES[change].log, hpLogText(change, c.name, amount, before.current, c.hp.current));
        const dc = settleHpChange(d, c, before, change === 'damage' ? amount : 0, critical);
        if (dc !== null) owed[c.id] = dc;
      });
  }, `${HP_CHANGE_LABEL[change]} ${who}`);
  queueConcentrationChecks(owed);
}

/** Hit points typed in directly; no damage was taken, so no saves follow. */
export function setCurrentHp(id: string, value: number): void {
  patchCombatant(id, `HP of ${nameOf(id)}`, (c, encounter) => {
    const before = { ...c.hp };
    c.hp.current = value;
    settleHpChange(encounter, c, before, 0);
  });
}

export function toggleCondition(id: string, condition: Condition): void {
  patchCombatant(id, `Toggle ${condition} on ${nameOf(id)}`, (c, encounter) => {
    const on = c.conditions.includes(condition);
    addLog(encounter, 'note', `${c.name} ${on ? 'is no longer' : 'is'} ${condition}`);
    setCondition(encounter, c, condition, !on);
  });
}

export function setHidden(id: string, hidden: boolean): void {
  patchCombatant(id, `${hidden ? 'Hide' : 'Show'} ${nameOf(id)}`, (c) => void (c.hiddenFromPlayers = hidden));
}

export function removeFromMap(id: string): void {
  patchCombatant(id, `Remove ${nameOf(id)} from map`, (c) => void (c.position = null));
}

/** PHB torch: 20 ft of bright light and 20 ft of dim light beyond. */
export const TORCH: CarriedLight = { name: 'Torch', brightFt: 20, dimFt: 20, color: '#ffb347' };

/** Gives the token a light to carry, or with null puts out the one it carries. */
export function setCarriedLight(id: string, light: CarriedLight | null): void {
  patchCombatant(id, `Light of ${nameOf(id)}`, (c, encounter) => {
    const before = c.light?.name.toLowerCase();
    c.light = light;
    const carries = light ? `carries a ${light.name.toLowerCase()}` : 'carries no light';
    addLog(encounter, 'note', `${c.name} ${!light && before ? `puts out its ${before}` : carries}`);
  });
}

/**
 * Asks first: the combatant's HP, conditions and notes go with it. A combatant that cast or threw areas is asked
 * about them too: what it concentrated on ends with it either way, the rest may stay on the map.
 */
export async function confirmRemoveFromEncounter(id: string): Promise<void> {
  const name = nameOf(id);
  const encounter = useEncounterStore.getState().encounter;
  const areas = encounter ? areasOf(encounter, id) : [];
  const staying = areas.filter((m) => !m.concentration);
  const labels = areas.map((m) => m.label).join(', ');
  const leaves = `${name} leaves the encounter with its HP, conditions and notes. Ctrl+Z brings it back.`;
  const choice = await choiceDialog({
    title: 'Remove combatant',
    message: areas.length === 0 ? leaves : `${leaves} It is the source of: ${labels}.`,
    confirmLabel: areas.length === 0 ? 'Remove' : 'Remove with its areas',
    danger: true,
    ...(staying.length > 0 && { alternativeLabel: 'Remove, keep its areas' }),
  });
  if (choice !== 'cancel') {
    let lair = null as string[] | null;
    useEncounterStore.getState().update((d) => {
      if (choice === 'confirm' && areas.length > 0) {
        d.markers = d.markers.filter((m) => m.sourceCombatantId !== id);
        addLog(d, 'note', `${labels} removed with ${name}`);
      }
      lair = removeFromFight(d, id, (c) => findCreature(c.creature));
    }, `Remove ${name}`);
    if (lair) showTurn(lair);
  }
}

/**
 * Rolls one initiative for `group` (identical monsters act together) into the log; `by` marks who asked, e.g.
 * " (player)". Returns the log text.
 */
function rollGroup(encounter: Draft<Encounter>, group: Draft<Combatant>[], by = ''): { text: string; total: number } {
  const first = group[0]!;
  const roll = rollInitiative(dexScore(first));
  const who = group.length === 1 ? first.name : `${findCreature(first.creature)?.name ?? first.name} ×${group.length}`;
  const text = `${who} initiative ${describeRoll(roll)}${by}`;
  group.forEach((c) => (c.initiative = roll.total));
  addLog(encounter, 'roll', text);
  return { text, total: roll.total };
}

/**
 * Rolls initiative for `ids` (all combatants for null) and sorts the order; with "Group identical monsters"
 * on, one roll per kind of monster. Rolling for everyone while the campaign lets players roll their own asks
 * the characters of connected players instead (`initiativeAsked`); each one waits, unrolled, until its player
 * rolls (`rollAskedInitiative`) or the DM rolls for it.
 */
export function rollInitiativeFor(ids: string[] | null): void {
  const { features } = useViewLinksStore.getState();
  const { connected } = useConnectedViewsStore.getState();
  const grouped = useEncounterUi.getState().groupInitiative;
  useEncounterStore.getState().update((d) => {
    const ask =
      ids === null && features.ownInitiative
        ? d.combatants.filter((c) => connected.includes(c.id) && ownCharacter(d, c.id)).map((c) => c.id)
        : [];
    const chosen = d.combatants.filter((c) => ids === null || ids.includes(c.id));
    const rolled = chosen.filter((c) => !ask.includes(c.id));
    chosen.filter((c) => ask.includes(c.id)).forEach((c) => (c.initiative = null));
    (grouped ? identicalGroups(rolled) : rolled.map((c) => [c])).forEach((group) => rollGroup(d, group));
    d.initiativeAsked = ids === null ? ask : d.initiativeAsked.filter((id) => !ids.includes(id));
    sortByInitiative(d, dexScore);
  }, 'Roll initiative');
}

/**
 * The initiative a player rolled when asked: rolled here from the creature, one undo step, the asking cleared.
 * Null when the combatant is gone.
 */
export function rollAskedInitiative(id: string): { text: string; total: number } | null {
  let rolled: { text: string; total: number } | null = null;
  patchCombatant(id, `Initiative of ${nameOf(id)}`, (c, encounter) => {
    rolled = rollGroup(encounter, [c], ' (player)');
    encounter.initiativeAsked = encounter.initiativeAsked.filter((asked) => asked !== id);
    sortByInitiative(encounter, dexScore);
  });
  return rolled;
}

export function sortInitiative(): void {
  useEncounterStore.getState().update((d) => sortByInitiative(d, dexScore), 'Sort initiative');
}

/** Announces the lair actions due and selects the combatant whose turn it now is. */
function showTurn(lair: readonly string[]): void {
  if (lair.length > 0) useAppStore.getState().notify(`Lair action (initiative 20): ${lair.join(', ')}`, 'info');
  // A rolled attack belongs to the turn it was rolled in.
  useEncounterUi.setState({ targeting: null, attackResult: null });
  const { encounter, select } = useEncounterStore.getState();
  const current = encounter && currentCombatant(encounter);
  if (current) select(current.id);
}

/**
 * Turn changes select the combatant whose turn it is, so its stat block and actions show up. Next turn runs
 * the turn upkeep (effects, legendary actions, recharges) and announces lair actions.
 */
export function stepTurn(direction: 'next' | 'previous'): void {
  let lair: string[] = [];
  useEncounterStore.getState().update(
    (d) => {
      if (direction === 'next') {
        lair = advanceTurn(d, (c) => findCreature(c.creature));
      } else {
        previousTurn(d);
        const current = currentCombatant(d);
        if (current) addLog(d, 'turn', `Round ${d.round}: ${current.name}`);
      }
    },
    direction === 'next' ? 'Next turn' : 'Previous turn',
  );
  showTurn(lair);
}

/**
 * Logs the experience line and loot first; the campaign page reads the closing "Combat ended" entry to mark
 * the encounter finished.
 */
export function endCombat(xp: string | null, loot: readonly string[]): void {
  useEncounterStore.getState().update((d) => {
    if (xp) addLog(d, 'xp', xp);
    loot.forEach((line) => addLog(d, 'loot', `Loot: ${line}`));
    leaveCombat(d);
    addLog(d, 'turn', COMBAT_ENDED_TEXT);
  }, 'End combat');
}

/**
 * What 5e says against the attack before it is rolled: the distance when out of reach or range, and fog or
 * magical darkness around either creature, which the DM answers with the roll mode. Null when nothing does;
 * distance needs a map and both tokens on it.
 */
function attackWarning(attacker: Combatant, target: Combatant, attack: AttackRoll): string | null {
  const { map, encounter } = useEncounterStore.getState();
  const rule = useAppStore.getState().settings?.diagonalRule ?? '5-5-5';
  const from = attacker.position;
  const to = target.position;
  const distance =
    map && from && to
      ? creatureDistanceFt({ position: from, size: attacker.size }, { position: to, size: target.size }, map.grid, rule)
      : null;
  const unseen = [attacker, target].filter(
    (c) =>
      map &&
      standingIn(c, map, encounter?.markers ?? []).some((s) => s.kind === 'obscured' || s.kind === 'magical-darkness'),
  );
  const hidden =
    unseen.length > 0
      ? `${unseen.map((c) => c.name).join(' and ')} heavily obscured: disadvantage, straight if neither sees the other`
      : null;
  const parts = [distance === null ? null : rangeWarning(attack, distance), hidden].filter((p) => p !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Hover hint while targeting: how far the creature under the pointer is, when out of reach or range, and
 * whether fog or magical darkness hides it or the attacker.
 */
export function targetWarning(targetId: string): string | null {
  const { targeting } = useEncounterUi.getState();
  const combatants = useEncounterStore.getState().encounter?.combatants ?? [];
  const attacker = targeting && combatants.find((c) => c.id === targeting.attackerId);
  const target = combatants.find((c) => c.id === targetId);
  const attack = targeting?.attack.attack;
  return attacker && target && attack && target.id !== attacker.id ? attackWarning(attacker, target, attack) : null;
}

/**
 * Rolls the waiting attack against `targetId` and logs it as a sentence with the dice as detail; the dock then
 * offers its damage. The target is known before the roll, so its armor class, reach and range go with the
 * result and the roll mode can still be changed while hovering a target that warns about range.
 */
export function pickTarget(targetId: string): void {
  const { targeting, rollMode } = useEncounterUi.getState();
  const { encounter, update } = useEncounterStore.getState();
  const attacker = targeting && encounter?.combatants.find((c) => c.id === targeting.attackerId);
  const target = encounter?.combatants.find((c) => c.id === targetId);
  const action = targeting?.attack;
  useEncounterUi.setState({ targeting: null });
  if (encounter && attacker && target && action?.attack && target.id !== attacker.id) {
    try {
      const result = rollAttack(attacker.name, action.name, action.attack, rollMode);
      const outcome = attackOutcome(result, target.armorClass);
      const current = currentCombatant(encounter);
      const outOfTurn = current !== null && current.id !== attacker.id;
      const warning = attackWarning(attacker, target, action.attack);
      const sentence = attackSentence({
        attacker: attacker.name,
        target: target.name,
        armorClass: target.armorClass,
        action: action.name,
        result,
        outOfTurn,
      });
      const detail = [describeAttack(action.name, result), warning].filter((part) => part !== null).join(' · ');
      update((d) => addLog(d, 'roll', sentence, detail));
      const damage = isHit(outcome) ? damageTotal(result) : 0;
      useEncounterUi.setState({
        attackResult: { attackerId: attacker.id, targetId, sentence, detail, outcome, damage, outOfTurn, warning },
      });
    } catch (error) {
      useAppStore.getState().reportError(error);
    }
  }
}

/**
 * Shift+click adds `id` to the group or takes it out again; the group starts from the selected creature. The
 * selection stays inside the group, so the dock keeps showing the group bar.
 */
function toggleGroup(id: string): void {
  const { groupIds } = useEncounterUi.getState();
  const { selectedCombatantId, select } = useEncounterStore.getState();
  const group = activeGroup(groupIds, selectedCombatantId);
  const base = group.length > 0 ? group : selectedCombatantId ? [selectedCombatantId] : [];
  const next = base.includes(id) ? base.filter((g) => g !== id) : [...base, id];
  useEncounterUi.setState({ groupIds: next });
  if (selectedCombatantId === null || !next.includes(selectedCombatantId)) select(next[0] ?? null);
}

/**
 * A click on a token or initiative row: while an attack waits it picks the target (the attacker itself
 * cancels); `additive` (Shift) toggles group membership; otherwise it selects that creature alone.
 */
export function clickCombatant(id: string, additive: boolean): void {
  const { targeting } = useEncounterUi.getState();
  if (targeting && targeting.attackerId === id) {
    useEncounterUi.setState({ targeting: null });
  } else if (targeting) {
    pickTarget(id);
  } else if (additive) {
    toggleGroup(id);
  } else {
    useEncounterUi.setState({ groupIds: [] });
    useEncounterStore.getState().select(id);
  }
}
