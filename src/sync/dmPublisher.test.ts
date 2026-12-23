import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BitSet } from '@/core/binary';
import {
  createCreature,
  createEncounter,
  createMap,
  emptyPlayerSheet,
  noPlayerFeatures,
  PARTY_VIEW,
  type Combatant,
} from '@/core/model';
import type { Item } from '@/core/items';
import { sheetFromCreature } from '@/core/rules/characterSheet';
import { FOG_VISIBLE, fogSize, viewFog, type FogSources } from '@/core/vision/fog';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useFogViewStore } from '@/render/fog/fogViewStore';
import { useAppStore } from '@/state/appStore';
import { createPc, missingInitiative } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { useLibraryStore } from '@/state/libraryStore';
import { usePingStore } from '@/state/pingStore';
import { rollInitiativeFor } from '@/ui/encounter/combatantCommands';
import { appendChat, chatLine, DM_NAME } from './chat';
import { useConnectedViewsStore } from './connectedViews';
import { startDmPublisher } from './dmPublisher';
import { resetPlayerData, usePlayerDataStore } from './playerData';
import type { DmTransport, PlayerRequest, SyncPayload } from './protocol';
import { useViewLinksStore } from './views';

/** Records what goes to which views; `views` are the ones with receivers. */
class FakeTransport implements DmTransport {
  readonly sent: { views: readonly string[]; payload: SyncPayload }[] = [];
  private resendHandler: (view: string | null, mapRevision?: number) => void = () => undefined;
  private requestHandler: (view: string, request: PlayerRequest) => void = () => undefined;

  constructor(private readonly views: string[]) {}

  send(views: readonly string[], payload: SyncPayload): void {
    const targets = views.filter((view) => this.views.includes(view));
    if (targets.length > 0) {
      this.sent.push({ views: targets, payload });
    }
  }

  onResend(handler: (view: string | null, mapRevision?: number) => void): () => void {
    this.resendHandler = handler;
    return () => undefined;
  }

  onPlayerRequest(handler: (view: string, request: PlayerRequest) => void): () => void {
    this.requestHandler = handler;
    return () => undefined;
  }

  watchViews(handler: (views: ReadonlySet<string>) => void): () => void {
    handler(new Set(this.views));
    return () => undefined;
  }

  hello(view: string, mapRevision?: number): void {
    this.resendHandler(view, mapRevision);
  }

  request(view: string, request: PlayerRequest): void {
    this.requestHandler(view, request);
  }

  lastOf<T extends SyncPayload['type']>(view: string, type: T): Extract<SyncPayload, { type: T }> | undefined {
    const sent = this.sent.filter((s) => s.views.includes(view)).map((s) => s.payload);
    return sent.findLast((p): p is Extract<SyncPayload, { type: T }> => p.type === type);
  }

  encounterOf(view: string): string[] {
    const sent = this.sent.filter((s) => s.views.includes(view)).map((s) => s.payload);
    const last = sent.findLast((p) => p.type === 'encounter');
    return last?.type === 'encounter' ? (last.encounter?.combatants.map((c) => c.name) ?? []) : [];
  }
}

// Four cells in a row: Thorin sees the west half, Elara the east half and
// the goblin.
const at = (x: number) => ({ x, y: 2.5, elevationFt: 0 });
const pc = (name: string, x: number): Combatant => ({
  ...createPc({ name, armorClass: 10, maxHp: 10, senses: {}, visionSource: true }),
  position: at(x),
});
const thorin = pc('Thorin', 2.5);
const elara = pc('Elara', 17.5);
const goblin: Combatant = { ...pc('Goblin', 12.5), side: 'enemy', visionSource: false };

let stop: () => void = () => undefined;

