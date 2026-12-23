import { create } from 'zustand';
import { base64ToBytes, bytesToBase64 } from '@/core/binary';
import { errorMessage } from '@/core/errors';
import type { AssetRef, DocRef } from '@/core/model';
import { RemoteDmStorage } from '@/data/remoteDmStorage';
import { dataFilesChanged } from '@/data/tauriStorage';
import { useFogViewStore } from '@/render/fog/fogViewStore';
import { onSoundEffect, playEffect, reloadSounds, useSoundStore } from '@/sound/soundStore';
import { useAppStore } from '@/state/appStore';
import { useCalendarStore } from '@/state/calendarStore';
import { campaignDocsChanged, onCampaignDocsChanged } from '@/state/campaignDocs';
import { onEncounterChange, setEncounterRemote } from '@/state/encounterStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePingStore } from '@/state/pingStore';
import { usePlayerUploadStore } from '@/state/playerUploadStore';
import { setConnectedViews, useConnectedViewsStore } from './connectedViews';
import { runDmCall, setDmCallRunner, type DmCall } from './dmCalls';
import { useLinkServersStore } from './linkCards';
import { createDesktopEncounter, createRemoteEncounter } from './mirrorEncounter';
import {
  mirrorText,
  parseMirrorCommand,
  parseMirrorFrame,
  type MirrorCommand,
  type MirrorFrame,
} from './mirrorProtocol';
import { startDesktopSession, startRemoteSession, type SessionWriters } from './mirrorSession';
import { usePlayerDataStore } from './playerData';
import { useViewLinksStore } from './views';
import { ReconnectingSocket } from './wsTransport';

/**
 * Text channel between the desktop app and its remote DMs (the DM's second device on the LAN): the LAN server's
 * `@dm` frames on the desktop, the remote DM's own socket on the other side.
 */
export interface MirrorChannel {
  send(text: string): void;
  onText(handler: (text: string) => void): () => void;
  /** Calls `handler` with whether the channel is open: now and on every connect and disconnect. */
  watchConnection(handler: (open: boolean) => void): () => void;
}

type SendFrame = (frame: MirrorFrame) => void;

/**
 * The desktop state a remote DM only shows: fog, player views, waiting requests, links and connected players.
 * `sendAll` sends all of it; each part goes out again when it changes.
 */
function startShownState(send: SendFrame): { sendAll(): void; stop(): void } {
  const sendFog = () => {
    const { fog, computeMs } = useFogViewStore.getState();
    send({ type: 'fog', fog: fog && { size: fog.size, cells: bytesToBase64(fog.cells) }, computeMs });
  };
  const sendViews = () => {
    const { views, linked, campaignId, features, players } = useViewLinksStore.getState();
    send({ type: 'views', views, linked, campaignId, features, players });
  };
  const sendInbox = () => {
    const { pending: uploads, accepted } = usePlayerUploadStore.getState();
    send({ type: 'inbox', edits: usePlayerDataStore.getState().pending, uploads, accepted });
  };
  const sendLinks = () => {
    const { tokens, lanHosts, onlineBase } = useLinkServersStore.getState();
    send({ type: 'links', tokens, lanHosts, onlineBase });
  };
  const sendConnected = () => send({ type: 'connected', connected: useConnectedViewsStore.getState().connected });
  const unsubscribers = [
    useFogViewStore.subscribe((state, previous) => {
      if (state.fog !== previous.fog || state.computeMs !== previous.computeMs) sendFog();
    }),
    useViewLinksStore.subscribe((state, previous) => {
      const changed = state.views !== previous.views || state.linked !== previous.linked;
      const campaign = state.campaignId !== previous.campaignId || state.players !== previous.players;
      if (changed || campaign || state.features !== previous.features) sendViews();
    }),
    usePlayerDataStore.subscribe((state, previous) => {
      if (state.pending !== previous.pending) sendInbox();
    }),
    usePlayerUploadStore.subscribe(sendInbox),
    useLinkServersStore.subscribe(sendLinks),
    useConnectedViewsStore.subscribe(sendConnected),
  ];
  return {
    sendAll: () => {
      sendFog();
      sendViews();
      sendInbox();
      sendLinks();
      sendConnected();
    },
    stop: () => {
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
    },
  };
}

