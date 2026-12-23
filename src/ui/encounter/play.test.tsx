// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Profiler, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEncounter } from '@/core/model';
import { addLog, createPc, nextTurn } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { chatLine } from '@/sync/chat';
import { clickCombatant, stepTurn } from './combatantCommands';
import { CreatureDock } from './CreatureDock';
import { useEncounterUi } from './encounterUiStore';
import { InitiativeStrip } from './InitiativeStrip';
import { useQuickHp } from './useQuickHp';

function QuickHp({ children }: { children: ReactNode }) {
  useQuickHp();
  return children;
}

const hp = () => useEncounterStore.getState().encounter!.combatants.map((c) => c.hp.current);

beforeEach(() => {
  const encounter = createEncounter('Fight', 'c1', null);
  encounter.combatants = ['Ann', 'Bo', 'Cy'].map((name) => ({
    ...createPc({ name, armorClass: 12, maxHp: 20, senses: {}, visionSource: true }),
    id: name.toLowerCase(),
  }));
  nextTurn(encounter);
  useEncounterStore.getState().open(encounter, null);
  useEncounterStore.getState().select('ann');
});
afterEach(() => {
  cleanup();
  useEncounterUi.setState({ groupIds: [], quickAmount: '', attackResult: null });
  useEncounterStore.getState().close();
});

describe('damage typed for the selected creature', () => {
  function page() {
    render(
      <QuickHp>
        <CreatureDock hasMap={false} />
      </QuickHp>,
    );
    return userEvent.setup();
  }

  it('hits it on Enter', async () => {
    const user = page();
    await user.keyboard('12');
    expect(screen.getByText('12')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(hp()).toEqual([8, 20, 20]);
  });

  it('is dropped when the turn passes to the next creature', async () => {
    const user = page();
    await user.keyboard('12');
    act(() => stepTurn('next'));
    expect(screen.queryByText('12')).toBeNull();
    await user.keyboard('{Enter}');
    expect(hp()).toEqual([20, 20, 20]);
  });

  it('is dropped when the group changes, and then hits the whole group', async () => {
    const user = page();
    await user.keyboard('9');
    act(() => clickCombatant('bo', true));
    await user.keyboard('{Enter}');
    expect(hp()).toEqual([20, 20, 20]);
    await user.keyboard('5{Enter}');
    expect(hp()).toEqual([15, 15, 20]);
  });
});

describe('the damage of an attack', () => {
  it('fails two death saves of a dying target when the hit was critical', async () => {
    useEncounterStore.getState().update((d) => void (d.combatants[1]!.hp.current = 0));
    useEncounterUi.setState({
      attackResult: {
        attackerId: 'ann',
        targetId: 'bo',
        sentence: 'Ann critically hits Bo',
        detail: '',
        outcome: 'critical',
        damage: 6,
        outOfTurn: false,
        warning: null,
      },
    });
    render(<CreatureDock hasMap={false} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Apply 6 damage' }));
    expect(useEncounterStore.getState().encounter!.combatants[1]!.deathSaves.failures).toBe(2);
  });
});

describe('initiative strip and creature dock', () => {
  it('stay still while fog, chat and log are written', () => {
    let renders = 0;
    render(
      <Profiler id="play" onRender={() => (renders += 1)}>
        <InitiativeStrip />
        <CreatureDock hasMap={false} />
      </Profiler>,
    );
    const { update } = useEncounterStore.getState();
    renders = 0;
    act(() => update((d) => addLog(d, 'note', 'A door creaks')));
    act(() => update((d) => void d.chat.push(chatLine(null, 'DM', 'all', 'say', 'Hello'))));
    act(() => update((d) => void (d.fog.exploredBy.ann = 'AA==')));
    expect(renders).toBe(0);
    act(() => update((d) => void (d.combatants[2]!.hp.current = 3)));
    expect(renders).toBeGreaterThan(0);
  });
});
