import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEncounter, defaultSettings, noPlayerFeatures, PARTY_VIEW, type Encounter } from '@/core/model';
import { MemoryStorage } from '@/data/memoryStorage';
import type { useFogViewStore } from '@/render/fog/fogViewStore';
import type { useAppStore } from '@/state/appStore';
import type * as Autosave from '@/state/autosave';
import { addLog, createPc } from '@/state/encounterActions';
import type { useEncounterStore } from '@/state/encounterStore';
import { appendChat, chatLine, chatVisibleTo, DM_NAME } from './chat';
import type * as Calls from './dmCalls';
import type * as Mirror from './dmMirror';
import type { useLinkServersStore } from './linkCards';
import type * as PlayerData from './playerData';
import { MIRROR_PROTOCOL_VERSION } from './mirrorProtocol';
import type { useHandoutStore } from './handoutStore';
import type { usePlayerViewStore } from './playerViewStore';
import type { useViewLinksStore } from './views';

/** One side's own module instances: the desktop app and the remote DM run in separate windows. */
interface World {
  mirror: typeof Mirror;
  store: typeof useEncounterStore;
  app: typeof useAppStore;
  autosave: typeof Autosave;
  fog: typeof useFogViewStore;
  links: typeof useViewLinksStore;
  servers: typeof useLinkServersStore;
  playerData: typeof PlayerData;
  calls: typeof Calls;
  handout: typeof useHandoutStore;
  playerView: typeof usePlayerViewStore;
}

// Dynamic imports after a module reset give each side its own stores; a
// static import would share one set between both.
async function loadWorld(): Promise<World> {
  vi.resetModules();
  const [mirror, store, app, autosave, fogView, repository, views, linkCards, playerData, calls, handout, playerView] =
    await Promise.all([
      import('./dmMirror'),
      import('@/state/encounterStore'),
      import('@/state/appStore'),
      import('@/state/autosave'),
      import('@/render/fog/fogViewStore'),
      import('@/data/repository'),
      import('./views'),
      import('./linkCards'),
      import('./playerData'),
      import('./dmCalls'),
      import('./handoutStore'),
      import('./playerViewStore'),
    ]);
  const storage = new MemoryStorage();
  app.useAppStore.setState({ repository: new repository.Repository(storage), settings: defaultSettings() });
  return {
    mirror,
    store: store.useEncounterStore,
    app: app.useAppStore,
    autosave,
    fog: fogView.useFogViewStore,
    links: views.useViewLinksStore,
    servers: linkCards.useLinkServersStore,
    playerData,
    calls,
    handout: handout.useHandoutStore,
    playerView: playerView.usePlayerViewStore,
  };
}

/** One end of an in-memory socket; messages wait in `outbox` until `settle` delivers them. */
class TestChannel implements Mirror.MirrorChannel {
  readonly outbox: string[] = [];
  private readonly handlers = new Set<(text: string) => void>();
  private readonly connection = new Set<(open: boolean) => void>();
  private open = false;

  send(text: string): void {
    if (this.open) this.outbox.push(text);
  }

  onText(handler: (text: string) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  watchConnection(handler: (open: boolean) => void): () => void {
    this.connection.add(handler);
    handler(this.open);
    return () => this.connection.delete(handler);
  }

  connect(): void {
    this.open = true;
    for (const handler of this.connection) {
      handler(true);
    }
  }

  disconnect(): void {
    this.open = false;
    this.outbox.length = 0;
    for (const handler of this.connection) {
      handler(false);
    }
  }

  receive(text: string): void {
    for (const handler of this.handlers) {
      handler(text);
    }
  }
}

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  vi.unstubAllGlobals();
  vi.doUnmock('@/sync/fogTracker');
  vi.doUnmock('@/sync/dmPublisher');
  vi.doUnmock('@/sync/atmospherePublisher');
  vi.doUnmock('@/state/journalRecorder');
  vi.doUnmock('@/sound/dmSound');
});

function fight(): Encounter {
  const encounter = createEncounter('Ambush', 'c1', null);
  encounter.combatants = [createPc({ name: 'Thorin', armorClass: 16, maxHp: 30, senses: {}, visionSource: true })];
  return encounter;
}