/** Pings of both sides: `send` gets the desktop's own and the players', `add` shows a remote DM's here. */
function startPingRelay(send: SendFrame): {
  add(at: Extract<MirrorCommand, { type: 'ping' }>['at']): void;
  stop(): void;
} {
  let relayed = false;
  const stop = usePingStore.subscribe((state, previous) => {
    const known = new Set(previous.pings.map((p) => p.id));
    for (const ping of state.pings.filter((p) => !known.has(p.id) && !relayed)) {
      send({ type: 'ping', at: ping.at, by: ping.by });
    }
  });
  return {
    add: (at) => {
      relayed = true;
      usePingStore.getState().add({ at, by: 'DM', from: null });
      relayed = false;
    },
    stop,
  };
}

function playRemoteEffect(asset: AssetRef, volume: number): void {
  const effect = useSoundStore
    .getState()
    .library.effects.find((e) => e.asset.area === asset.area && e.asset.path === asset.path);
  if (!effect) {
    throw new Error('The remote DM played a sound effect this computer does not have; reload its library');
  }
  playEffect({ ...effect, volume });
}

const desktopWriters: SessionWriters = {
  // The desktop loads the calendar of its encounter's campaign itself; one
  // of another campaign is a late message.
  calendar: (value) => {
    if (value && value.campaignId === useCalendarStore.getState().campaignId) {
      useCalendarStore.setState({ calendar: value.calendar });
    }
  },
  lastEncounter: (lastEncounter) => {
    const { settings, setSettings, reportError } = useAppStore.getState();
    if (settings) setSettings({ ...settings, lastEncounter }).catch(reportError);
  },
};

export interface MirrorPublisherOptions {
  /** Moves the running encounter to another map, as Play's map dialog does on the desktop. */
  changeMap(ref: DocRef | null): Promise<void>;
}

/**
 * Desktop side of the remote DM: sends the encounter (snapshots, then the patches of every change), its map, the
 * fog the visibility worker computed, the session and the player views to the remote DMs, and applies their
 * commands. An update is applied only on top of the state it was made on: when the desktop made a tracked change
 * meanwhile (`base` moved), an earlier one was refused (`epoch` moved) or the encounter changed, the remote DM
 * gets a snapshot instead. Log, chat and fog patches never conflict, so they always apply. Returns the stop
 * function.
 */
export function startDmMirrorPublisher(channel: MirrorChannel, options: MirrorPublisherOptions): () => void {
  const reportError = (error: unknown) => useAppStore.getState().reportError(error);
  // Without a remote DM nothing is encoded: snapshots and maps are large.
  let open = false;
  const send: SendFrame = (frame) => {
    if (open) channel.send(mirrorText(frame));
  };
  const encounter = createDesktopEncounter(send);
  const session = startDesktopSession(desktopWriters, (change) => send({ type: 'session', change }));
  const shown = startShownState(send);
  const pings = startPingRelay(send);

  const sendAll = (mapKey?: string | null) => {
    encounter.sendAll(mapKey);
    send({ type: 'session', change: session.all() });
    shown.sendAll();
  };

  const handle = (command: MirrorCommand) => {
    switch (command.type) {
      case 'hello':
        sendAll(command.mapKey);
        break;
      case 'update':
        encounter.update(command);
        break;
      case 'undo':
      case 'redo':
        encounter.step(command);
        break;
      case 'session':
        session.receive(command.change);
        break;
      case 'ping':
        pings.add(command.at);
        break;
      case 'effect':
        playRemoteEffect(command.asset, command.volume);
        break;
      case 'changeMap':
        options.changeMap(command.ref).catch(reportError);
        break;
      case 'refresh':
        campaignDocsChanged();
        // The relay may hold the old content of what was written.
        dataFilesChanged('');
        Promise.all([useLibraryStore.getState().refreshAll(), reloadSounds()]).catch(reportError);
        break;
      case 'call': {
        const { id } = command;
        runDmCall(command.call).then(
          (value) => send({ type: 'answer', id, value, error: null }),
          (error: unknown) => send({ type: 'answer', id, value: null, error: errorMessage(error) }),
        );
        break;
      }
    }
  };

  const unsubscribers = [
    channel.onText((text) => {
      try {
        const command = parseMirrorCommand(text);
        if (command) {
          handle(command);
        } else {
          send({ type: 'version' });
        }
      } catch (error) {
        reportError(error);
      }
    }),
    // The remote DMs missed everything while none was connected or this
    // window was away. A snapshot of a map they lack makes them ask for it.
    channel.watchConnection((connected) => {
      open = connected;
      if (open) sendAll();
    }),
    onEncounterChange(encounter.changed),
    onCampaignDocsChanged(() => send({ type: 'campaignDocs' })),
    session.stop,
    shown.stop,
    pings.stop,
  ];

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}