beforeEach(() => {
  const map = createMap({ name: 'm', image: null, squaresX: 4, squaresY: 1, pxPerSquare: 50 });
  const encounter = { ...createEncounter('e', 'c1', null), combatants: [thorin, elara, goblin] };
  useEncounterStore.getState().open(encounter, map);
  const size = fogSize(map.grid, 2);
  const cells = (...seen: number[]) =>
    Uint8Array.from({ length: 16 }, (_, i) => (seen.includes(i % 8) ? FOG_VISIBLE : 0));
  const sources: FogSources = {
    size,
    visible: new Map([
      [thorin.id, cells(0, 1, 2, 3)],
      [elara.id, cells(4, 5, 6, 7)],
    ]),
    explored: new Map(),
    revealed: new BitSet(16),
    hidden: new BitSet(16),
  };
  useFogViewStore.getState().setFog(viewFog(sources, [thorin.id, elara.id]), sources, 1);
  const views = [
    { id: PARTY_VIEW, name: 'Party' },
    { id: thorin.id, name: 'Thorin' },
    { id: elara.id, name: 'Elara' },
  ];
  useViewLinksStore.setState({ views, linked: views });
});

afterEach(() => {
  stop();
  useEncounterStore.getState().close();
  useViewLinksStore.setState({ campaignId: null, features: noPlayerFeatures() });
  resetPlayerData();
});

/** Every chat line text a view got, in order. */
function chatOf(transport: FakeTransport, view: string): string[] {
  return transport.sent
    .filter((s) => s.views.includes(view))
    .flatMap((s) => (s.payload.type === 'chatLines' ? s.payload.lines.map((l) => l.text) : []));
}

describe('player chat and notes', () => {
  const views = () => [PARTY_VIEW, thorin.id, elara.id];

  it('keeps whispers between their view and the DM and gives the party view no chat', () => {
    useViewLinksStore.setState({ features: { ...noPlayerFeatures(), chat: true, sharedRolls: true } });
    const transport = new FakeTransport(views());
    stop = startDmPublisher([transport]);
    transport.request(thorin.id, { type: 'chat', text: 'I pocket the gem', to: 'dm' });
    transport.request(elara.id, { type: 'chat', text: ' Hello all ', to: 'all' });
    useEncounterStore.getState().update((d) => appendChat(d, chatLine(null, DM_NAME, elara.id, 'say', 'Psst')));
    transport.request(thorin.id, { type: 'roll', dice: '1d1', mode: 'normal', label: '', share: true });
    const roll = 'Thorin rolls 1d1: 1 (1d1 [1] = 1)';
    expect(chatOf(transport, thorin.id)).toEqual(['I pocket the gem', 'Hello all', roll]);
    expect(chatOf(transport, elara.id)).toEqual(['Hello all', 'Psst', roll]);
    expect(chatOf(transport, PARTY_VIEW)).toEqual([]);
    expect(transport.lastOf(elara.id, 'chatLines')?.lines[0]).toMatchObject({ by: 'Thorin', kind: 'roll' });

    transport.request(PARTY_VIEW, { type: 'chat', text: 'Party here', to: 'all' });
    transport.hello(PARTY_VIEW);
    transport.hello(elara.id);
    expect(chatOf(transport, PARTY_VIEW)).toEqual([]);
    expect(transport.lastOf(elara.id, 'chatLines')).toMatchObject({ reset: true });
    expect(useEncounterStore.getState().encounter?.chat).toHaveLength(4);
  });

  it('refuses chat and shares no rolls while the campaign has them off', () => {
    const notify = vi.spyOn(useAppStore.getState(), 'notify').mockImplementation(() => undefined);
    const transport = new FakeTransport(views());
    stop = startDmPublisher([transport]);
    transport.request(thorin.id, { type: 'chat', text: 'Hi', to: 'all' });
    transport.request(thorin.id, { type: 'roll', dice: '1d1', mode: 'normal', label: '', share: true });
    expect(useEncounterStore.getState().encounter?.chat).toEqual([]);
    expect(transport.lastOf(thorin.id, 'notice')?.text).toBe('Not done: the campaign has no chat');
    expect(chatOf(transport, elara.id)).toEqual([]);
    notify.mockRestore();
  });

  it("keeps a player's notes for that view alone and none for the party view", async () => {
    useAppStore.setState({ repository: new Repository(new MemoryStorage()) });
    const notify = vi.spyOn(useAppStore.getState(), 'notify').mockImplementation(() => undefined);
    useViewLinksStore.setState({ campaignId: 'c1', features: { ...noPlayerFeatures(), playerNotes: true } });
    const transport = new FakeTransport(views());
    stop = startDmPublisher([transport]);
    transport.request(thorin.id, { type: 'note', text: 'The mayor lies.' });
    transport.request(PARTY_VIEW, { type: 'note', text: 'Party notes' });
    expect(transport.lastOf(thorin.id, 'notes')?.text).toBe('The mayor lies.');
    expect(transport.lastOf(elara.id, 'notes')?.text).not.toBe('The mayor lies.');
    expect(transport.lastOf(PARTY_VIEW, 'notes')).toBeUndefined();
    expect(transport.lastOf(PARTY_VIEW, 'notice')?.text).toBe('Not done: the view keeps no notes');
    const { repository } = useAppStore.getState();
    await vi.waitFor(async () => expect(await repository.loadPlayerNotes('c1', thorin.id)).toBe('The mayor lies.'));
    expect(await repository.loadPlayerNotes('c1', PARTY_VIEW)).toBe('');
    notify.mockRestore();
  });
});

