import { create } from 'zustand';
import {
  noPlayerFeatures,
  PARTY_VIEW,
  type Campaign,
  type Encounter,
  type PartyMember,
  type PlayerFeatures,
  type PlayerLinks,
} from '@/core/model';
import type { Repository } from '@/data/repository';
import { useAppStore, type Route } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { useLibraryStore } from '@/state/libraryStore';
import { ensurePlayerData } from './playerData';

/** What a player screen can show: the party or one player character. */
export interface PlayerView {
  /** `PARTY_VIEW` or the player character's combatant id: a party member's id in every encounter. */
  id: string;
  name: string;
}

const PARTY: PlayerView = { id: PARTY_VIEW, name: 'Party' };
const SECRET_BYTES = 32;
// 128 bits: not guessable.
const TOKEN_HEX_CHARS = 32;

/** Party first, then the encounter's player characters in turn order. */
export function playerViews(encounter: Encounter): PlayerView[] {
  const pcs = encounter.combatants
    .filter((c) => c.side === 'player')
    .map(({ id, partyMemberId, name }) => ({ id: partyMemberId ?? id, name }));
  return [PARTY, ...pcs];
}

/**
 * Link token of a view: HMAC-SHA256 of the view and its rotation count under the DM's secret. Without the secret
 * no token of another view follows from a known one, and a rotation makes the view's previous token worthless.
 */