interface RemoteDmState {
  /** Host (`name:port`) of the desktop app this window controls; null in the desktop app itself. */
  host: string | null;
  /** The DM link's token. */
  token: string;
  connected: boolean;
  /** The encounter shown is the desktop's, received since the last connect. */
  synced: boolean;
  /** The DM replaced the link; this page stays disconnected. */
  revoked: boolean;
  /** The desktop app is of another version than this page, which only a reload fixes. */
  outdated: boolean;
  /** Counts the connections this window opened; a new one replaces the socket. */
  generation: number;
}

/** Whether this window is a remote DM and how its connection stands; the banner shows it. */
export const useRemoteDmStore = create<RemoteDmState>(() => ({
  host: null,
  token: '',
  connected: false,
  synced: false,
  revoked: false,
  outdated: false,
  generation: 0,
}));

export interface MirrorClientOptions {
  /** Calls the handler after every file this window writes; the desktop then reads its library again. */
  watchWrites?(handler: () => void): () => void;
}

// Writes come in bursts (an editor save, a pack copy); one refresh follows.
const REFRESH_DELAY_MS = 500;

/** Tells the DM something, unless the same notice still shows: clicks may come in bursts. */
function notifyOnce(text: string): void {
  const { notices, notify } = useAppStore.getState();
  if (!notices.some((notice) => notice.message === text)) notify(text, 'info');
}

function refusedText(): string {
  return useRemoteDmStore.getState().outdated
    ? 'Nothing was changed: the desktop app was updated; reload this page'
    : 'Nothing was changed: not connected to the desktop app';
}

const remoteWriters: SessionWriters = {
  calendar: (value) =>
    useCalendarStore.setState({ campaignId: value?.campaignId ?? null, calendar: value?.calendar ?? null }),
  lastEncounter: (lastEncounter) => {
    const { settings } = useAppStore.getState();
    if (settings) useAppStore.setState({ settings: { ...settings, lastEncounter } });
  },
};

/** Calls the desktop runs for this window, each answered by its id. */
function createRemoteCalls(clientId: string, send: (command: MirrorCommand) => boolean) {
  const calls = new Map<string, { resolve: (value: string | null) => void; reject: (error: Error) => void }>();
  let nextId = 1;
  return {
    run: (call: DmCall): Promise<string | null> => {
      const { promise, resolve, reject } = Promise.withResolvers<string | null>();
      const id = `${clientId}:call:${nextId++}`;
      if (send({ type: 'call', id, call })) {
        calls.set(id, { resolve, reject });
      } else {
        reject(new Error('Not connected to the desktop app'));
      }
      return promise;
    },
    answer: ({ id, value, error }: Extract<MirrorFrame, { type: 'answer' }>) => {
      const call = calls.get(id);
      calls.delete(id);
      if (error === null) call?.resolve(value);
      else call?.reject(new Error(error));
    },
    // Their answers would come over the closed socket: they never will.
    fail: () => {
      for (const call of calls.values()) {
        call.reject(new Error('Lost the connection to the desktop app'));
      }
      calls.clear();
    },
  };
}

