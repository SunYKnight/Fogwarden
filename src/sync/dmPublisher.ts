import { DiceError } from '@/core/rules/dice';
import type { BattleMap } from '@/core/model';
import { useFogViewStore } from '@/render/fog/fogViewStore';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePingStore } from '@/state/pingStore';
import { useDmCameraStore } from './cameraStore';
import { setConnectedViews } from './connectedViews';
import { useHandoutStore } from './handoutStore';
import { onPlayerNotice, usePlayerDataStore } from './playerData';
import { usePlayerViewStore } from './playerViewStore';
import { filterMapForPlayers, playerMapInputs } from './playerFilter';
import { handlePlayerRequest, pingAudience } from './playerRequests';
import type { DmTransport, PlayerMap, PlayerRequest, SyncPayload } from './protocol';
import { useViewLinksStore } from './views';
import { createViewBuilder, createViewFogCache, viewMessages, type ViewState } from './viewState';

// Unique across restarts: players skip a map or terrain they already have.
let mapRevision = Date.now();
let terrainRevision = Date.now();

/** Whether two maps have the same heights on the same grid, so a height field built for one fits the other. */
function sameTerrain(a: BattleMap, b: BattleMap): boolean {
  return (
    a.terrain.heights === b.terrain.heights &&
    a.terrain.samplesPerSquare === b.terrain.samplesPerSquare &&
    a.grid.squaresX === b.grid.squaresX &&
    a.grid.squaresY === b.grid.squaresY &&
    a.grid.feetPerSquare === b.grid.feetPerSquare
  );
}

/** The filtered map every view gets, in two messages: its terrain heights (megabytes) and everything else. */
function createMapSource() {
  let source: { map: BattleMap | null; inputs: string } = { map: null, inputs: '' };
  let playerMap: PlayerMap | null = null;
  // First map revision sent with the current terrain.
  let terrainSince = mapRevision + 1;

  const mapMessage = (): SyncPayload => ({ type: 'map', revision: mapRevision, map: playerMap });
  const terrainMessage = (): SyncPayload[] =>
    source.map ? [{ type: 'terrain', revision: terrainRevision, heights: source.map.terrain.heights }] : [];

  return {
    /** Takes over the open map; returns what every view needs because of it, nothing while it is the same. */
    update(): SyncPayload[] {
      const { map, encounter } = useEncounterStore.getState();
      const shown = encounter ? map : null;
      const inputs = shown && encounter ? playerMapInputs(shown, encounter) : '';
      let messages: SyncPayload[] = [];
      if (shown !== source.map || inputs !== source.inputs) {
        const keepsTerrain = shown !== null && source.map !== null && sameTerrain(shown, source.map);
        const filtered = shown && encounter ? filterMapForPlayers(shown, encounter) : null;
        source = { map: shown, inputs };
        mapRevision++;
        if (!keepsTerrain) {
          terrainRevision++;
          terrainSince = mapRevision;
        }
        if (filtered) {
          const { heights: _sentAlone, ...terrain } = filtered.terrain;
          playerMap = { ...filtered, terrain };
        } else {
          playerMap = null;
        }
        messages = keepsTerrain ? [mapMessage()] : [...terrainMessage(), mapMessage()];
      }
      return messages;
    },
    /** What a receiver holding the map of revision `held` lacks; a map always came after its terrain. */
    missing(held: number | undefined): SyncPayload[] {
      const hasTerrain = held !== undefined && held >= terrainSince && held <= mapRevision;
      return [...(hasTerrain ? [] : terrainMessage()), ...(held === mapRevision ? [] : [mapMessage()])];
    },
  };
}

/** Carries out what a player asked for; answers go to `reply`, failures to the DM. */
function runPlayerRequest(view: string, request: PlayerRequest, reply: (payload: SyncPayload) => void): void {
  try {
    handlePlayerRequest(view, request, reply);
  } catch (error) {
    const { notify, reportError } = useAppStore.getState();
    // Only a modified player page sends dice the DM cannot read.
    if (error instanceof DiceError) {
      notify(`A player's roll was refused: ${error.message}`, 'info');
    } else {
      reportError(error);
    }
  }
}

/** Calls `publish` whenever something a view shows besides the encounter itself may have changed. */
function watchViewInputs(publish: () => void): (() => void)[] {
  return [
    useHandoutStore.subscribe(publish),
    usePlayerViewStore.subscribe(publish),
    usePlayerDataStore.subscribe((state, previous) => {
      if (state.notes !== previous.notes || state.overlays !== previous.overlays) publish();
    }),
    useFogViewStore.subscribe((state, previous) => {
      if (state.fog !== previous.fog || state.sources !== previous.sources) publish();
    }),
    useViewLinksStore.subscribe((state, previous) => {
      if (state.linked !== previous.linked || state.features !== previous.features) publish();
    }),
    useLibraryStore.subscribe((state, previous) => {
      const { creature, spell } = state.listings;
      const changed = creature !== previous.listings.creature || spell !== previous.listings.spell;
      if (changed || state.characterSheets !== previous.characterSheets) publish();
    }),
    useAppStore.subscribe((state, previous) => {
      if (state.settings !== previous.settings) publish();
    }),
  ];
}

