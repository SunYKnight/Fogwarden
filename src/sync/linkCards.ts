import { create } from 'zustand';
import { PARTY_VIEW } from '@/core/model';
import { useLanStore } from '@/state/lanStore';
import { useRelayStore } from '@/state/relayStore';
import { RELAY_LINK_PARAM } from './relayApi';
import { useViewLinksStore, type PlayerView } from './views';

/** Where player links lead right now: the desktop's state, mirrored to the remote DM. */
export interface LinkServersState {
  /** Link token by view id. */
  tokens: Record<string, string>;
  /** Base URLs of the running LAN server, LAN addresses first; empty while it is off. */
  lanHosts: string[];
  /** Base URL of the connected relay; null while not connected. */
  onlineBase: string | null;
}

export const useLinkServersStore = create<LinkServersState>(() => ({ tokens: {}, lanHosts: [], onlineBase: null }));

export type LinkServer = 'lan' | 'online';

export interface LinkCard {
  view: string;
  /** The character's name, or "Party" for the shared view. */
  name: string;
  /** Who plays the character; empty when unknown. */
  player: string;
  /** The shared view of every character's sight, for a screen at the table. */
  party: boolean;
  /** One per running server; none while the token is still being derived. */
  links: { server: LinkServer; url: string }[];
}

/** One card per linked character in their order, then the party view; each with a link per running server. */
export function buildLinkCards(input: {
  linked: readonly PlayerView[];
  players: Readonly<Record<string, string>>;
  tokens: Readonly<Record<string, string>>;
  lanHost: string | null;
  onlineBase: string | null;
}): LinkCard[] {
  const { linked, players, tokens, lanHost, onlineBase } = input;
  const ordered = [...linked.filter((v) => v.id !== PARTY_VIEW), ...linked.filter((v) => v.id === PARTY_VIEW)];
  return ordered.map((view) => {
    const token = tokens[view.id];
    const lan = token !== undefined && lanHost ? `${lanHost}/player.html?token=${token}` : null;
    const online = token !== undefined && onlineBase ? `${onlineBase}/?${RELAY_LINK_PARAM}=${token}` : null;
    const links = [
      ...(lan ? [{ server: 'lan' as const, url: lan }] : []),
      ...(online ? [{ server: 'online' as const, url: online }] : []),
    ];
    return { view: view.id, name: view.name, player: players[view.id] ?? '', party: view.id === PARTY_VIEW, links };
  });
}

/** Desktop side: keeps `useLinkServersStore` in step with the link tokens, the LAN server and the relay. */
export function startLinkServers(): () => void {
  let key = '';
  const update = () => {
    const next: LinkServersState = {
      tokens: useViewLinksStore.getState().tokens,
      lanHosts: useLanStore.getState().info?.hosts ?? [],
      onlineBase: useRelayStore.getState().baseUrl,
    };
    const nextKey = JSON.stringify(next);
    if (nextKey !== key) {
      key = nextKey;
      useLinkServersStore.setState(next);
    }
  };
  const unsubscribers = [
    useViewLinksStore.subscribe(update),
    useLanStore.subscribe(update),
    useRelayStore.subscribe(update),
  ];
  update();
  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}
