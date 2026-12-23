import {
  newId,
  sheetEditTarget,
  type CharacterSheet,
  type Combatant,
  type Creature,
  type Encounter,
  type PlayerChange,
  type PlayerFeatures,
  type PlayerSheetOverlay,
  type SheetEditMode,
} from '@/core/model';
import { sheetFromCreature } from '@/core/rules/characterSheet';
import { creatureResources } from '@/core/rules/resources';
import { useAppStore } from '@/state/appStore';
import { deathSavesOf, setCondition, settleHpChange } from '@/state/combatRules';
import { addLog } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { useLibraryStore } from '@/state/libraryStore';
import { findCreature } from '@/ui/encounter/creatureLookup';
import { queueConcentrationChecks } from '@/ui/encounter/encounterUiStore';
import { queueSheetEdit, sendPlayerNotice, storePlayerSheet, takeSheetEdit, usePlayerDataStore } from './playerData';
import { ownCharacter } from './playerFilter';
import type { CharacterDetails, SyncPayload } from './protocol';
import { useViewLinksStore } from './views';

/** Temporary hit points beyond any spell or feature; a typo should not stick. */
export const TEMP_HP_MAX = 999;

// Why an edit to the value the character already has is refused.
const UNCHANGED = 'nothing changes';

/** What a sheet edit is checked against. */
export interface SheetEditContext {
  encounter: Encounter;
  features: PlayerFeatures;
  creature: Creature | null;
  /** The library sheet without the player's changes; null without a library creature or while sheets are off. */
  sheet: CharacterSheet | null;
  /** The player's stored changes; null until loaded. */
  overlay: PlayerSheetOverlay | null;
}

/** `later`: the edit itself is fine, only something it needs is not there now, e.g. the sheet still loads. */
type Refusal = { refused: string; later?: true };

export type SheetEditCheck = { combatant: Combatant; text: string; before: string } | Refusal;

/** A sheet edit or own condition a player asks for, as `sheetEdit` and `selfEffect` requests name it. */
export interface PlayerChangeRequest {
  combatantId: string;
  edit: PlayerChange;
}

/** The campaign switch that rules `edit`: sheet edits, or conditions and concentration. */
export function changeMode(features: PlayerFeatures, edit: PlayerChange): SheetEditMode {
  return edit.field === 'condition' || edit.field === 'concentration' ? features.selfEffects : features.sheetEdits;
}

/** The library sheet with the player's changes; an item change counts only while the item keeps its name. */
export function applySheetOverlay(sheet: CharacterSheet, overlay: PlayerSheetOverlay): CharacterSheet {
  return {
    ...sheet,
    inventory: sheet.inventory.map((item, index) => {
      const changed = overlay.inventory[String(index)];
      return changed?.name === item.name ? { ...item, quantity: changed.quantity, equipped: changed.equipped } : item;
    }),
    currency: { ...sheet.currency, ...overlay.currency },
  };
}

/** The full sheet content with the player's changes: what the player sees and the DM's sheet shows. */
export function detailsWithOverlay(details: CharacterDetails, overlay: PlayerSheetOverlay): CharacterDetails {
  return { ...details, sheet: applySheetOverlay(details.sheet, overlay) };
}

interface FieldCheck {
  before: unknown;
  after: unknown;
  /** Text for a value that is not valid; `Refusal` for one that cannot be checked now. */
  refused: string | Refusal | null;
  /** E.g. "HP 12 → 7". */
  change: string;
}

const LOADING: Refusal = { refused: 'the sheet is still loading', later: true };

/** Why the library creature is not at hand though the character names one; null when nothing is missing. */
function creatureRefusal(ctx: SheetEditContext, c: Combatant): Refusal | null {
  return c.creature && !ctx.creature ? { refused: 'the character is not in the library right now', later: true } : null;
}

/** Why inventory and coins cannot change now; null when they can. */
function inventoryRefusal(ctx: SheetEditContext, c: Combatant): string | Refusal | null {
  return !ctx.features.sheets
    ? { refused: 'players do not see their full sheet', later: true }
    : !ctx.sheet
      ? (creatureRefusal(ctx, c) ?? 'the character has no library sheet')
      : !ctx.overlay
        ? LOADING
        : null;
}