describe('startDmPublisher', () => {
  it('sends each view only what it sees and the shared map once for all of them', () => {
    const transport = new FakeTransport([PARTY_VIEW, thorin.id]);
    stop = startDmPublisher([transport]);
    expect(transport.encounterOf(thorin.id)).toEqual(['Thorin', 'Elara']);
    expect(transport.encounterOf(PARTY_VIEW)).toEqual(['Thorin', 'Elara', 'Goblin']);
    const maps = transport.sent.filter((s) => s.payload.type === 'map');
    expect(maps.map((s) => s.views)).toEqual([[PARTY_VIEW, thorin.id]]);
    const names = transport.sent.filter((s) => s.payload.type === 'view').map((s) => [s.views, s.payload]);
    expect(names).toEqual([
      [[PARTY_VIEW], { type: 'view', name: 'Party', combatantId: null }],
      [[thorin.id], { type: 'view', name: 'Thorin', combatantId: thorin.id }],
    ]);
    // Nobody watches Elara's view, so nothing of it is computed or sent.
    expect(transport.sent.some((s) => s.views.includes(elara.id))).toBe(false);
  });

  it('resends the full state of one view to the transport that asked', () => {
    const asking = new FakeTransport([thorin.id]);
    const other = new FakeTransport([thorin.id]);
    stop = startDmPublisher([asking, other]);
    const before = other.sent.length;
    asking.sent.length = 0;
    asking.hello(thorin.id);
    const types = ['terrain', 'map', 'view', 'encounter', 'fog', 'handout', 'chatLines', 'camera'];
    expect(asking.sent.map((s) => s.payload.type)).toEqual(types);
    expect(asking.sent.every((s) => s.views.length === 1 && s.views[0] === thorin.id)).toBe(true);
    expect(other.sent).toHaveLength(before);
  });

  it('sends the terrain again only when the heights change, not for a region or an ambush', () => {
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    const sentTypes = () => transport.sent.splice(0).map((s) => s.payload.type);
    const { revision } = transport.lastOf(thorin.id, 'map')!;
    expect(transport.lastOf(thorin.id, 'map')!.map!.terrain).not.toHaveProperty('heights');
    sentTypes();
    // No light follows the goblin, so the map does not depend on it.
    useEncounterStore.getState().update((d) => void (d.combatants[2]!.hiddenFromPlayers = true), 'Hide');
    expect(sentTypes()).not.toContain('map');
    useEncounterStore.getState().updateMap((d) => void (d.ambientLight = 'dim'), 'Darken');
    expect(sentTypes().filter((type) => type === 'map' || type === 'terrain')).toEqual(['map']);
    // A page holding the map before the change has its terrain already.
    transport.hello(thorin.id, revision);
    expect(sentTypes().slice(0, 2)).toEqual(['map', 'view']);
    transport.hello(thorin.id, revision - 1);
    expect(sentTypes().slice(0, 2)).toEqual(['terrain', 'map']);
    useEncounterStore.getState().updateMap((d) => void (d.terrain.heights = 'AAAAAA=='), 'Raise');
    expect(sentTypes().filter((type) => type === 'map' || type === 'terrain')).toEqual(['terrain', 'map']);
  });

  it("repeats a character's own waiting edits and empty chat in a resend, also after the DM answered", () => {
    const edit = { id: 'e1', view: elara.id, edit: { field: 'hp' as const, value: 7 }, text: 'x', before: '10' };
    usePlayerDataStore.setState({
      campaignId: 'c1',
      overlays: { [thorin.id]: emptyPlayerSheet(), [elara.id]: emptyPlayerSheet() },
      pending: [edit, { ...edit, id: 'e2', view: thorin.id }],
    });
    useAppStore.setState({ repository: new Repository(new MemoryStorage()) });
    useViewLinksStore.setState({ campaignId: 'c1' });
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    transport.hello(thorin.id);
    const waiting = () => transport.lastOf(thorin.id, 'waitingEdits')?.edits;
    expect(waiting()).toEqual([{ edit: { field: 'hp', value: 7 }, before: '10' }]);
    usePlayerDataStore.setState({ pending: [] });
    transport.sent.length = 0;
    transport.hello(thorin.id);
    expect(waiting()).toEqual([]);
    expect(transport.lastOf(thorin.id, 'chatLines')).toEqual({ type: 'chatLines', lines: [], reset: true });
  });

  it('leaves out the map a hello says the player already has', () => {
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    const revision = transport.lastOf(thorin.id, 'map')!.revision;
    transport.sent.length = 0;
    transport.hello(thorin.id, revision);
    expect(transport.sent.map((s) => s.payload.type)).toEqual([
      'view',
      'encounter',
      'fog',
      'handout',
      'chatLines',
      'camera',
    ]);
    transport.sent.length = 0;
    transport.hello(thorin.id, revision - 1);
    expect(transport.lastOf(thorin.id, 'map')).toMatchObject({ revision });
  });

  it('sends a goblin to a character view once that character sees it', () => {
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    useEncounterStore.getState().update((d) => {
      d.combatants[2]!.position = at(7.5);
    }, 'Move goblin');
    expect(transport.encounterOf(thorin.id)).toEqual(['Thorin', 'Elara', 'Goblin']);
  });

  it("sends a character's own sheet to that character's view only", () => {
    const transport = new FakeTransport([PARTY_VIEW, thorin.id]);
    stop = startDmPublisher([transport]);
    expect(transport.lastOf(thorin.id, 'encounter')?.encounter?.sheet).toMatchObject({
      name: 'Thorin',
      hp: { current: 10, max: 10, temp: 0 },
      armorClass: 10,
    });
    expect(transport.lastOf(PARTY_VIEW, 'encounter')?.encounter?.sheet).toBeUndefined();
  });

  describe('full sheets', () => {
    const library = useLibraryStore.getState();
    const creature = { ...createCreature('Thorin'), id: 'thorin', kind: 'player' as const };
    const sheet = { ...sheetFromCreature(creature), backstory: 'Swore an oath only Thorin knows.' };
    const sentTo = (transport: FakeTransport, view: string) =>
      JSON.stringify(transport.sent.filter((s) => s.views.includes(view)));

    beforeEach(() => {
      useEncounterStore.getState().update((d) => void (d.combatants[0]!.creature = { area: 'data', id: 'thorin' }));
      const entry = { ref: { area: 'data' as const, id: 'thorin' }, doc: creature, pack: 'library', overrides: [] };
      useLibraryStore.setState({
        listings: { ...library.listings, creature: { ...library.listings.creature, entries: [entry] } },
        characterSheets: { thorin: sheet },
      });
      useViewLinksStore.setState({ features: { ...useViewLinksStore.getState().features, sheets: true } });
    });

    afterEach(() => {
      useLibraryStore.setState({ listings: library.listings, characterSheets: library.characterSheets });
      useViewLinksStore.setState({ features: { ...useViewLinksStore.getState().features, sheets: false } });
    });

    it("go to that character's view only, never to another view or the party", () => {
      const transport = new FakeTransport([PARTY_VIEW, thorin.id, elara.id]);
      stop = startDmPublisher([transport]);
      const details = transport.lastOf(thorin.id, 'encounter')?.encounter?.sheet?.details;
      expect(details?.content?.sheet.backstory).toBe('Swore an oath only Thorin knows.');
      transport.hello(elara.id);
      transport.hello(PARTY_VIEW);
      expect(sentTo(transport, elara.id)).not.toContain('oath');
      expect(sentTo(transport, PARTY_VIEW)).not.toContain('oath');
      expect(transport.lastOf(elara.id, 'encounter')?.encounter?.sheet?.details).toBeUndefined();
      expect(transport.lastOf(PARTY_VIEW, 'encounter')?.encounter?.sheet).toBeUndefined();
    });

    it('send the library texts of the items the character carries to its own view only', () => {
      const item = (id: string, description: string): Item => ({
        id,
        name: id,
        type: 'Wondrous item',
        rarity: 'Uncommon',
        attunement: 'yes',
        cost: '',
        weight: '',
        source: 'SRD',
        createdAt: null,
        updatedAt: null,
        description,
      });
      const entries = [item('cloak', 'Hides the wearer.'), item('ring', 'Never carried.')].map((doc) => ({
        ref: { area: 'data' as const, id: doc.id },
        doc,
        pack: 'library',
        overrides: [],
      }));
      const carried = { name: 'Cloak', item: 'cloak', quantity: 1, equipped: true, attuned: true };
      useLibraryStore.setState({
        listings: { ...useLibraryStore.getState().listings, item: { ...library.listings.item, entries } },
        characterSheets: { thorin: { ...sheet, inventory: [carried] } },
      });
      const transport = new FakeTransport([PARTY_VIEW, thorin.id, elara.id]);
      stop = startDmPublisher([transport]);
      const details = transport.lastOf(thorin.id, 'encounter')?.encounter?.sheet?.details;
      expect(details?.content?.items).toEqual({
        Cloak: { type: 'Wondrous item', rarity: 'Uncommon', attunement: 'yes', description: 'Hides the wearer.' },
      });
      transport.hello(elara.id);
      transport.hello(PARTY_VIEW);
      expect(sentTo(transport, thorin.id)).not.toContain('Never carried');
      expect(sentTo(transport, elara.id)).not.toContain('Hides the wearer');
      expect(sentTo(transport, PARTY_VIEW)).not.toContain('Hides the wearer');
      useViewLinksStore.setState({ features: { ...useViewLinksStore.getState().features, sheets: false } });
      transport.hello(thorin.id);
      expect(transport.lastOf(thorin.id, 'encounter')?.encounter?.sheet?.details).toBeUndefined();
    });

    it('send the sheet text once per change and again to a device that says hello', () => {
      const transport = new FakeTransport([thorin.id]);
      stop = startDmPublisher([transport]);
      const first = transport.lastOf(thorin.id, 'encounter')!.encounter!.sheet!.details!;
      useEncounterStore.getState().update((d) => void (d.combatants[0]!.hp.current = 4), 'Hurt Thorin');
      const light = transport.lastOf(thorin.id, 'encounter')!.encounter!.sheet!;
      expect(light.hp.current).toBe(4);
      expect(light.details).toEqual({ revision: first.revision });
      transport.hello(thorin.id);
      expect(transport.lastOf(thorin.id, 'encounter')!.encounter!.sheet!.details).toEqual(first);
      useLibraryStore.setState({ characterSheets: { thorin: { ...sheet, backstory: 'Broke the oath.' } } });
      const changed = transport.lastOf(thorin.id, 'encounter')!.encounter!.sheet!.details!;
      expect(changed.revision).not.toBe(first.revision);
      expect(changed.content?.sheet.backstory).toBe('Broke the oath.');
    });

    it('stay off while the campaign does not share them', () => {
      useViewLinksStore.setState({ features: { ...useViewLinksStore.getState().features, sheets: false } });
      const transport = new FakeTransport([thorin.id]);
      stop = startDmPublisher([transport]);
      expect(transport.lastOf(thorin.id, 'encounter')?.encounter?.sheet).toMatchObject({ name: 'Thorin' });
      expect(transport.lastOf(thorin.id, 'encounter')?.encounter?.sheet?.details).toBeUndefined();
    });
  });

  it('shows a ping to the view that pointed and to the views that see the spot', () => {
    const transport = new FakeTransport([PARTY_VIEW, thorin.id, elara.id]);
    stop = startDmPublisher([transport]);
    usePingStore.getState().add({ at: at(2.5), by: 'DM', from: null });
    transport.request(elara.id, { type: 'point', at: at(7.5) });
    const pings = transport.sent.filter((s) => s.payload.type === 'ping').map((s) => [s.views, s.payload]);
    expect(pings).toEqual([
      [[PARTY_VIEW, thorin.id], { type: 'ping', at: at(2.5), by: 'DM' }],
      [[PARTY_VIEW, thorin.id, elara.id], { type: 'ping', at: at(7.5), by: 'Elara' }],
    ]);
  });

  it("applies a player's move with the grid distance as one undo step once the encounter allows it", () => {
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    const positionOf = () => useEncounterStore.getState().encounter?.combatants[0]?.position;
    expect(transport.lastOf(thorin.id, 'encounter')?.encounter?.ownMoves).toBeUndefined();
    useEncounterStore.getState().update((d) => void (d.playersMoveTokens = true), 'Allow moves');
    expect(transport.lastOf(thorin.id, 'encounter')?.encounter?.ownMoves).toBe('5-5-5');
    transport.request(thorin.id, { type: 'move', combatantId: thorin.id, to: at(12) });
    expect(positionOf()).toEqual(at(12.5));
    expect(useEncounterStore.getState().encounter?.log.at(-1)?.text).toBe('Thorin moved 10 ft (player)');
    expect(useEncounterStore.getState().undo()).toBe('Move Thorin');
    expect(positionOf()).toEqual(at(2.5));
  });

  it("offers picture uploads only on characters' own views while the campaign allows them", () => {
    useViewLinksStore.setState({ features: noPlayerFeatures() });
    const transport = new FakeTransport([PARTY_VIEW, thorin.id]);
    stop = startDmPublisher([transport]);
    const uploads = (view: string) => transport.lastOf(view, 'encounter')?.encounter?.uploads;
    expect([uploads(thorin.id), uploads(PARTY_VIEW)]).toEqual([undefined, undefined]);
    useViewLinksStore.setState({ features: { ...noPlayerFeatures(), uploads: true } });
    expect([uploads(thorin.id), uploads(PARTY_VIEW)]).toEqual([true, undefined]);
    useViewLinksStore.setState({ features: noPlayerFeatures() });
    expect(uploads(thorin.id)).toBeUndefined();
  });

  it("logs a player's roll and answers that view alone", () => {
    const transport = new FakeTransport([PARTY_VIEW, thorin.id]);
    stop = startDmPublisher([transport]);
    transport.request(thorin.id, { type: 'roll', dice: '1d1+2', mode: 'normal', label: 'Perception' });
    const text = 'Thorin rolls Perception 1d1+2: 3 (1d1 [1] + 2 = 3)';
    expect(useEncounterStore.getState().encounter?.log.at(-1)?.text).toBe(text);
    const answers = transport.sent.filter((s) => s.payload.type === 'rolled');
    expect(answers).toEqual([{ views: [thorin.id], payload: { type: 'rolled', text, total: 3 } }]);
  });

  it("refuses a player's unreadable dice as a notice, not an app error", () => {
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    const notify = vi.spyOn(useAppStore.getState(), 'notify').mockImplementation(() => undefined);
    const reportError = vi.spyOn(useAppStore.getState(), 'reportError').mockImplementation(() => undefined);
    try {
      transport.request(thorin.id, { type: 'roll', dice: 'd', mode: 'normal', label: '' });
      expect(notify).toHaveBeenCalledWith(expect.stringContaining('Invalid dice expression'), 'info');
      expect(reportError).not.toHaveBeenCalled();
    } finally {
      notify.mockRestore();
      reportError.mockRestore();
    }
  });
});

