import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SCENE_LAYERS } from '@/render/layers';
import type { MapPointerEvent } from '@/render/mapRenderContext';
import { MapView } from '@/render/MapView';
import { TokenLayer } from '@/render/tokens/TokenLayer';
import { useAppStore } from '@/state/appStore';
import type { SyncTransport } from '@/sync/protocol';
import type { WebSocketTransport } from '@/sync/wsTransport';
import { Button, ShortcutHost, useShortcuts } from '../kit';
import { POINT_HINT_KEY, takeHint } from './deviceHints';
import { InterludeVideo } from './InterludeVideo';
import type { UploadTarget } from './PictureUpload';
import { PlayerCamera } from './PlayerCamera';
import { PlayerNotice } from './PlayerChat';
import { DiceOverlay } from './PlayerDice';
import { PlayerDragOverlay, PlayerRuler } from './PlayerDragOverlay';
import { HandoutOverlay, TurnBanner, TurnOrderStrip } from './PlayerOverlays';
import { PlayerPanel } from './PlayerPanel';
import { createPlayerSend } from './playerSend';
import { cancelHold, playerPointer, pointerMoved, setMeasuring, usePlayerPointer } from './playerPointer';
import { PlayerSound, VolumeControl } from './PlayerSound';
import { usePlayerStore } from './playerStore';

type Link = 'connecting' | 'open' | 'reconnecting' | 'revoked' | 'outdated';

// Long enough to read once; the hint never comes back on this device.
const HINT_MS = 10_000;

/**
 * The ruler and "Find me" over the map; M toggles the ruler and Esc puts it away. `onFindMe` is null while the
 * character's token is not on the map or the DM steers the camera.
 */
function MapTools({ onFindMe }: { onFindMe: (() => void) | null }) {
  const measuring = usePlayerPointer((s) => s.measuring);
  useShortcuts('Player', [{ keys: 'm', label: 'Measure distances', run: () => setMeasuring(!measuring) }]);
  useShortcuts('Player', [{ keys: 'Escape', label: 'Stop measuring', run: () => setMeasuring(false) }], measuring);
  return (
    <div className="player-map-tools" role="toolbar" aria-label="Map tools">
      <Button icon="ruler" label="Measure" shortcut="M" active={measuring} onClick={() => setMeasuring(!measuring)} />
      {onFindMe && <Button icon="target" label="Find me" title="Centre the map on your token" onClick={onFindMe} />}
      {measuring && <span className="player-map-hint">Drag on the map to measure</span>}
    </div>
  );
}

/**
 * Player view: renders only what the DM sends over `transport`. `lan` is the same transport when players
 * connect over the LAN or the relay, so the view can tell a lost connection from a DM who shows nothing;
 * `uploadTo` is that server, where a character's link may send pictures while the DM allows it. A character's
 * own view gets `PlayerPanel` beside the map (a bottom sheet on phones).
 */