/** The desktop app with an encounter open and `count` remote DMs connected to it, all caught up. */
async function connectedTo(count: number) {
  const desktop = await loadWorld();
  desktop.store.getState().open(fight(), null);
  const desktopEnd = new TestChannel();
  stops.push(desktop.mirror.startDmMirrorPublisher(desktopEnd, { changeMap: vi.fn() }));
  const remotes: { world: World; end: TestChannel }[] = [];
  for (let i = 0; i < count; i++) {
    const world = await loadWorld();
    const end = new TestChannel();
    stops.push(world.mirror.startDmMirrorClient(end));
    remotes.push({ world, end });
  }
  // Everything the desktop sent, to check what never leaves it.
  const delivered: string[] = [];
  const settle = () => {
    while (desktopEnd.outbox.length + remotes.reduce((sum, r) => sum + r.end.outbox.length, 0) > 0) {
      for (const text of desktopEnd.outbox.splice(0)) {
        delivered.push(text);
        for (const { end } of remotes) end.receive(text);
      }
      for (const { end } of remotes) {
        for (const text of end.outbox.splice(0)) desktopEnd.receive(text);
      }
    }
  };
  desktopEnd.connect();
  for (const { end } of remotes) end.connect();
  settle();
  return { desktop, desktopEnd, remotes, settle, delivered };
}

/** The desktop app with one remote DM. */
async function connected() {
  const { desktop, desktopEnd, remotes, settle, delivered } = await connectedTo(1);
  const { world: laptop, end: laptopEnd } = remotes[0]!;
  return { desktop, laptop, desktopEnd, laptopEnd, settle, delivered };
}

const encounterOf = (world: World) => world.store.getState().encounter!;

