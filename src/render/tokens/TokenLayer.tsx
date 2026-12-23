import type { Combatant, MapPoint } from '@/core/model';
import { useEncounterStore } from '@/state/encounterStore';
import { currentCombatant } from '@/state/encounterActions';
import { useCombatantToken } from '@/state/libraryStore';
import type { PlayerCombatant } from '@/sync/protocol';
import { useCombatantTypeIcon } from '@/ui/encounter/creatureLookup';
import { activeGroup, useEncounterUi } from '@/ui/encounter/encounterUiStore';
import { usePlayerPointer } from '@/ui/player/playerPointer';
import { usePlayerStore } from '@/ui/player/playerStore';
import { useMapRender } from '../mapRenderContext';
import { TokenView } from './TokenView';

// Players read health from the name tag's colour, never from a bar.
const BAND_TAG: Record<NonNullable<PlayerCombatant['health']>, string> = {
  healthy: 'rgba(46, 140, 70, 0.9)',
  wounded: 'rgba(214, 120, 20, 0.9)',
  critical: 'rgba(190, 40, 40, 0.9)',
  down: 'rgba(0, 0, 0, 0.95)',
};

interface SelfProps {
  /** Combatant marked as the viewer's own character; null marks none. */
  selfCombatantId: string | null;
}

interface DmTokenProps {
  combatant: Combatant;
  position: MapPoint;
  selected: boolean;
  current: boolean;
  interactive: boolean;
  self: boolean;
}

function DmToken({ combatant: c, position, selected, current, interactive, self }: DmTokenProps) {
  const token = useCombatantToken(c);
  const icon = useCombatantTypeIcon(c.creature);
  return (
    <TokenView
      id={c.id}
      name={c.name}
      side={c.side}
      size={c.size}
      position={position}
      token={token}
      icon={icon}
      health={c.hp.max > 0 ? Math.max(0, c.hp.current) / c.hp.max : null}
      ghost={c.hiddenFromPlayers}
      selected={selected}
      current={current}
      interactive={interactive}
      self={self}
    />
  );
}

/**
 * Whether the DM drags or places a token. Standees are tall: cards in front of the target square must not
 * catch the pointer meant for the floor meanwhile.
 */
function useDmBusy(): boolean {
  return useEncounterUi((s) => s.drag !== null || s.placingId !== null);
}

function DmTokens({ selfCombatantId }: SelfProps) {
  const encounter = useEncounterStore((s) => s.encounter);
  const selectedId = useEncounterStore((s) => s.selectedCombatantId);
  const busy = useDmBusy();
  const currentId = encounter ? currentCombatant(encounter)?.id : undefined;
  const group = activeGroup(
    useEncounterUi((s) => s.groupIds),
    selectedId,
  );
  return encounter?.combatants.map(
    (c) =>
      c.position && (
        <DmToken
          key={c.id}
          combatant={c}
          position={c.position}
          selected={c.id === selectedId || group.includes(c.id)}
          current={c.id === currentId}
          interactive={!busy}
          self={c.id === selfCombatantId}
        />
      ),
  );
}

function PlayerTokens({ selfCombatantId }: SelfProps) {
  const encounter = usePlayerStore((s) => s.encounter);
  // Like the DM's drag: standees must not catch the pointer meant for the floor.
  const dragging = usePlayerPointer((s) => s.drag !== null);
  // View as renders these tokens in the DM window, where the DM drags them.
  const dmBusy = useDmBusy();
  return encounter?.combatants.map(
    (c) =>
      c.position && (
        <TokenView
          key={c.id}
          id={c.id}
          name={c.name}
          side={c.side}
          size={c.size}
          position={c.position}
          token={c.token}
          icon={c.typeIcon}
          health={null}
          nameTag={c.health ? BAND_TAG[c.health] : null}
          current={c.id === encounter.activeCombatantId}
          interactive={!dragging && !dmBusy}
          self={c.id === selfCombatantId}
        />
      ),
  );
}

/**
 * Combatant tokens: the DM sees every combatant (hidden ones ghosted), players only what the DM sent.
 * `selfCombatantId` marks the viewer's own character; players get the character their view shows by default.
 */
export function TokenLayer({ selfCombatantId }: { selfCombatantId?: string | null }) {
  const { mode } = useMapRender();
  const viewer = usePlayerStore((s) => s.viewCombatantId);
  return mode === 'dm' ? (
    <DmTokens selfCombatantId={selfCombatantId ?? null} />
  ) : mode === 'player' ? (
    <PlayerTokens selfCombatantId={selfCombatantId === undefined ? viewer : selfCombatantId} />
  ) : null;
}