export function PlayerApp(props: {
  transport: SyncTransport;
  lan: WebSocketTransport | null;
  uploadTo: UploadTarget | null;
}) {
  const { transport, lan, uploadTo } = props;
  const map = usePlayerStore((s) => s.map);
  const terrain = usePlayerStore((s) => s.terrain);
  const terrainRevision = usePlayerStore((s) => s.terrainRevision);
  const camera = usePlayerStore((s) => s.camera);
  const encounter = usePlayerStore((s) => s.encounter);
  const viewName = usePlayerStore((s) => s.viewName);
  const viewCombatantId = usePlayerStore((s) => s.viewCombatantId);
  const minute = usePlayerStore((s) => s.scene?.minute ?? null);
  const [link, setLink] = useState<Link>(lan ? 'connecting' : 'open');
  const [hint, setHint] = useState(false);
  const [findMe, setFindMe] = useState(0);
  const press = useRef({ x: 0, y: 0 });
  const send = useMemo(() => createPlayerSend(transport), [transport]);
  const onPointer = useCallback((event: MapPointerEvent) => playerPointer(event, press.current, send), [send]);

  useEffect(() => {
    const stop = transport.subscribe((payload) => {
      const { receive, resendNote } = usePlayerStore.getState();
      receive(payload);
      // Every resend starts with it, so the DM is there to take the note.
      if (payload.type === 'view') resendNote(send);
    });
    transport.send({ type: 'hello' });
    return stop;
  }, [transport, send]);

  useEffect(
    () =>
      lan?.watchLink((state) => {
        usePlayerStore.setState({ online: state === 'open' });
        if (state === 'revoked') {
          // A withdrawn link must not keep showing what it showed.
          usePlayerStore.setState({ map: null, terrain: null, encounter: null, fog: null, viewName: null });
          usePlayerStore.setState({ audio: null, scene: null, interlude: null, viewCombatantId: null });
          usePlayerStore.setState({ rollHistory: [], rollShown: null, handout: null, initiativeRolled: null });
        }
        setLink((prev) => (state !== 'closed' ? state : prev === 'open' ? 'reconnecting' : prev));
      }),
    [lan],
  );

  // The first map this device shows explains pointing, once.
  const showing = map !== null && link === 'open';
  useEffect(() => {
    if (showing && takeHint(window.localStorage, POINT_HINT_KEY)) setHint(true);
  }, [showing]);
  useEffect(() => {
    const timer = hint ? window.setTimeout(() => setHint(false), HINT_MS) : null;
    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [hint]);

  // The window on the DM's second screen is fullscreen without a title bar;
  // browser players close their own tab.
  const local = lan === null && isTauri();
  useEffect(() => {
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        getCurrentWindow().close().catch(useAppStore.getState().reportError);
      }
    };
    if (local) window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [local]);

  const linkStatus: Record<Link, string | null> = {
    connecting: 'Connecting to the DM…',
    reconnecting: 'Connection lost, reconnecting…',
    revoked: 'This link no longer works; ask the DM for the new one',
    outdated: 'The app was updated; reload this page',
    open: map ? null : 'Waiting for the DM to show a map',
  };
  const hints = hint ? [viewName, 'Hold the map to point at a spot', local ? 'Esc closes this window' : null] : [];
  const corner = [linkStatus[link], ...hints].filter((part) => part !== null).join(' · ');
  const ribbon = encounter && encounter.showTurnOrder && encounter.round > 0 && encounter.combatants.length > 0;
  const sheet = encounter?.sheet;
  const self = viewCombatantId ?? sheet?.id ?? null;
  const ownPoint = (self !== null && encounter?.combatants.find((c) => c.id === self)?.position) || null;
  const ownTurn =
    encounter && encounter.round > 0 && self !== null && encounter.activeCombatantId === self ? encounter.round : null;

  return (
    <div className="player-app">
      <div
        className="player-stage"
        onPointerDownCapture={(e) => {
          // A second finger means a pinch, not a ping.
          if (!e.isPrimary) cancelHold();
          press.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => pointerMoved(e.clientX, e.clientY)}
        onPointerCancel={cancelHold}
      >
        {map && terrain && (
          <MapView
            map={map}
            terrain={terrain}
            terrainVersion={terrainRevision}
            mode="player"
            fogMode="player"
            camera={camera?.mode ?? 'top'}
            ambient={map.ambientLight}
            followCamera={camera}
            minute={minute}
            onPointer={onPointer}
          >
            {SCENE_LAYERS.map(({ id, Component }) =>
              id === 'tokens' ? <TokenLayer key={id} selfCombatantId={self} /> : <Component key={id} />,
            )}
            <PlayerDragOverlay />
            <PlayerRuler />
            <PlayerCamera point={ownPoint} turn={ownTurn} request={findMe} follow={camera !== null} />
          </MapView>
        )}
        {map && <MapTools onFindMe={ownPoint && !camera ? () => setFindMe(findMe + 1) : null} />}
        {ribbon && <TurnOrderStrip encounter={encounter} />}
        {encounter && <TurnBanner encounter={encounter} />}
        <DiceOverlay />
        <div className="player-bottom">
          <div className="player-tools">
            {!sheet && <VolumeControl labelled />}
            <PlayerSound />
          </div>
          {corner && (
            <div className={link === 'open' ? 'player-status' : 'player-status problem'} role="status">
              {corner}
            </div>
          )}
        </div>
        <PlayerNotice />
      </div>
      {encounter && sheet && <PlayerPanel encounter={encounter} sheet={sheet} send={send} uploadTo={uploadTo} />}
      <HandoutOverlay />
      <InterludeVideo />
      <ShortcutHost />
    </div>
  );
}