type ShownFrame = Extract<MirrorFrame, { type: 'fog' | 'views' | 'inbox' | 'links' | 'connected' }>;

/** Puts a frame of `startShownState` into this window's stores. */
function showFrame(frame: ShownFrame): void {
  switch (frame.type) {
    case 'fog': {
      const fog = frame.fog && { size: frame.fog.size, cells: base64ToBytes(frame.fog.cells) };
      useFogViewStore.getState().setFog(fog, null, frame.computeMs);
      break;
    }
    case 'views':
      useViewLinksStore.setState({
        views: frame.views,
        linked: frame.linked,
        campaignId: frame.campaignId,
        features: frame.features,
        players: frame.players,
      });
      break;
    case 'inbox':
      usePlayerDataStore.setState({ pending: frame.edits });
      usePlayerUploadStore.setState({ pending: frame.uploads, accepted: frame.accepted });
      break;
    case 'links':
      useLinkServersStore.setState({ tokens: frame.tokens, lanHosts: frame.lanHosts, onlineBase: frame.onlineBase });
      break;
    case 'connected':
      setConnectedViews(frame.connected);
      break;
  }
}

/** Sends this window's own pings with `send`; `show` adds one of the desktop's without echoing it. */
function startRemotePings(send: (command: MirrorCommand) => void) {
  let showing = false;
  const stop = usePingStore.subscribe((state, previous) => {
    const known = new Set(previous.pings.map((p) => p.id));
    const mine = state.pings.filter((p) => !known.has(p.id) && p.by === 'DM' && p.from === null);
    for (const ping of showing ? [] : mine) {
      send({ type: 'ping', at: ping.at });
    }
  });
  return {
    show: ({ at, by }: Extract<MirrorFrame, { type: 'ping' }>) => {
      showing = true;
      usePingStore.getState().add({ at, by, from: null });
      showing = false;
    },
    stop,
  };
}

// Sends a command of the running mirror client; false while disconnected.
let sendToDesktop: ((command: MirrorCommand) => boolean) | null = null;

/**
 * Remote DM side: shows the desktop's encounter, map, fog, session and player views, sends every local change as
 * patches with the desktop state it was made on, and undo and redo as commands for the desktop's history. Without
 * a connection, changes are refused at once with a notice instead of being shown and lost. Returns the stop
 * function.
 */