describe('remote DM mirror', () => {
  it('sends a remote change through the desktop update and its undo history back', async () => {
    const { desktop, laptop, settle } = await connected();
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));

    laptop.store.getState().update((d) => void (d.combatants[0]!.name = 'Thorin II'), 'Rename');
    // Shown at once, before the desktop answers.
    expect(encounterOf(laptop).combatants[0]!.name).toBe('Thorin II');
    settle();
    expect(encounterOf(desktop).combatants[0]!.name).toBe('Thorin II');
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(desktop.store.getState().canUndo).toBe(true);
    expect(laptop.store.getState().canUndo).toBe(true);

    expect(laptop.store.getState().undo()).toBeNull();
    settle();
    expect(encounterOf(desktop).combatants[0]!.name).toBe('Thorin');
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(laptop.store.getState().canRedo).toBe(true);

    desktop.fog
      .getState()
      .setFog({ size: { cellsX: 2, cellsY: 1, cellFt: 2.5 }, cells: Uint8Array.of(0, 255) }, null, 3);
    settle();
    expect(laptop.fog.getState()).toMatchObject({
      fog: { size: { cellsX: 2, cellsY: 1, cellFt: 2.5 }, cells: Uint8Array.of(0, 255) },
      computeMs: 3,
    });
  });

  it('refuses a change made on a state the desktop changed meanwhile and resends the encounter', async () => {
    const { desktop, laptop, settle } = await connected();
    laptop.store.getState().update((d) => void (d.combatants[0]!.name = 'Thorin II'), 'Rename');
    desktop.store.getState().update((d) => void (d.round = 2), 'Next round');
    settle();
    expect(encounterOf(desktop)).toMatchObject({ round: 2, combatants: [{ name: 'Thorin' }] });
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(laptop.app.getState().notices.map((n) => n.kind)).toEqual(['info']);
  });

  it('never applies an update made on top of a refused one', async () => {
    const { desktop, laptop, settle } = await connected();
    const [second, third] = [fight().combatants[0]!, fight().combatants[0]!];
    desktop.store.getState().update((d) => void d.combatants.push(second, third), 'Add two');
    settle();
    const messages = () => laptop.app.getState().notices.map((n) => n.message);
    laptop.store.getState().update((d) => void d.combatants.reverse(), 'Reorder');
    // Two changes on the desktop meanwhile, so its count reaches the third's.
    laptop.store.getState().update((d) => void (d.combatants[0]!.hp.current = 20), 'Damage');
    laptop.store.getState().update((d) => void (d.combatants[0]!.hp.current = 10), 'Damage');
    desktop.store.getState().update((d) => void (d.round = 1), 'Move');
    desktop.store.getState().update((d) => void (d.round = 2), 'Move');
    settle();
    expect(encounterOf(desktop).combatants.map((c) => c.hp.current)).toEqual([30, 30, 30]);
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(messages()).toEqual(['The encounter changed on the desktop first; your last 3 changes were undone']);

    laptop.store.getState().update((d) => void (d.combatants[0]!.hp.current = 5), 'Damage');
    settle();
    expect(encounterOf(desktop).combatants[0]!.hp.current).toBe(5);
  });

  it('keeps a chat line on its way when another change is refused', async () => {
    const { desktop, laptop, settle } = await connected();
    laptop.store.getState().update((d) => void (d.round = 5), 'Round');
    laptop.store.getState().update((d) => appendChat(d, chatLine(null, DM_NAME, 'all', 'say', 'Hello')));
    desktop.store.getState().update((d) => void (d.round = 2), 'Next round');
    settle();
    expect(encounterOf(desktop).chat.map((line) => line.text)).toEqual(['Hello']);
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
  });

  it('refuses changes while disconnected instead of showing them', async () => {
    const { desktop, laptop, laptopEnd, settle } = await connected();
    laptopEnd.disconnect();
    laptop.store.getState().update((d) => void (d.combatants[0]!.hp.current = 1), 'Damage');
    laptop.store.getState().update((d) => void (d.round = 9), 'Next round');
    laptop.store.getState().undo();
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    laptop.playerView.setState({ showTurnOrder: false });
    expect(laptop.playerView.getState().showTurnOrder).toBe(true);
    const message = 'Nothing was changed: not connected to the desktop app';
    expect(laptop.app.getState().notices.map((n) => n.message)).toEqual([message]);
    laptopEnd.connect();
    settle();
    laptop.store.getState().update((d) => void (d.round = 3), 'Next round');
    settle();
    expect(encounterOf(desktop)).toMatchObject({ round: 3, combatants: [{ hp: { current: 30 } }] });
  });

  it('says when a change was on its way as the connection broke', async () => {
    const { desktop, laptop, laptopEnd, settle } = await connected();
    laptop.store.getState().update((d) => void (d.round = 9), 'Next round');
    laptopEnd.disconnect();
    laptopEnd.connect();
    settle();
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(laptop.app.getState().notices.map((n) => n.message)).toEqual([
      'The connection broke before the desktop confirmed your last change; check the encounter',
    ]);
  });

  it('keeps crossing changes of different session fields and shows every remote DM each change', async () => {
    const { desktop, remotes, settle } = await connectedTo(2);
    const [laptop, tablet] = remotes.map((r) => r.world);
    const handout = { id: 'h1', name: 'Letter', kind: 'text' as const, asset: null, text: 'Dear Thorin' };
    laptop!.handout.setState({ shown: { handout, audience: null } });
    desktop.playerView.setState({ showTurnOrder: false });
    settle();
    for (const world of [desktop, laptop!, tablet!]) {
      expect(world.handout.getState().shown?.handout.id).toBe('h1');
      expect(world.playerView.getState().showTurnOrder).toBe(false);
    }
    // Both change the same field: everyone ends with the same value.
    laptop!.handout.setState({ shown: null });
    tablet!.handout.setState({ shown: { handout: { ...handout, id: 'h2' }, audience: null } });
    settle();
    const ids = [desktop, laptop!, tablet!].map((world) => world.handout.getState().shown?.handout.id);
    expect(new Set(ids).size).toBe(1);
  });

  it('tells a page of another version to reload and takes nothing from it', async () => {
    const { desktop, laptop, desktopEnd, laptopEnd } = await connected();
    const old = JSON.stringify({ type: 'undo', protocol: MIRROR_PROTOCOL_VERSION - 1 });
    desktopEnd.receive(old);
    expect(JSON.parse(desktopEnd.outbox.at(-1)!)).toEqual({ type: 'version', protocol: MIRROR_PROTOCOL_VERSION });

    laptopEnd.receive(JSON.stringify({ type: 'version', protocol: MIRROR_PROTOCOL_VERSION + 1 }));
    expect(laptop.mirror.useRemoteDmStore.getState()).toMatchObject({ outdated: true, synced: false });
    laptop.store.getState().update((d) => void (d.round = 9), 'Next round');
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(laptop.app.getState().notices.at(-1)?.message).toContain('reload this page');
  });

  it('applies log, chat and fog changes even after a desktop change, appending log lines', async () => {
    const { desktop, laptop, settle } = await connected();
    laptop.store.getState().update((d) => addLog(d, 'note', 'From the laptop'));
    laptop.store.getState().update((d) => void (d.fog.revealedByDm = 'AQ=='));
    desktop.store.getState().update((d) => {
      d.round = 2;
      addLog(d, 'note', 'From the desktop');
    }, 'Next round');
    settle();
    const desktopLog = encounterOf(desktop).log.map((entry) => entry.text);
    expect(desktopLog.slice(-2)).toEqual(['From the desktop', 'From the laptop']);
    expect(encounterOf(desktop).fog.revealedByDm).toBe('AQ==');
    expect(encounterOf(laptop)).toEqual(encounterOf(desktop));
    expect(laptop.app.getState().notices).toEqual([]);
  });

  it("gives the remote DM the desktop's player views without their link tokens, for whispers to one view", async () => {
    const { desktop, laptop, settle, delivered } = await connected();
    const thorin = encounterOf(desktop).combatants[0]!.id;
    const views = [
      { id: PARTY_VIEW, name: 'Party' },
      { id: thorin, name: 'Thorin' },
      { id: 'elara', name: 'Elara' },
    ];
    const features = { ...noPlayerFeatures(), chat: true };
    const tokens = { [PARTY_VIEW]: 'p'.repeat(32), [thorin]: 't'.repeat(32), elara: 'e'.repeat(32) };
    desktop.links.setState({ views, linked: views, tokens, campaignId: 'c1', features, players: { elara: 'Ann' } });
    settle();
    expect(laptop.links.getState()).toEqual({
      views,
      linked: views,
      tokens: {},
      campaignId: 'c1',
      features,
      players: { elara: 'Ann' },
    });
    // Hand-out links carry them on purpose (see the links frame); views never do.
    const viewFrames = delivered.filter((text) => text.startsWith('{"type":"views"'));
    expect(viewFrames.some((text) => Object.values(tokens).some((token) => text.includes(token)))).toBe(false);

    // What the laptop's chat panel does for "Send to: Elara".
    laptop.store.getState().update((d) => appendChat(d, chatLine(null, DM_NAME, 'elara', 'say', 'Psst')));
    settle();
    const line = encounterOf(desktop).chat.at(-1)!;
    expect(line).toMatchObject({ from: null, to: 'elara', text: 'Psst' });
    expect(views.filter((v) => chatVisibleTo(line, v.id)).map((v) => v.id)).toEqual(['elara']);
  });

  it("mirrors the requests waiting for the DM and runs the remote DM's review on the desktop", async () => {
    const { desktop, laptop, settle } = await connected();
    const thorin = encounterOf(desktop).combatants[0]!.id;
    const edit = { id: 'e1', edit: { field: 'hp' as const, value: 7 }, text: 'Thorin: HP 30 → 7', before: '30' };
    desktop.playerData.queueSheetEdit('c1', thorin, edit);
    settle();
    expect(laptop.playerData.usePlayerDataStore.getState().pending).toEqual([{ ...edit, view: thorin }]);

    let answer: string | null | undefined;
    void laptop.calls.callDm({ type: 'rejectEdit', id: 'e1' }).then((value) => {
      answer = value;
    });
    // The desktop answers once its call has run.
    await vi.waitFor(() => {
      settle();
      expect(answer).toBeNull();
    });
    expect(laptop.playerData.usePlayerDataStore.getState().pending).toEqual([]);
    expect(desktop.playerData.usePlayerDataStore.getState().pending).toEqual([]);
  });

  it('fails a remote call with the error the desktop reports', async () => {
    const { laptop, settle } = await connected();
    let failure: unknown = null;
    const answer = laptop.calls.callDm({ type: 'acceptUpload', id: 'gone' }).catch((error: unknown) => {
      failure = error;
    });
    await vi.waitFor(() => {
      settle();
      expect(failure).toBeInstanceOf(Error);
    });
    await answer;
    expect(failure).toEqual(new Error('This picture is no longer waiting.'));
  });

  it('gives the remote DM the link tokens and servers, so it can hand out links', async () => {
    const { desktop, laptop, settle } = await connected();
    const servers = { tokens: { m1: 't'.repeat(32) }, lanHosts: ['http://192.168.1.5:7878'], onlineBase: null };
    desktop.servers.setState(servers);
    settle();
    expect(laptop.servers.getState()).toEqual(servers);
  });

  it('starts no writer as a remote DM: no encounter save, fog tracking, journal or publishing', async () => {
    const starts = {
      fog: vi.fn(),
      publisher: vi.fn(),
      atmosphere: vi.fn(),
      journal: vi.fn(),
      sound: vi.fn(),
    };
    vi.doMock('@/sync/fogTracker', () => ({ startFogTracker: starts.fog }));
    vi.doMock('@/sync/dmPublisher', () => ({ startDmPublisher: starts.publisher }));
    vi.doMock('@/sync/atmospherePublisher', () => ({ startAtmospherePublisher: starts.atmosphere }));
    vi.doMock('@/state/journalRecorder', () => ({ startJournalRecorder: starts.journal }));
    vi.doMock('@/sound/dmSound', () => ({ startDmSound: starts.sound }));
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      static readonly OPEN = 1;
      readyState = 0;
      readonly sent: string[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: ((event: { code: number }) => void) | null = null;
      constructor(readonly url: string) {
        sockets.push(this);
      }
      send(text: string) {
        this.sent.push(text);
      }
      close() {
        this.readyState = 3;
      }
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('window', { location: { protocol: 'http:' }, setTimeout, clearTimeout });
    const fetch = vi.fn(() => Promise.reject(new Error('no server in this test')));
    vi.stubGlobal('fetch', fetch);

    const laptop = await loadWorld();
    // The laptop world's own instances: `startRemoteDm` checks the class.
    const { RemoteDmStorage } = await import('@/data/remoteDmStorage');
    const { Repository } = await import('@/data/repository');
    const token = 't'.repeat(32);
    laptop.app.setState({ repository: new Repository(new RemoteDmStorage('http://desktop:7717', token)) });
    laptop.mirror.useRemoteDmStore.setState({ host: 'desktop:7717', token });
    stops.push(laptop.mirror.startRemoteDm());
    const stopAutosave = laptop.autosave.startAutosave();

    const socket = sockets[0]!;
    expect(socket.url).toBe(`ws://desktop:7717/ws?token=${token}`);
    socket.readyState = FakeSocket.OPEN;
    socket.onopen!();
    expect(JSON.parse(socket.sent[0]!)).toMatchObject({ type: 'hello', mapKey: null });
    const encounter = fight();
    const frames = [
      { type: 'map', mapKey: 'k:1', map: null },
      {
        type: 'snapshot',
        encounter,
        revision: 4,
        base: 2,
        epoch: 7,
        canUndo: true,
        canRedo: false,
        mapKey: 'k:1',
        rejected: null,
      },
    ];
    for (const frame of frames) {
      socket.onmessage!({ data: JSON.stringify({ ...frame, protocol: MIRROR_PROTOCOL_VERSION }) });
    }
    expect(encounterOf(laptop)).toEqual(encounter);
    expect(laptop.mirror.useRemoteDmStore.getState()).toMatchObject({ connected: true, synced: true });

    laptop.store.getState().update((d) => void (d.round = 3), 'Next round');
    expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({
      type: 'update',
      encounterId: encounter.id,
      base: 2,
      epoch: 7,
    });
    await laptop.autosave.flushEncounter();
    await stopAutosave();
    expect(fetch).not.toHaveBeenCalled();
    expect(Object.values(starts).every((start) => start.mock.calls.length === 0)).toBe(true);
  });
});
