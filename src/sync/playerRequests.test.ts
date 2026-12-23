import { describe, expect, it } from 'vitest';
import {
  createCreature,
  createEncounter,
  createMap,
  PARTY_VIEW,
  type BattleMap,
  type Combatant,
  type Encounter,
  type Opening,
  type Prop,
  type Wall,
} from '@/core/model';
import { HeightField } from '@/core/terrain/heightfield';
import { FOG_EXPLORED, FOG_UNKNOWN, FOG_VISIBLE, fogSize, type FogCells } from '@/core/vision/fog';
import { dragTokenPoint } from '@/render/tokens/tokenPlacement';
import { addParty, createPc } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { filterMapForPlayers } from './playerFilter';
import { checkPlayerMove, handlePlayerRequest, pingAudience } from './playerRequests';
import type { SyncPayload } from './protocol';
import { playerViews } from './views';

const map = createMap({ name: 'm', image: null, squaresX: 6, squaresY: 6, pxPerSquare: 50 });
const terrain = HeightField.fromMap(map);
const at = (x: number, y: number, elevationFt = 0) => ({ x, y, elevationFt });
const pc = (name: string): Combatant => ({
  ...createPc({ name, armorClass: 12, maxHp: 10, senses: {}, visionSource: true }),
  position: at(2.5, 2.5),
});
const thorin = pc('Thorin');
const elara = pc('Elara');

function rules(change: Partial<Encounter> = {}) {
  const encounter = { ...createEncounter('e', 'c1', null), combatants: [thorin, elara], playersMoveTokens: true };
  return { encounter: { ...encounter, ...change }, map, terrain, diagonalRule: '5-5-5' as const };
}

const move = (combatantId: string, to = at(13, 2)) => ({ type: 'move' as const, combatantId, to });

describe('checkPlayerMove', () => {
  it('snaps the move to whole squares and measures it by the grid rule', () => {
    expect(checkPlayerMove(rules(), thorin.id, move(thorin.id))).toEqual({
      combatant: thorin,
      to: at(12.5, 2.5),
      feet: 10,
    });
  });

  it('keeps the height of a flying token above the ground', () => {
    const flying = { ...thorin, position: at(2.5, 2.5, 20) };
    const check = checkPlayerMove(rules({ combatants: [flying] }), thorin.id, move(thorin.id));
    expect(check).toMatchObject({ to: at(12.5, 2.5, 20) });
  });

  it('refuses moves while the encounter does not allow them', () => {
    const check = checkPlayerMove(rules({ playersMoveTokens: false }), thorin.id, move(thorin.id));
    expect(check).toEqual({ refused: 'players may not move their tokens in this encounter' });
  });

  it("refuses another view's token and the party view", () => {
    expect(checkPlayerMove(rules(), thorin.id, move(elara.id))).toEqual({
      refused: 'that token belongs to another view',
    });
    expect(checkPlayerMove(rules(), PARTY_VIEW, move(thorin.id))).toEqual({
      refused: 'that token belongs to another view',
    });
  });

  it('refuses tokens that are not a visible, placed player character', () => {
    const goblin = { ...thorin, side: 'enemy' as const };
    const hidden = { ...thorin, hiddenFromPlayers: true };
    const unplaced = { ...thorin, position: null };
    const refusal = (c: Combatant) => checkPlayerMove(rules({ combatants: [c] }), c.id, move(c.id));
    expect(refusal(goblin)).toEqual({ refused: 'that token is not a player character' });
    expect(refusal(hidden)).toEqual({ refused: 'the token is hidden from the players' });
    expect(refusal(unplaced)).toEqual({ refused: 'the token is not on the map' });
  });

  it('refuses moves in an encounter without a map', () => {
    const check = checkPlayerMove({ ...rules(), map: null, terrain: null }, thorin.id, move(thorin.id));
    expect(check).toEqual({ refused: 'the encounter has no map' });
  });

  it("lets a party member's view move that member's token", () => {
    const creature = { ...createCreature('Brom'), kind: 'player' as const };
    const member = { id: 'm-brom', creature: { area: 'data', id: creature.id }, player: 'Ben' } as const;
    const { encounter } = rules();
    addParty(encounter, [{ member, creature }]);
    const brom = { ...encounter.combatants[2]!, position: at(2.5, 2.5) };
    const view = playerViews(encounter)[3]!.id;
    const check = checkPlayerMove(rules({ combatants: [brom] }), view, move(brom.id));
    expect(check).toMatchObject({ combatant: { name: 'Brom', partyMemberId: member.id }, feet: 10 });
  });
});