describe('players rolling their own initiative', () => {
  const encounter = () => useEncounterStore.getState().encounter!;
  const initiativeOf = (id: string) => encounter().combatants.find((c) => c.id === id)?.initiative;
  const asked = (transport: FakeTransport, view: string) =>
    transport.lastOf(view, 'encounter')?.encounter?.askInitiative;

  beforeEach(() => {
    useViewLinksStore.setState({ features: { ...noPlayerFeatures(), ownInitiative: true } });
  });

  it("asks connected players' characters and rolls for everyone else", () => {
    // Elara's player is not connected; the party screen is.
    const transport = new FakeTransport([PARTY_VIEW, thorin.id]);
    stop = startDmPublisher([transport]);
    expect(useConnectedViewsStore.getState().connected).toEqual([PARTY_VIEW, thorin.id].sort());
    rollInitiativeFor(null);
    expect(encounter().initiativeAsked).toEqual([thorin.id]);
    expect(initiativeOf(thorin.id)).toBeNull();
    expect(initiativeOf(elara.id)).toEqual(expect.any(Number));
    expect(initiativeOf(goblin.id)).toEqual(expect.any(Number));
    expect([asked(transport, thorin.id), asked(transport, PARTY_VIEW)]).toEqual([true, undefined]);
  });

  it('rolls for everyone while the campaign switch is off', () => {
    useViewLinksStore.setState({ features: noPlayerFeatures() });
    const transport = new FakeTransport([thorin.id, elara.id]);
    stop = startDmPublisher([transport]);
    rollInitiativeFor(null);
    expect(encounter().initiativeAsked).toEqual([]);
    expect(initiativeOf(thorin.id)).toEqual(expect.any(Number));
    expect(asked(transport, thorin.id)).toBeUndefined();
  });

  it("rolls the asked initiative on the player's word from the creature, as one undo step", () => {
    const transport = new FakeTransport([thorin.id]);
    stop = startDmPublisher([transport]);
    rollInitiativeFor(null);
    transport.request(thorin.id, { type: 'initiative', combatantId: thorin.id });
    const rolled = initiativeOf(thorin.id)!;
    // No Dexterity known: 10, so the roll is the d20 alone.
    expect(rolled).toBeGreaterThanOrEqual(1);
    expect(rolled).toBeLessThanOrEqual(20);
    expect(encounter().initiativeAsked).toEqual([]);
    const text = `Thorin initiative ${rolled} (1d20 [${rolled}] = ${rolled}) (player)`;
    expect(encounter().log.at(-1)?.text).toBe(text);
    expect(transport.lastOf(thorin.id, 'rolled')).toEqual({ type: 'rolled', text, total: rolled, initiative: true });
    expect(asked(transport, thorin.id)).toBeUndefined();
    expect(useEncounterStore.getState().undo()).toBe('Initiative of Thorin');
    expect([initiativeOf(thorin.id), encounter().initiativeAsked]).toEqual([null, [thorin.id]]);
  });

  it('refuses a roll nobody asked for, for another character or with the switch off', () => {
    const transport = new FakeTransport([thorin.id, elara.id]);
    stop = startDmPublisher([transport]);
    const notify = vi.spyOn(useAppStore.getState(), 'notify').mockImplementation(() => undefined);
    try {
      transport.request(thorin.id, { type: 'initiative', combatantId: thorin.id });
      expect(transport.lastOf(thorin.id, 'notice')?.text).toBe('Not done: the DM did not ask for your initiative');
      rollInitiativeFor(null);
      transport.request(elara.id, { type: 'initiative', combatantId: thorin.id });
      expect(transport.lastOf(elara.id, 'notice')?.text).toBe('Not done: that character is not yours');
      useViewLinksStore.setState({ features: noPlayerFeatures() });
      transport.request(thorin.id, { type: 'initiative', combatantId: thorin.id });
      expect(initiativeOf(thorin.id)).toBeNull();
      expect(transport.lastOf(thorin.id, 'notice')?.text).toBe('Not done: players do not roll their own initiative');
    } finally {
      notify.mockRestore();
    }
  });

  it('lets the DM roll for a player who is still missing', () => {
    const transport = new FakeTransport([thorin.id, elara.id]);
    stop = startDmPublisher([transport]);
    rollInitiativeFor(null);
    expect(missingInitiative(encounter()).map((c) => c.id)).toEqual([thorin.id, elara.id]);
    rollInitiativeFor([elara.id]);
    expect(initiativeOf(elara.id)).toEqual(expect.any(Number));
    expect(encounter().initiativeAsked).toEqual([thorin.id]);
    expect(missingInitiative(encounter()).map((c) => c.id)).toEqual([thorin.id]);
    expect(asked(transport, elara.id)).toBeUndefined();
  });
});
