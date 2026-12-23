import { isTauri } from '@tauri-apps/api/core';
import { useState, type ReactNode } from 'react';
import { countOf } from '@/core/plural';
import { useAppStore } from '@/state/appStore';
import { useLanStore } from '@/state/lanStore';
import { useRelayStore } from '@/state/relayStore';
import { useLinkServersStore } from '@/sync/linkCards';
import { useEncounterUi } from '../encounter/encounterUiStore';
import { Button, Icon, type IconName } from '../kit';
import { closePlayerWindow, monitorLabel, openPlayerWindow, usePlayerWindowStore } from '../playerWindow';
import { openHandOutLinks } from '../players/HandOutLinks';
import { useRequestCount } from '../players/RequestsPanel';
import { LINK_TEXT, RelayButton } from '../server/OnlineSection';
import { LanButton, LanDmLink } from './LanControls';

const DESKTOP_ONLY = 'Needs the desktop app';

/** Host and port of a server URL, for status text. */
function hostOf(url: string): string {
  return url.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '');
}

interface LineProps {
  icon: IconName;
  title: string;
  status: string;
  /** Buttons at the right end of the line. */
  actions: ReactNode;
}

function PlayersLine({ icon, title, status, actions }: LineProps) {
  return (
    <div className="players-line">
      <Icon name={icon} size={20} />
      <div className="players-line-text">
        <strong>{title}</strong>
        <span className="muted small">{status}</span>
      </div>
      <div className="row">{actions}</div>
    </div>
  );
}

/** The Players popover's one accent: handing out links while a server runs, else opening the player window. */
export function usePlayersAccent(): 'window' | 'links' | null {
  const windowOpen = usePlayerWindowStore((s) => s.open);
  const running = useLinkServersStore((s) => s.lanHosts.length > 0 || s.onlineBase !== null);
  return running ? 'links' : windowOpen ? null : 'window';
}

/** Player window on a second screen: where it is open, with open and close; `primary` makes Open the accent. */
export function WindowLine({ primary = false }: { primary?: boolean }) {
  const settings = useAppStore((s) => s.settings);
  const reportError = useAppStore((s) => s.reportError);
  const { open, monitor } = usePlayerWindowStore();
  const status = !isTauri()
    ? 'Opens in a new browser tab'
    : open
      ? `Open on ${monitor ? monitorLabel(monitor) : 'an unknown monitor'}`
      : 'Closed';
  return (
    <PlayersLine
      icon="monitor"
      title="Player window"
      status={status}
      actions={
        open ? (
          <Button icon="close" label="Close" onClick={() => closePlayerWindow().catch(reportError)} />
        ) : (
          <Button
            icon="external"
            label="Open"
            variant={primary ? 'primary' : 'default'}
            disabled={!settings}
            onClick={() => (settings ? openPlayerWindow(settings).catch(reportError) : undefined)}
          />
        )
      }
    />
  );
}

/** LAN server: address and players while it runs, start and stop, and the DM link on demand. */
export function LanLine() {
  const info = useLanStore((s) => s.info);
  const remoteDm = useLanStore((s) => (s.remoteDms > 0 ? ' · Remote DM connected' : ''));
  const [showDmLink, setShowDmLink] = useState(false);
  const desktop = isTauri();
  const address = info?.hosts[0];
  const status = !desktop
    ? DESKTOP_ONLY
    : !info
      ? 'Off'
      : `${address ? `Running at ${hostOf(address)}` : 'Running'} · ${countOf(info.players, 'player')}${remoteDm}`;
  return (
    <>
      <PlayersLine
        icon="wifi"
        title="LAN"
        status={status}
        actions={
          desktop && (
            <>
              {info && (
                <Button
                  icon="link"
                  label="DM link for my laptop"
                  iconOnly
                  variant="ghost"
                  active={showDmLink}
                  onClick={() => setShowDmLink(!showDmLink)}
                />
              )}
              <LanButton variant="default" />
            </>
          )
        }
      />
      {info && showDmLink && (
        <div className="players-line-detail">
          <LanDmLink info={info} />
        </div>
      )}
    </>
  );
}

/** Relay connection: whether it is set up, its link state, players, and connect or disconnect. */
export function OnlineLine() {
  const remote = useAppStore((s) => s.settings?.remote ?? null);
  const link = useRelayStore((s) => s.link);
  const players = useRelayStore((s) => s.players);
  const lastError = useRelayStore((s) => s.lastError);
  const desktop = isTauri();
  const setUp = remote && remote.url.trim() !== '' ? remote : null;
  const status = !desktop
    ? DESKTOP_ONLY
    : !setUp
      ? 'Not set up'
      : link === 'online'
        ? `Connected to ${hostOf(setUp.url.trim())} · ${countOf(players, 'player')}`
        : link === 'off' && lastError
          ? `Error: ${lastError}`
          : LINK_TEXT[link];
  return (
    <PlayersLine
      icon="server"
      title="Online"
      status={status}
      actions={desktop && setUp && <RelayButton remote={setUp} variant="default" />}
    />
  );
}

/**
 * Every player's link with its QR code; opens the hand-out view, which `onOpen` makes room for. `primary` makes
 * the button the accent.
 */
export function HandOutLine({ onOpen, primary = false }: { onOpen?: () => void; primary?: boolean }) {
  // The mirrored servers: a remote DM has no LAN or relay state of its own.
  const running = useLinkServersStore((s) => s.lanHosts.length > 0 || s.onlineBase !== null);
  return (
    <PlayersLine
      icon="qr"
      title="Player links"
      status={running ? 'One link and QR code per character' : 'Start LAN or connect online first'}
      actions={
        <Button
          icon="qr"
          label="Hand out links"
          variant={primary ? 'primary' : 'default'}
          onClick={() => {
            onOpen?.();
            openHandOutLinks();
          }}
        />
      }
    />
  );
}

/** How many player requests wait, with the way to the Play page's Requests tab. */
export function RequestsLine({ onOpen }: { onOpen?: () => void }) {
  const count = useRequestCount();
  const navigate = useAppStore((s) => s.navigate);
  return count === 0 ? null : (
    <PlayersLine
      icon="inbox"
      title="Requests"
      status={`${countOf(count, 'request')} from players to review`}
      actions={
        <Button
          icon="inbox"
          label="Review"
          onClick={() => {
            onOpen?.();
            useEncounterUi.setState({ inspectorTab: 'requests' });
            navigate({ page: 'play' });
          }}
        />
      }
    />
  );
}