describe('what blocks a player move', () => {
  // Along x = 10, between the second and third column, from top to bottom.
  const wall: Wall = {
    id: 'w1',
    points: [
      { x: 10, y: 0 },
      { x: 10, y: 30 },
    ],
    closed: false,
    heightFt: 10,
    thicknessFt: 0.5,
    baseFt: null,
    material: 'stone',
    blocksSight: true,
    blocksMovement: true,
    blocksLight: true,
  };
  // Fills the wall from y = 0 to 5: Thorin's row.
  const door: Opening = {
    id: 'd1',
    wallId: 'w1',
    segment: 0,
    t: 2.5 / 30,
    widthFt: 5,
    heightFt: 7,
    sillFt: 0,
    kind: 'door',
    state: 'closed',
    secret: false,
  };
  const statue: Prop = {
    id: 'p1',
    name: 'Statue of the lich',
    asset: { area: 'data', path: 'statue.glb' },
    position: [12.5, 0, 2.5],
    rotationDeg: [0, 0, 0],
    scale: [1, 1, 1],
    projectMap: false,
    occludesSight: true,
    blocksMovement: true,
    walkable: false,
    bounds: { min: [-2, 0, -2], max: [2, 9, 2] },
  };
  const go = (parts: Partial<BattleMap>, change: Partial<Encounter> = {}, to = at(22.5, 2.5)) =>
    checkPlayerMove({ ...rules(change), map: { ...map, ...parts } }, thorin.id, move(thorin.id, to));
  const refusal = (what: string) => ({
    refused: `${what} is in the way; go around it step by step or ask the DM`,
  });

  it('is a wall, unless it lets creatures through', () => {
    expect(go({ walls: [wall] })).toEqual(refusal('a wall'));
    expect(go({ walls: [{ ...wall, blocksMovement: false }] })).toMatchObject({ feet: 20 });
    expect(go({ walls: [wall] }, {}, at(7.5, 2.5))).toMatchObject({ feet: 5 });
  });

  it('is a closed door until the encounter opens it', () => {
    const parts = { walls: [wall], openings: [door] };
    expect(go(parts)).toEqual(refusal('a closed door'));
    expect(go(parts, { openingStates: { d1: 'open' } })).toMatchObject({ feet: 20 });
    expect(go(parts, { openingStates: { d1: 'open' } }, at(12.5, 12.5))).toEqual(refusal('a wall'));
  });

  it('is a window even when it stands open, and a secret door is only a wall', () => {
    const window = { ...door, kind: 'window' as const, state: 'open' as const, sillFt: 3, heightFt: 3 };
    expect(go({ walls: [wall], openings: [window] })).toEqual(refusal('a window'));
    expect(go({ walls: [wall], openings: [{ ...door, secret: true }] })).toEqual(refusal('a wall'));
  });

  it('is a prop, but not a walkable or flat one, nor one the token stands in', () => {
    expect(go({ props: [statue] })).toEqual(refusal('an object'));
    const free: Partial<Prop>[] = [
      { walkable: true },
      { blocksMovement: false },
      { scale: [1, 0.02, 1] },
      { position: [2.5, 0, 2.5] },
    ];
    for (const change of free) {
      expect(go({ props: [{ ...statue, ...change }] })).toMatchObject({ feet: 20 });
    }
  });

  it('is told to the player, and the token stays', () => {
    const { encounter } = rules();
    useEncounterStore.setState({ encounter, map: { ...map, walls: [wall] }, terrain });
    const replies: SyncPayload[] = [];
    handlePlayerRequest(thorin.id, move(thorin.id), (payload) => replies.push(payload));
    expect(replies).toEqual([
      { type: 'notice', text: 'Not done: a wall is in the way; go around it step by step or ask the DM' },
    ]);
    expect(useEncounterStore.getState().encounter!.combatants[0]!.position).toEqual(at(2.5, 2.5));
  });

  it('is no walkable platform, which the player and the DM see the token step onto alike', () => {
    const platform = { ...statue, walkable: true, bounds: { min: [-2, 0, -2], max: [2, 3, 2] } } satisfies Prop;
    const { encounter } = rules();
    const shown = filterMapForPlayers({ ...map, props: [platform] }, encounter);
    const dragged = dragTokenPoint(thorin.position!, at(12, 3, 3), 'medium', shown, terrain);
    expect(dragged).toEqual(at(12.5, 2.5, 3));
    expect(go({ props: [platform] }, {}, dragged)).toMatchObject({ to: dragged, feet: 10 });
  });

  it('is passed by those who fly over it', () => {
    const flying = { ...thorin, position: at(2.5, 2.5, 10) };
    expect(go({ walls: [wall], props: [statue] }, { combatants: [flying] })).toMatchObject({ feet: 20 });
  });

  it('lets a large creature squeeze through an open door, but not through the wall beside it', () => {
    const large = { ...thorin, size: 'large' as const, position: at(5, 5) };
    const parts = { walls: [wall], openings: [{ ...door, state: 'open' as const }] };
    expect(go(parts, { combatants: [large] }, at(20, 5))).toMatchObject({ feet: 15 });
    const lower = { ...large, position: at(5, 15) };
    expect(go(parts, { combatants: [lower] }, at(20, 15))).toEqual(refusal('a wall'));
    // Half a step into the wall would let the next move leave it beyond.
    expect(go(parts, { combatants: [lower] }, at(10, 15))).toEqual(refusal('a wall'));
  });
});

