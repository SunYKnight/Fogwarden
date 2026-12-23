import { describe, expect, it } from 'vitest';
import { PARTY_VIEW } from '@/core/model';
import { buildLinkCards } from './linkCards';
import { RELAY_LINK_PARAM } from './relayApi';

const linked = [
  { id: PARTY_VIEW, name: 'Party' },
  { id: 'm1', name: 'Thorin' },
  { id: 'c9', name: 'Guest' },
];
const tokens = { [PARTY_VIEW]: 'tp', m1: 't1', c9: 't9' };

describe('buildLinkCards', () => {
  it('lists the characters in order, then the party, with their players', () => {
    const cards = buildLinkCards({ linked, players: { m1: 'Ann' }, tokens, lanHost: null, onlineBase: null });
    expect(cards.map((c) => [c.view, c.name, c.player, c.party])).toEqual([
      ['m1', 'Thorin', 'Ann', false],
      ['c9', 'Guest', '', false],
      [PARTY_VIEW, 'Party', '', true],
    ]);
    expect(cards.every((c) => c.links.length === 0)).toBe(true);
  });

  it('gives one link per running server', () => {
    const [card] = buildLinkCards({
      linked,
      players: {},
      tokens,
      lanHost: 'http://192.168.1.5:7878',
      onlineBase: 'https://relay.example.org',
    });
    expect(card!.links).toEqual([
      { server: 'lan', url: 'http://192.168.1.5:7878/player.html?token=t1' },
      { server: 'online', url: `https://relay.example.org/?${RELAY_LINK_PARAM}=t1` },
    ]);
  });

  it('leaves out links whose token is not derived yet', () => {
    const cards = buildLinkCards({ linked, players: {}, tokens: { m1: 't1' }, lanHost: 'http://h', onlineBase: null });
    expect(cards.map((c) => c.links.length)).toEqual([1, 0, 0]);
  });
});
