import { countOf } from '@/core/plural';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { useLanStore } from '@/state/lanStore';
import { useRelayStore } from '@/state/relayStore';
import { Button, Icon, Popover } from '../kit';
import { monitorLabel, usePlayerWindowStore } from '../playerWindow';
import { FeatureSummary } from '../players/FeatureSummary';
import { useRequestCount } from '../players/RequestsPanel';
import { HandOutLine, LanLine, OnlineLine, RequestsLine, usePlayersAccent, WindowLine } from './PlayerLines';

/** Short status of how players see the game right now, e.g. "Window on DISPLAY2 · LAN 2 players". */
function usePlayersStatus(): string {
  const playerWindow = usePlayerWindowStore((s) => s);
  const lan = useLanStore((s) => s.info);
  const remoteLink = useRelayStore((s) => s.link);
  const remotePlayers = useRelayStore((s) => s.players);
  const requests = useRequestCount();
  const parts = [
    playerWindow.open && playerWindow.monitor ? `Window on ${monitorLabel(playerWindow.monitor)}` : null,
    playerWindow.open && !playerWindow.monitor ? 'Window' : null,
    lan ? `LAN ${countOf(lan.players, 'player')}` : null,
    remoteLink === 'online' ? `Remote ${countOf(remotePlayers, 'player')}` : null,
    remoteLink === 'connecting' || remoteLink === 'reconnecting' ? 'Remote connecting' : null,
    requests > 0 ? `${countOf(requests, 'request')} to review` : null,
  ].filter((p) => p !== null);
  return parts.length > 0 ? parts.join(' · ') : 'Off';
}

/** What the publisher currently sends: the open encounter and its map. */
function PlayersSee() {
  const encounterName = useEncounterStore((s) => s.encounter?.name ?? null);
  const mapName = useEncounterStore((s) => s.map?.name ?? null);
  const shown = mapName === null ? 'no map shown' : encounterName ? `${encounterName} on ${mapName}` : mapName;
  return (
    <p className="players-see">
      <Icon name="eye" size={16} />
      <span>
        Players see: <strong>{shown}</strong>
      </span>
    </p>
  );
}

/**
 * Rail entry for the player view: status at a glance and setup (window, LAN, DM link, online, links to hand
 * out); requests are reviewed on the Play page, more settings live in Settings > Players.
 */
export function PlayersMenu() {
  const status = usePlayersStatus();
  const navigate = useAppStore((s) => s.navigate);
  const live = status !== 'Off';
  const accent = usePlayersAccent();

  return (
    <Popover
      label="Player view"
      placement="right"
      trigger={(open, toggle) => (
        <button
          type="button"
          className={open ? 'rail-item active' : 'rail-item'}
          onClick={toggle}
          aria-expanded={open}
          aria-label={`Players: ${status}`}
          title={`Players: ${status}`}
          data-guide="players"
        >
          <span className="rail-icon">
            <Icon name="monitor" size={22} />
            {live && <span className="rail-dot" />}
          </span>
          <span className="rail-label">Players</span>
        </button>
      )}
    >
      {(close) => (
        <div className="players-menu col">
          <div className="row">
            <h2 className="grow">Player view</h2>
            <span className={live ? 'players-status live' : 'players-status'}>{status}</span>
          </div>
          <PlayersSee />
          <WindowLine primary={accent === 'window'} />
          <LanLine />
          <OnlineLine />
          <HandOutLine onOpen={close} primary={accent === 'links'} />
          <RequestsLine onOpen={close} />
          <FeatureSummary onOpen={close} />
          <div className="row">
            <Button
              icon="settings"
              label="Player settings"
              variant="ghost"
              onClick={() => {
                close();
                navigate({ page: 'settings', section: 'players' });
              }}
            />
          </div>
        </div>
      )}
    </Popover>
  );
}