describe('pingAudience', () => {
  // One cell per square, six in a row on the top line: unknown, explored, visible.
  const size = fogSize(map.grid, 1);
  const fog = (...row: number[]): FogCells => ({
    size,
    cells: Uint8Array.from({ length: 36 }, (_, i) => (i < row.length ? row[i]! : FOG_UNKNOWN)),
  });
  const fogs: Record<string, FogCells | null> = {
    [PARTY_VIEW]: fog(FOG_VISIBLE, FOG_VISIBLE, FOG_EXPLORED),
    [thorin.id]: fog(FOG_VISIBLE, FOG_EXPLORED),
    [elara.id]: fog(FOG_UNKNOWN, FOG_UNKNOWN, FOG_VISIBLE),
  };
  const views = [PARTY_VIEW, thorin.id, elara.id];
  const audience = (x: number, from: string | null) => pingAudience(at(x, 2.5), from, views, (v) => fogs[v]!);

  it('reaches the views that see the spot or have explored it', () => {
    expect(audience(2.5, null)).toEqual([PARTY_VIEW, thorin.id]);
    expect(audience(7.5, null)).toEqual([PARTY_VIEW, thorin.id]);
    expect(audience(12.5, null)).toEqual([PARTY_VIEW, elara.id]);
  });

  it('always reaches the view that pointed, even into its unknown fog', () => {
    expect(audience(22.5, elara.id)).toEqual([elara.id]);
  });

  it('reaches every view without fog', () => {
    expect(pingAudience(at(22.5, 2.5), null, views, () => null)).toEqual(views);
  });
});
