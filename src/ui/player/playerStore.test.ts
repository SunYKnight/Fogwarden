import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCreature } from '@/core/model';
import { sheetFromCreature } from '@/core/rules/characterSheet';
import type { CharacterDetails, PlayerEncounter, PlayerInterlude, PlayerSheet } from '@/sync/protocol';
import { usePlayerStore } from './playerStore';

const video = { area: 'data', path: 'videos/intro.mp4' } as const;

afterEach(() => {
  vi.useRealTimers();
  usePlayerStore.setState({ interlude: null, encounter: null, details: null, waitingEdits: {}, viewCombatantId: null });
  usePlayerStore.setState({ rollHistory: [], rollShown: null, chat: [], chatUnread: 0 });
  usePlayerStore.setState({ initiativeSent: false, initiativeRolled: null });
});

describe('usePlayerStore', () => {
  it('keeps only the answer marked as initiative as its result; a refusal ends the wait', () => {
    const sent: unknown[] = [];
    const { receive, sendInitiative } = usePlayerStore.getState();
    receive({ type: 'rolled', text: 'Thorin rolls 1d20: 7', total: 7 });
    expect(usePlayerStore.getState().initiativeRolled).toBeNull();

    sendInitiative((payload) => sent.push(payload), 'thorin');
    expect(sent).toEqual([{ type: 'initiative', combatantId: 'thorin' }]);
    expect(usePlayerStore.getState().initiativeSent).toBe(true);
    // The answer to a dice roll sent just before the ask arrives first.
    receive({ type: 'rolled', text: 'Thorin rolls 1d20: 19', total: 19 });
    expect(usePlayerStore.getState()).toMatchObject({ initiativeSent: true, initiativeRolled: null });
    receive({ type: 'rolled', text: 'Thorin initiative: 14', total: 14, initiative: true });
    expect(usePlayerStore.getState()).toMatchObject({ initiativeSent: false, initiativeRolled: { total: 14 } });
    receive({ type: 'rolled', text: 'Thorin rolls 1d20: 3', total: 3 });
    expect(usePlayerStore.getState().initiativeRolled?.total).toBe(14);

    sendInitiative(() => undefined, 'thorin');
    receive({ type: 'notice', text: 'Refused: the DM did not ask for your initiative' });
    expect(usePlayerStore.getState().initiativeSent).toBe(false);
  });

  it('keeps a running interlude when a resend repeats it and restarts it when the DM starts it again', () => {
    vi.useFakeTimers();
    const receive = (interlude: PlayerInterlude | null) =>
      usePlayerStore.getState().receive({ type: 'interlude', interlude });
    receive({ id: 1, asset: video, positionSec: 0 });
    const running = usePlayerStore.getState().interlude;
    vi.advanceTimersByTime(5000);
    receive({ id: 1, asset: video, positionSec: 5 });
    expect(usePlayerStore.getState().interlude).toBe(running);

    receive({ id: 2, asset: video, positionSec: 0 });
    expect(usePlayerStore.getState().interlude?.value.id).toBe(2);
    receive(null);
    expect(usePlayerStore.getState().interlude).toBeNull();
  });

  it('keeps the sheet content across messages that carry only its revision', () => {
    const content: CharacterDetails = { sheet: sheetFromCreature(createCreature('Thorin')), spells: {} };
    const sheet: PlayerSheet = {
      id: 'thorin',
      name: 'Thorin',
      hp: { current: 10, max: 10, temp: 0 },
      armorClass: 10,
      speeds: {},
      conditions: [],
      concentrating: false,
      deathSaves: null,
      slots: [],
    };
    const encounter = (details: PlayerSheet['details'], id = 'thorin'): PlayerEncounter => ({
      encounterId: 'e',
      round: 0,
      activeCombatantId: null,
      combatants: [],
      showTurnOrder: false,
      standees: true,
      diagonalRule: '5-5-5',
      markers: [],
      openingStates: {},
      sheet: { ...sheet, id, details },
    });
    const receive = (e: PlayerEncounter | null) =>
      usePlayerStore.getState().receive({ type: 'encounter', encounter: e });
    receive(encounter({ revision: 5, content }));
    receive(encounter({ revision: 5 }));
    expect(usePlayerStore.getState().details).toEqual({ id: 'thorin', revision: 5, content });
    // A newer revision without its content, another character or no sheet drop it.
    receive(encounter({ revision: 6 }));
    expect(usePlayerStore.getState().details).toBeNull();
    receive(encounter({ revision: 5, content }));
    receive(encounter({ revision: 5 }, 'elara'));
    expect(usePlayerStore.getState().details).toBeNull();
    receive(encounter({ revision: 5, content }));
    receive(encounter(undefined));
    expect(usePlayerStore.getState().details).toBeNull();
  });

  it('keeps a sheet edit waiting until the DM answers it for good or the view changes character', () => {
    const store = usePlayerStore.getState;
    const hp = { field: 'hp', value: 28 } as const;
    store().receive({ type: 'view', name: 'Thorin', combatantId: 'thorin' });
    store().waitForEdit({ field: 'hp', value: 27 }, hp);
    store().waitForEdit({ field: 'tempHp', value: 3 }, { field: 'tempHp', value: 0 });
    store().receive({ type: 'notice', text: 'Waiting for the DM: Thorin: HP 28 → 27' });
    store().receive({ type: 'view', name: 'Thorin', combatantId: 'thorin' });
    expect(Object.keys(store().waitingEdits)).toEqual(['hp:', 'tempHp:']);

    store().receive({
      type: 'notice',
      text: 'The DM declined: Thorin: HP 28 → 27',
      settles: { field: 'hp', value: 27 },
    });
    expect(Object.keys(store().waitingEdits)).toEqual(['tempHp:']);
    store().receive({ type: 'view', name: 'Elara', combatantId: 'elara' });
    expect(store().waitingEdits).toEqual({});
  });

  it("keeps rolls once, merges this view's shared roll and shows only rolls that arrive live", () => {
    const store = usePlayerStore.getState;
    const text = 'Thorin rolls 1d20: 14 (1d20 [14] = 14)';
    const line = (id: string, said: string, total?: number) =>
      ({ id, at: '', by: 'Thorin', kind: 'roll', text: said, whisper: false, ...(total && { total }) }) as const;
    store().receive({ type: 'chatLines', lines: [line('a', 'Elara rolls 1d4: 2 (1d4 [2] = 2)', 2)], reset: true });
    expect(store().rollShown).toBeNull();
    store().receive({ type: 'chatLines', lines: [line('b', text, 14)], reset: false });
    expect(store().rollShown).toMatchObject({ id: 'b', total: 14 });
    store().receive({ type: 'rolled', text, total: 14 });
    expect(store().rollShown?.id).toBe('b');
    expect(store().rollHistory.map((r) => [r.id, r.via])).toEqual([
      ['b', 'both'],
      ['a', 'chat'],
    ]);
    store().receive({ type: 'chatLines', lines: [line('a', 'Elara rolls 1d4: 2 (1d4 [2] = 2)', 2)], reset: true });
    expect(store().rollHistory).toHaveLength(2);
    store().receive({ type: 'rolled', text, total: 14 });
    expect(store().rollHistory).toHaveLength(3);
    expect(store().rollShown).toMatchObject({ via: 'own', total: 14 });
  });
});