export function startDmMirrorClient(channel: MirrorChannel, options: MirrorClientOptions = {}): () => void {
  const clientId = Math.random().toString(36).slice(2);
  let connected = false;
  const send = (command: MirrorCommand): boolean => {
    const sent = connected && !useRemoteDmStore.getState().outdated;
    if (sent) channel.send(mirrorText(command));
    return sent;
  };
  const sendOrTell = (command: MirrorCommand) => {
    if (!send(command)) notifyOnce(refusedText());
  };
  const refuse = () => notifyOnce(refusedText());
  let cancelRefresh: () => void = () => undefined;

  const encounter = createRemoteEncounter({
    clientId,
    send,
    onSynced: (synced) => useRemoteDmStore.setState({ synced }),
    onRefused: refuse,
    notify: (text) => useAppStore.getState().notify(text, 'info'),
  });
  const session = startRemoteSession(remoteWriters, (change) => send({ type: 'session', change }), refuse);
  const calls = createRemoteCalls(clientId, send);
  const pings = startRemotePings(sendOrTell);

  const disconnect = () => {
    encounter.disconnect();
    session.disconnect();
    calls.fail();
  };

  const receive = (frame: MirrorFrame) => {
    switch (frame.type) {
      case 'version':
        break;
      case 'map':
      case 'snapshot':
      case 'patches':
        encounter.receive(frame);
        break;
      case 'fog':
      case 'views':
      case 'inbox':
      case 'links':
      case 'connected':
        showFrame(frame);
        break;
      case 'session':
        session.receive(frame.change);
        break;
      case 'campaignDocs':
        campaignDocsChanged();
        break;
      case 'answer':
        calls.answer(frame);
        break;
      case 'ping':
        pings.show(frame);
        break;
    }
  };

  useRemoteDmStore.setState({ outdated: false });
  sendToDesktop = send;
  setEncounterRemote(encounter.remote);
  setDmCallRunner(calls.run);

  const unsubscribers = [
    channel.onText((text) => {
      const frame = parseMirrorFrame(text);
      if (!frame) {
        useRemoteDmStore.setState({ outdated: true });
        disconnect();
      } else if (!useRemoteDmStore.getState().outdated) {
        receive(frame);
      }
    }),
    channel.watchConnection((open) => {
      connected = open;
      useRemoteDmStore.setState({ connected: open });
      if (open) {
        encounter.hello();
      } else {
        disconnect();
      }
    }),
    onSoundEffect((asset, volume) => sendOrTell({ type: 'effect', asset, volume })),
    options.watchWrites?.(() => {
      cancelRefresh();
      const timer = setTimeout(() => send({ type: 'refresh' }), REFRESH_DELAY_MS);
      cancelRefresh = () => clearTimeout(timer);
    }) ?? (() => undefined),
    session.stop,
    pings.stop,
  ];

  return () => {
    setEncounterRemote(null);
    setDmCallRunner(null);
    sendToDesktop = null;
    cancelRefresh();
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}

/** Asks the desktop to move its encounter to another map, as Play's map dialog does there. */
export function remoteChangeMap(ref: DocRef | null): void {
  if (!sendToDesktop) {
    throw new Error('This window controls no desktop app');
  }
  if (!sendToDesktop({ type: 'changeMap', ref })) {
    throw new Error(refusedText());
  }
}

/** The remote DM's socket to the desktop's LAN server; reconnects until closed or until the link is replaced. */
export class RemoteDmSocket implements MirrorChannel {
  private readonly handlers = new Set<(text: string) => void>();
  private readonly socket: ReconnectingSocket;

  constructor(url: string, createSocket: (url: string) => WebSocket = (u) => new WebSocket(u)) {
    this.socket = new ReconnectingSocket(url, createSocket, {
      open: () => undefined,
      text: (data) => {
        for (const handler of this.handlers) {
          handler(data);
        }
      },
    });
  }

  /** The DM replaced the link; the socket stays closed. */
  get revoked(): boolean {
    return this.socket.revoked;
  }

  send(text: string): void {
    this.socket.send(text);
  }

  onText(handler: (text: string) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  watchConnection(handler: (open: boolean) => void): () => void {
    return this.socket.watchConnection(handler);
  }

  close(): void {
    this.socket.close();
  }
}

/**
 * Connects this window as the remote DM of the desktop app in `useRemoteDmStore` (set by `dm.tsx` from the DM
 * link) and starts the mirror; returns the stop function.
 */
export function startRemoteDm(): () => void {
  const { host, token } = useRemoteDmStore.getState();
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new RemoteDmSocket(`${scheme}://${host}/ws?token=${encodeURIComponent(token)}`);
  const storage = useAppStore.getState().repository.storage;
  const watchWrites = storage instanceof RemoteDmStorage ? storage.watchWrites.bind(storage) : undefined;
  const stopClient = startDmMirrorClient(socket, { watchWrites });
  const stopWatching = socket.watchConnection((open) =>
    useRemoteDmStore.setState({ revoked: !open && socket.revoked }),
  );
  return () => {
    stopWatching();
    stopClient();
    socket.close();
  };
}