/**
 * Sends the open encounter to the player views, filtered on the DM side per view: the party sees what any
 * vision source sees, a player character's view only what that character sees, plus that character's sheet (the
 * full sheet with the player's stored changes while the campaign allows it, its text only when it changed), the
 * chat lines it may read and its notes. The map (the same for every view) goes out when it or its
 * player-relevant encounter inputs change, its terrain only when the heights do, each view's encounter, fog,
 * handout, new chat lines and notes when their content changes, and the DM camera while 'push camera' is on.
 * Pings go to the views that see their spot. Only views with receivers on some transport are computed. A
 * transport's resend request (a player's hello, or its own reconnect) gets the full state of the requested views;
 * players' requests are carried out by `handlePlayerRequest`. The transports stay open when the publisher stops;
 * their owners close them.
 */
export function startDmPublisher(transports: DmTransport[]): () => void {
  const activeOn = new Map<DmTransport, ReadonlySet<string>>();
  const sent = new Map<string, ViewState>();
  const mapSource = createMapSource();
  const fogCache = createViewFogCache();
  const buildView = createViewBuilder(fogCache);
  let pushing = false;

  const activeViews = () => [...new Set([...activeOn.values()].flatMap((views) => [...views]))];

  const sendAll = (views: readonly string[], payload: SyncPayload) => {
    for (const transport of transports) {
      transport.send(views, payload);
    }
  };

  const publishMap = () => {
    for (const payload of mapSource.update()) {
      sendAll(activeViews(), payload);
    }
  };

  const publishView = (view: string): ViewState => {
    const last = sent.get(view);
    const next = buildView(view, last);
    sent.set(view, next);
    for (const payload of viewMessages(view, last, next)) {
      sendAll([view], payload);
    }
    return next;
  };

  const publishViews = () => {
    for (const view of activeViews()) {
      publishView(view);
    }
  };

  const publishCamera = () => {
    const { push, camera } = useDmCameraStore.getState();
    // Releasing the push hands the camera back to the player views once.
    if (push || pushing) {
      sendAll(activeViews(), { type: 'camera', camera: push ? camera : null });
    }
    pushing = push;
  };

  // Changes go to every transport first, so the resend can repeat the
  // current state to this transport alone.
  const resend = (transport: DmTransport, view: string | null, heldMap?: number) => {
    const views = view === null ? [...(activeOn.get(transport) ?? [])] : [view];
    publishMap();
    for (const payload of mapSource.missing(heldMap)) {
      transport.send(views, payload);
    }
    for (const each of views) {
      for (const payload of viewMessages(each, undefined, publishView(each))) {
        transport.send([each], payload);
      }
    }
    const { push, camera } = useDmCameraStore.getState();
    transport.send(views, { type: 'camera', camera: push ? camera : null });
  };

  const watchViews = (transport: DmTransport) =>
    transport.watchViews((views) => {
      activeOn.set(transport, views);
      const active = new Set(activeViews());
      for (const view of sent.keys()) {
        if (!active.has(view)) {
          sent.delete(view);
        }
      }
      setConnectedViews(active);
    });

  const unsubscribers = [
    ...transports.map(watchViews),
    ...transports.map((transport) => transport.onResend((view, heldMap) => resend(transport, view, heldMap))),
    ...transports.map((transport) =>
      transport.onPlayerRequest((view, request) =>
        runPlayerRequest(view, request, (payload) => sendAll([view], payload)),
      ),
    ),
    onPlayerNotice((view, text, settles) => sendAll([view], { type: 'notice', text, ...(settles && { settles }) })),
    usePingStore.subscribe((state, previous) => {
      const known = new Set(previous.pings.map((p) => p.id));
      for (const ping of state.pings.filter((p) => !known.has(p.id))) {
        const audience = pingAudience(ping.at, ping.from, activeViews(), fogCache.cells);
        sendAll(audience, { type: 'ping', at: ping.at, by: ping.by });
      }
    }),
    useEncounterStore.subscribe(() => {
      publishMap();
      publishViews();
    }),
    useDmCameraStore.subscribe(publishCamera),
    ...watchViewInputs(publishViews),
  ];
  // Nothing was sent yet, so this sends everything to every watched view.
  publishMap();
  publishViews();
  publishCamera();

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
    setConnectedViews([]);
  };
}