function checkField(ctx: SheetEditContext, c: Combatant, edit: PlayerChange): FieldCheck {
  const sheet = ctx.sheet && ctx.overlay ? applySheetOverlay(ctx.sheet, ctx.overlay) : null;
  const item = 'index' in edit ? sheet?.inventory[edit.index] : undefined;
  let check: FieldCheck;
  switch (edit.field) {
    case 'hp':
      check = {
        before: c.hp.current,
        after: edit.value,
        refused: edit.value > c.hp.max ? `HP above the maximum of ${c.hp.max}` : null,
        change: `HP ${c.hp.current} → ${edit.value}`,
      };
      break;
    case 'tempHp':
      check = {
        before: c.hp.temp,
        after: edit.value,
        refused: edit.value > TEMP_HP_MAX ? `temporary HP above ${TEMP_HP_MAX}` : null,
        change: `temporary HP ${c.hp.temp} → ${edit.value}`,
      };
      break;
    case 'slotsUsed': {
      const level = String(edit.level);
      const max = ctx.creature ? creatureResources(ctx.creature).slots[level] : undefined;
      const used = c.resources.slotsUsed[level] ?? 0;
      check = {
        before: used,
        after: edit.value,
        refused:
          max === undefined
            ? (creatureRefusal(ctx, c) ?? `the character has no level ${level} slots`)
            : edit.value > max
              ? `only ${max} level ${level} slots`
              : null,
        change: `level ${level} slots used ${used} → ${edit.value}`,
      };
      break;
    }
    case 'hitDiceUsed': {
      const used = ctx.overlay?.hitDiceUsed ?? 0;
      check = {
        before: used,
        after: edit.value,
        refused: !ctx.overlay
          ? LOADING
          : c.level === null
            ? 'the character level is unknown'
            : edit.value > c.level
              ? `only ${c.level} hit dice`
              : null,
        change: `hit dice used ${used} → ${edit.value}`,
      };
      break;
    }
    case 'deathSaves': {
      const { successes, failures, stable } = c.deathSaves;
      check = {
        // Stable counts too: a queued change must not undo a DM's Stabilize.
        before: { successes, failures, ...(stable && { stable }) },
        after: {
          successes: edit.successes,
          failures: edit.failures,
          ...(stable && edit.successes + edit.failures === 0 && { stable }),
        },
        refused: c.hp.current > 0 ? 'death saves only count at 0 HP' : null,
        change: `death saves ${successes}/${failures} → ${edit.successes}/${edit.failures} (successes/failures)`,
      };
      break;
    }
    case 'itemQuantity':
      check = {
        before: item?.quantity,
        after: edit.value,
        refused: inventoryRefusal(ctx, c) ?? (item ? null : 'no such item'),
        change: `${item?.name ?? 'item'} ×${item?.quantity ?? 0} → ×${edit.value}`,
      };
      break;
    case 'itemEquipped':
      check = {
        before: item?.equipped,
        after: edit.value,
        refused: inventoryRefusal(ctx, c) ?? (item ? null : 'no such item'),
        change: `${edit.value ? 'equips' : 'unequips'} ${item?.name ?? 'item'}`,
      };
      break;
    case 'currency': {
      const coins = sheet?.currency[edit.coin] ?? 0;
      check = {
        before: coins,
        after: edit.value,
        refused: inventoryRefusal(ctx, c),
        change: `${edit.coin} ${coins} → ${edit.value}`,
      };
      break;
    }
    case 'condition': {
      const on = c.conditions.includes(edit.condition);
      check = {
        before: on,
        after: edit.value,
        refused: null,
        change: edit.value ? edit.condition : `no longer ${edit.condition}`,
      };
      break;
    }
    case 'concentration': {
      const spell = edit.spell.trim();
      check = {
        before: c.concentrating,
        after: edit.value,
        refused: edit.value && c.hp.current <= 0 ? 'nobody concentrates at 0 HP' : null,
        change: !edit.value ? 'no longer concentrating' : spell === '' ? 'concentrating' : `concentrating on ${spell}`,
      };
      break;
    }
  }
  return check;
}

/**
 * A player's sheet edit or own condition, checked like a DM edit: only while the campaign's switch for it is on,
 * only the view's own character in the open encounter, each value inside its rule range. `before` is the current
 * value, so a change accepted later can tell whether the DM changed the value meanwhile.
 */