export async function linkToken(secret: string, view: string, rotation: number): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${view}:${rotation}`)));
  return Array.from(signature, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, TOKEN_HEX_CHARS);
}

export interface ViewLinksState {
  /**
   * Party and the player characters of the open encounter; kept while no encounter is open, so leaving the Play
   * page does not withdraw the characters' links.
   */
  views: PlayerView[];
  /**
   * `views` plus the characters of the campaign's earlier encounters this session: a character sitting out an
   * encounter keeps a working link, so the player's open page picks up again when the character returns.
   */
  linked: PlayerView[];
  /** Link token by view id of `linked`; empty until derived. */
  tokens: Record<string, string>;
  /** Campaign of the linked characters: the open encounter's, else the last one's; null before any. */
  campaignId: string | null;
  /** That campaign's player features; all off without a campaign. */
  features: PlayerFeatures;
  /** Who plays each party member of that campaign, by member id; empty names are left out. */
  players: Record<string, string>;
}

export const useViewLinksStore = create<ViewLinksState>(() => ({
  views: [PARTY],
  linked: [PARTY],
  tokens: {},
  campaignId: null,
  features: noPlayerFeatures(),
  players: {},
}));

/** Token → view, the form the LAN server and the relay check links against. */
export function linkTable({ linked, tokens }: Pick<ViewLinksState, 'linked' | 'tokens'>): Record<string, string> {
  return Object.fromEntries(linked.filter((v) => tokens[v.id] !== undefined).map((v) => [tokens[v.id]!, v.id]));
}

/** Views whose players may upload pictures: the linked characters while their campaign allows it. */
export function uploadViews({ linked, features }: Pick<ViewLinksState, 'linked' | 'features'>): string[] {
  return features.uploads ? linked.filter((v) => v.id !== PARTY_VIEW).map((v) => v.id) : [];
}

/**
 * Takes the switches of a saved campaign over while its characters are the linked ones: the campaign page saves
 * straight to the repository without reloading the links.
 */
export function campaignSaved(campaign: Campaign): void {
  if (useViewLinksStore.getState().campaignId === campaign.id) {
    useViewLinksStore.setState({ features: campaign.playerFeatures });
  }
}

/** Replaces the link of `view`: its old token stops working on the LAN server and the relay. */
export async function rotateLink(view: string): Promise<void> {
  const { settings, setSettings } = useAppStore.getState();
  if (!settings) {
    throw new Error('Settings are not loaded yet');
  }
  const { rotations } = settings.playerLinks;
  const playerLinks: PlayerLinks = {
    ...settings.playerLinks,
    rotations: { ...rotations, [view]: (rotations[view] ?? 0) + 1 },
  };
  await setSettings({ ...settings, playerLinks });
}

// Campaign whose links the DM asked for while no encounter is open, and the
// running `startViewLinks`'s update to apply it.
let wantedCampaign: string | null = null;
let refreshLinks: (() => void) | null = null;

/**
 * Makes `campaignId`'s party the linked characters, as playing one of its encounters does; an open encounter's
 * campaign keeps its links. Another campaign's links stop working until its party is linked again; they stay the
 * same, so printed links work again then.
 */
export function linkCampaign(campaignId: string): void {
  wantedCampaign = campaignId;
  refreshLinks?.();
}

/**
 * Keeps `useViewLinksStore` in step with the open encounter, its campaign's party and player features and
 * `settings.playerLinks`, and creates the link secret on first use.
 */
export function startViewLinks(): () => void {
  let derived = '';
  let generation = 0;
  let campaign: string | null = null;
  let party: { campaignId: string | null; members: PartyMember[] } = { campaignId: null, members: [] };
  let partyAsked: { key: string; route: Route | null; repository: Repository | null } = {
    key: '',
    route: null,
    repository: null,
  };
  let partyLoads = 0;

  // The party is edited on the campaign page, which saves straight to the
  // repository: opening an encounter or changing pages reads it again.
  const loadParty = (campaignId: string) => {
    partyLoads += 1;
    const mine = partyLoads;
    const { repository, reportError } = useAppStore.getState();
    repository
      .listCampaigns()
      .then(({ campaigns }) => {
        if (mine === partyLoads) {
          const loaded = campaigns.find((c) => c.id === campaignId);
          // Deleted, or another data folder is open: what its players still
          // send must not create its folder again.
          if (!loaded && !useEncounterStore.getState().encounter) {
            campaign = null;
            wantedCampaign = null;
            useViewLinksStore.setState({ campaignId: null, views: [PARTY], linked: [PARTY] });
          }
          const features = loaded?.playerFeatures ?? noPlayerFeatures();
          party = { campaignId, members: loaded?.party ?? [] };
          const players = Object.fromEntries(party.members.filter((m) => m.player).map((m) => [m.id, m.player]));
          // Edits waiting since the last run show before their players are
          // back, and session state is at hand when the party joins.
          for (const member of party.members) {
            void ensurePlayerData(campaignId, member.id);
          }
          // A new object would push the links and republish every view.
          if (JSON.stringify(features) !== JSON.stringify(useViewLinksStore.getState().features)) {
            useViewLinksStore.setState({ features });
          }
          if (JSON.stringify(players) !== JSON.stringify(useViewLinksStore.getState().players)) {
            useViewLinksStore.setState({ players });
          }
          update();
        }
      })
      .catch(reportError);
  };

  const update = () => {
    const { settings, setSettings, reportError, route, repository } = useAppStore.getState();
    const { encounter } = useEncounterStore.getState();
    const current = useViewLinksStore.getState();
    // An open encounter decides; a campaign asked for only counts without one.
    if (encounter) wantedCampaign = null;
    const next = encounter?.campaignId ?? wantedCampaign ?? campaign;
    // Another campaign's players must not keep a way in.
    const sameCampaign = next === campaign;
    campaign = next;
    // Without an encounter the last one's characters stay, unless another
    // campaign's party was asked for.
    const views = encounter ? playerViews(encounter) : sameCampaign ? current.views : [PARTY];
    // Another campaign's switches stay off until its own are read.
    if (campaign !== current.campaignId) {
      useViewLinksStore.setState({ campaignId: campaign, features: noPlayerFeatures(), players: {} });
    }
    const askKey = `${campaign}|${encounter?.id ?? ''}`;
    const asked = askKey === partyAsked.key && route === partyAsked.route && repository === partyAsked.repository;
    if (campaign !== null && !asked) {
      partyAsked = { key: askKey, route, repository };
      loadParty(campaign);
    }
    const creatures = useLibraryStore.getState().listings.creature.entries;
    const members = party.campaignId === campaign ? party.members : [];
    const partyViews = members.map((m) => ({
      id: m.id,
      name: creatures.find((e) => e.ref.id === m.creature.id)?.doc.name ?? (m.player || 'Party member'),
    }));
    const earlier = sameCampaign ? current.linked : [];
    const linked = [...views, ...partyViews, ...earlier].filter(
      (view, i, all) => all.findIndex((v) => v.id === view.id) === i,
    );
    if (JSON.stringify(views) !== JSON.stringify(current.views)) {
      useViewLinksStore.setState({ views });
    }
    if (JSON.stringify(linked) !== JSON.stringify(current.linked)) {
      useViewLinksStore.setState({ linked });
    }
    const secret = settings?.playerLinks.secret ?? '';
    const key = JSON.stringify([secret, settings?.playerLinks.rotations, linked.map((v) => v.id)]);
    if (settings && secret === '') {
      const bytes = crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
      const created = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      setSettings({ ...settings, playerLinks: { ...settings.playerLinks, secret: created } }).catch(reportError);
    } else if (settings && key !== derived) {
      derived = key;
      generation += 1;
      const mine = generation;
      const { rotations } = settings.playerLinks;
      Promise.all(linked.map(async (v) => [v.id, await linkToken(secret, v.id, rotations[v.id] ?? 0)] as const))
        .then((entries) => {
          // A newer derivation started meanwhile and owns the store.
          if (mine === generation) {
            useViewLinksStore.setState({ tokens: Object.fromEntries(entries) });
          }
        })
        .catch(reportError);
    }
  };

  refreshLinks = update;
  const unsubscribers = [
    useAppStore.subscribe(update),
    useEncounterStore.subscribe(update),
    useLibraryStore.subscribe((state, previous) => {
      if (state.listings.creature !== previous.listings.creature) update();
    }),
  ];
  update();
  return () => {
    refreshLinks = null;
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
}
