import { useEffect } from 'react';
import { useEncounterStore } from '@/state/encounterStore';
import { isLayerOpen } from '../kit/layers';
import { changeHpOfAll } from './combatantCommands';
import { activeGroup, useEncounterUi, type HpChange } from './encounterUiStore';

/** Digits typed for the selected creature or group; a few suffice for any hit point amount. */
const QUICK_DIGITS = /^[0-9]$/;
const QUICK_MAX_LENGTH = 4;
const TEXT_FIELDS = 'input, textarea, select';

function dropQuickAmount(): void {
  if (useEncounterUi.getState().quickAmount !== '') useEncounterUi.setState({ quickAmount: '' });
}

/**
 * Typed damage: with a creature (or a Shift+click group) selected, digits collect an amount; Enter or -
 * damages, + heals, Backspace corrects and Esc drops it. Listening in the capture phase puts it ahead of the
 * page shortcuts, so Backspace and Esc act on the amount while one is typed.
 */
export function useQuickHp(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { quickAmount, groupIds } = useEncounterUi.getState();
      const { selectedCombatantId } = useEncounterStore.getState();
      const group = activeGroup(groupIds, selectedCombatantId);
      const ids = group.length > 0 ? [...group] : selectedCombatantId ? [selectedCombatantId] : [];
      const { target } = event;
      const typing = target instanceof HTMLElement && (target.isContentEditable || target.matches(TEXT_FIELDS));
      const modified = event.ctrlKey || event.metaKey || event.altKey;
      const free = ids.length > 0 && !typing && !modified && !isLayerOpen();
      const pending = free && quickAmount !== '';
      let next: string | null = null;
      let change: HpChange | null = null;
      if (free && QUICK_DIGITS.test(event.key) && quickAmount.length < QUICK_MAX_LENGTH) {
        next = quickAmount + event.key;
      } else if (pending && event.key === 'Backspace') {
        next = quickAmount.slice(0, -1);
      } else if (pending && event.key === 'Escape') {
        next = '';
      } else if (pending && (event.key === 'Enter' || event.key === '-')) {
        change = 'damage';
        next = '';
      } else if (pending && event.key === '+') {
        change = 'heal';
        next = '';
      }
      if (next !== null) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (change && Number(quickAmount) > 0) changeHpOfAll(ids, change, Number(quickAmount));
        useEncounterUi.setState({ quickAmount: next });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // The amount was typed for these targets; turns, clicks, menus and lists
  // all change them, so the stores are watched instead of each of those.
  useEffect(() => {
    const leaveSelection = useEncounterStore.subscribe((now, before) => {
      if (now.selectedCombatantId !== before.selectedCombatantId) dropQuickAmount();
    });
    const leaveGroup = useEncounterUi.subscribe((now, before) => {
      if (now.groupIds !== before.groupIds) dropQuickAmount();
    });
    return () => {
      leaveSelection();
      leaveGroup();
    };
  }, []);
}