export function checkSheetEdit(ctx: SheetEditContext, view: string, request: PlayerChangeRequest): SheetEditCheck {
  const own = ownCharacter(ctx.encounter, view);
  const selfEffect = request.edit.field === 'condition' || request.edit.field === 'concentration';
  const refusals: [boolean, Refusal][] = [
    [
      changeMode(ctx.features, request.edit) === 'off',
      {
        refused: selfEffect ? 'players may not set their own conditions' : 'players may not change their sheets',
        later: true,
      },
    ],
    [request.combatantId !== view, { refused: 'that sheet belongs to another view' }],
    [!own, { refused: 'the character is not in this encounter', later: true }],
  ];
  const refused = refusals.find(([fails]) => fails)?.[1];
  let check: SheetEditCheck = refused ?? { refused: 'the edit is not possible' };
  if (refused === undefined && own) {
    const field = checkField(ctx, own, request.edit);
    const before = JSON.stringify(field.before);
    const unchanged = before === JSON.stringify(field.after) ? UNCHANGED : null;
    const fieldRefused = field.refused ?? unchanged;
    check =
      fieldRefused === null
        ? { combatant: own, text: `${own.name}: ${field.change}`, before }
        : typeof fieldRefused === 'string'
          ? { refused: fieldRefused }
          : fieldRefused;
  }
  return check;
}

/** The player's stored changes after `edit`; null for values the encounter holds. */
export function overlayAfter(ctx: SheetEditContext, edit: PlayerChange): PlayerSheetOverlay | null {
  const overlay = ctx.overlay;
  const sheet = ctx.sheet && overlay ? applySheetOverlay(ctx.sheet, overlay) : null;
  let next: PlayerSheetOverlay | null | undefined = null;
  if (edit.field === 'itemQuantity' || edit.field === 'itemEquipped') {
    const item = sheet?.inventory[edit.index];
    const changed = item && {
      name: item.name,
      quantity: edit.field === 'itemQuantity' ? edit.value : item.quantity,
      equipped: edit.field === 'itemEquipped' ? edit.value : item.equipped,
    };
    next = overlay && changed && { ...overlay, inventory: { ...overlay.inventory, [String(edit.index)]: changed } };
  } else if (edit.field === 'hitDiceUsed') {
    next = overlay && { ...overlay, hitDiceUsed: edit.value };
  } else if (edit.field === 'currency') {
    next = overlay && { ...overlay, currency: { ...overlay.currency, [edit.coin]: edit.value } };
  }
  return next ?? null;
}

/** The context of `view` from the open encounter, the campaign's switches, the library and the player's files. */
export function sheetEditContext(view: string): SheetEditContext | null {
  const { encounter } = useEncounterStore.getState();
  const { features } = useViewLinksStore.getState();
  const own = encounter ? ownCharacter(encounter, view) : undefined;
  const creature = own ? findCreature(own.creature) : null;
  const stored = creature ? useLibraryStore.getState().characterSheets[creature.id] : undefined;
  // The same sheet the publisher sends, so item indexes match.
  const sheet = creature && features.sheets ? (stored ?? sheetFromCreature(creature)) : null;
  const overlay = usePlayerDataStore.getState().overlays[view] ?? null;
  return encounter && { encounter, features, creature, sheet, overlay };
}

/** Encounter values as one undo step named after the change, file values into the player's overlay. */
function applySheetEdit(
  ctx: SheetEditContext,
  view: string,
  check: Exclude<SheetEditCheck, { refused: string }>,
  edit: PlayerChange,
) {
  const { update } = useEncounterStore.getState();
  const campaignId = useViewLinksStore.getState().campaignId;
  const overlay = overlayAfter(ctx, edit);
  const log = `${check.text} (player)`;
  if (overlay && campaignId) {
    storePlayerSheet(campaignId, view, overlay).catch(useAppStore.getState().reportError);
    update((d) => addLog(d, 'note', log));
  } else {
    const owed: Record<string, number> = {};
    update((d) => {
      const c = d.combatants.find((each) => each.id === check.combatant.id)!;
      addLog(d, 'note', log);
      if (edit.field === 'hp') {
        const before = { ...c.hp };
        c.hp.current = edit.value;
        const dc = settleHpChange(d, c, before, Math.max(0, before.current - edit.value));
        if (dc !== null) owed[c.id] = dc;
      } else if (edit.field === 'tempHp') {
        c.hp.temp = edit.value;
      } else if (edit.field === 'slotsUsed') {
        c.resources.slotsUsed[String(edit.level)] = edit.value;
      } else if (edit.field === 'deathSaves') {
        c.deathSaves = deathSavesOf(edit.successes, edit.failures);
      } else if (edit.field === 'condition') {
        setCondition(d, c, edit.condition, edit.value);
      } else if (edit.field === 'concentration') {
        c.concentrating = edit.value;
      }
    }, check.text);
    queueConcentrationChecks(owed);
  }
}

/**
 * A player's sheet edit or own condition: refused with a notice, applied at once, or queued for the DM in
 * 'approve' mode (a newer change of the same value replaces the queued one; the queue is kept in the player's
 * folder). Asking in 'approve' mode for the value the character already has takes back the queued change.
 */
export function handleSheetEdit(
  view: string,
  request: PlayerChangeRequest,
  reply: (payload: SyncPayload) => void,
): void {
  const ctx = sheetEditContext(view);
  const check: SheetEditCheck = ctx ? checkSheetEdit(ctx, view, request) : { refused: 'no encounter is open' };
  const approve = ctx !== null && changeMode(ctx.features, request.edit) === 'approve';
  const target = sheetEditTarget(request.edit);
  const withdrawn =
    approve && 'refused' in check && check.refused === UNCHANGED
      ? usePlayerDataStore.getState().pending.find((p) => p.view === view && sheetEditTarget(p.edit) === target)
      : undefined;
  if (withdrawn) {
    takeSheetEdit(withdrawn.id);
    reply({ type: 'notice', text: `Taken back: ${withdrawn.text}`, settles: request.edit });
  } else if ('refused' in check) {
    useAppStore.getState().notify(`A player's change was refused: ${check.refused}`, 'info');
    reply({ type: 'notice', text: `Not changed: ${check.refused}`, settles: request.edit });
  } else if (ctx && approve) {
    // Switches other than 'off' come only from a linked campaign.
    const campaignId = useViewLinksStore.getState().campaignId!;
    queueSheetEdit(campaignId, view, { id: newId(), edit: request.edit, text: check.text, before: check.before });
    reply({ type: 'notice', text: `Waiting for the DM: ${check.text}` });
  } else if (ctx) {
    applySheetEdit(ctx, view, check, request.edit);
  }
}

/**
 * Applies a queued edit. Throws with the reason when it did not: it stays queued while something it needs is
 * missing (`later`), and is dropped, with a notice to the player, once it is no longer valid or the DM changed
 * the value since the player asked.
 */
export function acceptSheetEdit(id: string): void {
  const pending = usePlayerDataStore.getState().pending.find((p) => p.id === id);
  if (!pending) {
    throw new Error('This change is no longer waiting.');
  }
  const { view, edit, text } = pending;
  const ctx = sheetEditContext(view);
  const check: SheetEditCheck = ctx
    ? checkSheetEdit(ctx, view, { combatantId: view, edit })
    : { refused: 'no encounter is open', later: true };
  if ('refused' in check && check.later) {
    throw new Error(`Not applied, still waiting: ${check.refused}`);
  }
  if ('refused' in check) {
    takeSheetEdit(id);
    sendPlayerNotice(view, `Not changed: ${check.refused}`, edit);
    throw new Error(`Dropped "${text}": ${check.refused}`);
  }
  if (check.before !== pending.before) {
    takeSheetEdit(id);
    sendPlayerNotice(view, `Not changed, the DM changed it meanwhile: ${text}`, edit);
    throw new Error(`Dropped "${text}": the value changed since the player asked`);
  }
  applySheetEdit(ctx!, view, check, edit);
  takeSheetEdit(id);
  sendPlayerNotice(view, `The DM accepted: ${check.text}`, edit);
}

export function rejectSheetEdit(id: string): void {
  const pending = takeSheetEdit(id);
  if (pending) {
    sendPlayerNotice(pending.view, `The DM declined: ${pending.text}`, pending.edit);
  }
}
