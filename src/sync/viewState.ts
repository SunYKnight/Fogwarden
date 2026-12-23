import { bytesToBase64 } from '@/core/binary';
import {
  defaultPlayerPrivacy,
  PARTY_VIEW,
  type CharacterSheet,
  type Combatant,
  type Creature,
  type Encounter,
  type PlayerFeatures,
  type PlayerSheetOverlay,
} from '@/core/model';
import type { Item } from '@/core/items';
import type { Spell } from '@/core/spells';
import { viewFog, type FogCells, type FogSources } from '@/core/vision/fog';
import { useFogViewStore } from '@/render/fog/fogViewStore';
import { useAppStore } from '@/state/appStore';
import { missingInitiative } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { combatantToken, useLibraryStore, type ShownListing } from '@/state/libraryStore';
import { combatantTypeIcon, findCreature } from '@/ui/encounter/creatureLookup';
import { playerChatLines } from './chat';
import { useHandoutStore } from './handoutStore';
import { ensurePlayerData, usePlayerDataStore } from './playerData';
import { characterDetails, filterEncounterForPlayers, ownCharacter, playerSheet } from './playerFilter';
import { usePlayerViewStore } from './playerViewStore';
import type {
  CharacterDetails,
  PlayerChatLine,
  PlayerEncounter,
  PlayerFog,
  PlayerHandout,
  PlayerWaitingEdit,
  SyncPayload,
} from './protocol';
import { detailsWithOverlay } from './sheetEdits';
import { useViewLinksStore } from './views';

// Unique across restarts: a player keeps the sheet of the revision it has.
let detailsRevision = Date.now();

type Details = { content: CharacterDetails; json: string };

/** Everything one view gets besides the map, the camera and one-off messages. */
export interface ViewState {
  name: string;
  encounter: PlayerEncounter | null;
  encounterJson: string;
  fog: PlayerFog | null;
  fogJson: string;
  handout: PlayerHandout | null;
  /** The character's full sheet; `encounter` carries only its revision. */
  details: CharacterDetails | null;
  detailsJson: string;
  detailsRevision: number;
  /** Chat lines the view may read, oldest first. */
  chat: PlayerChatLine[];
  /** The character's notes; null while the view keeps none or they are not loaded. */
  notes: string | null;
  /** The character's changes in the DM's queue; null while the view has none or they are not loaded. */
  waiting: PlayerWaitingEdit[] | null;
}

/** The flags of the campaign's player switches a character's own view gets. */
function featureFlags(features: PlayerFeatures): Partial<PlayerEncounter> {
  return {
    ...(features.uploads && { uploads: true as const }),
    ...(features.chat && { chat: true as const }),
    ...(features.sharedRolls && { sharedRolls: true as const }),
    ...(features.playerNotes && { notes: true as const }),
    ...(features.sheetEdits !== 'off' && { sheetEdits: features.sheetEdits }),
    ...(features.selfEffects !== 'off' && { selfEffects: features.selfEffects }),
  };
}

/**
 * Full sheets for `sheet.details`, built and serialised once per creature and library refresh, not on every
 * encounter edit; the player's stored changes are merged once per overlay.
 */
function createDetailsCache(): (creature: Creature, overlay: PlayerSheetOverlay | undefined) => Details {
  let sheets: Record<string, CharacterSheet> | null = null;
  let spells: ShownListing<'spell'> | null = null;
  let items: ShownListing<'item'> | null = null;
  let spellsById = new Map<string, Spell>();
  let itemsById = new Map<string, Item>();
  let byCreature = new WeakMap<Creature, Details>();
  let byOverlay = new WeakMap<PlayerSheetOverlay, { base: Details; merged: Details }>();
  return (creature, overlay) => {
    const { characterSheets, listings } = useLibraryStore.getState();
    if (sheets !== characterSheets || spells !== listings.spell || items !== listings.item) {
      sheets = characterSheets;
      spells = listings.spell;
      items = listings.item;
      spellsById = new Map(spells.entries.map((e) => [e.ref.id, e.doc]));
      itemsById = new Map(items.entries.map((e) => [e.ref.id, e.doc]));
      byCreature = new WeakMap();
      byOverlay = new WeakMap();
    }
    let details = byCreature.get(creature);
    if (!details) {
      const content = characterDetails(creature, characterSheets[creature.id], spellsById, itemsById);
      details = { content, json: JSON.stringify(content) };
      byCreature.set(creature, details);
    }
    const memo = overlay && byOverlay.get(overlay);
    let merged = memo?.base === details ? memo.merged : undefined;
    if (overlay && !merged) {
      const content = detailsWithOverlay(details.content, overlay);
      merged = { content, json: JSON.stringify(content) };
      byOverlay.set(overlay, { base: details, merged });
    }
    return merged ?? details;
  };
}

export interface ViewFogCache {
  /** What `view` sees now; null without fog. */
  cells(view: string): FogCells | null;
  /** The same as sent, with its JSON for comparing. */
  payload(view: string): { fog: PlayerFog; json: string } | null;
}

/** The fog of each view, composed and encoded once per tracker result and only for views someone asks for. */
export function createViewFogCache(): ViewFogCache {
  let sources: FogSources | null = null;
  let byView = new Map<string, FogCells>();
  // Encounter edits, such as the tracker's explored cells, republish every
  // view; the bytes are encoded once per tracker result.
  const payloads = new WeakMap<FogCells, { fog: PlayerFog; json: string }>();
  const cells = (view: string) => {
    const state = useFogViewStore.getState();
    if (sources !== state.sources) {
      sources = state.sources;
      byView = new Map();
    }
    let composed = view === PARTY_VIEW ? state.fog : (byView.get(view) ?? null);
    if (!composed && view !== PARTY_VIEW && sources) {
      composed = viewFog(sources, [view]);
      byView.set(view, composed);
    }
    return composed;
  };
  return {
    cells,
    payload: (view) => {
      const fog = cells(view);
      let payload = fog ? (payloads.get(fog) ?? null) : null;
      if (fog && !payload) {
        const { cellsX, cellsY } = fog.size;
        const encoded: PlayerFog = { cellsX, cellsY, cells: bytesToBase64(fog.cells) };
        payload = { fog: encoded, json: JSON.stringify(encoded) };
        payloads.set(fog, payload);
      }
      return payload;
    },
  };
}

/** What only the own view of `own` gets: its sheet, its permissions and whether the DM asks for its initiative. */
function ownParts(
  encounter: Encounter,
  own: Combatant,
  creature: Creature | null,
  hitDiceUsed: number | undefined,
  details: { revision: number } | null,
): Partial<PlayerEncounter> {
  const { settings } = useAppStore.getState();
  const waiting = missingInitiative(encounter).some((c) => c.id === own.id);
  return {
    sheet: { ...playerSheet(own, creature, hitDiceUsed), ...(details && { details }) },
    ...(encounter.playersMoveTokens && { ownMoves: settings?.diagonalRule ?? '5-5-5' }),
    ...featureFlags(useViewLinksStore.getState().features),
    ...(waiting && { askInitiative: true as const }),
  };
}

/** The player's files of `view` while the store holds the linked campaign's; empty until they are loaded. */
function playerFiles(view: string) {
  const { campaignId, features } = useViewLinksStore.getState();
  if (view !== PARTY_VIEW && campaignId !== null) {
    void ensurePlayerData(campaignId, view);
  }
  const data = usePlayerDataStore.getState();
  const held = view !== PARTY_VIEW && campaignId !== null && data.campaignId === campaignId;
  const overlay = held ? data.overlays[view] : undefined;
  const queue = overlay && data.pending.filter((p) => p.view === view);
  return {
    overlay,
    notes: held && features.playerNotes ? (data.notes[view] ?? null) : null,
    waiting: queue?.map(({ edit, before }) => ({ edit, before })) ?? null,
  };
}

/**
 * Builds the state of single views from the stores, filtered on the DM side; `last` is what the view got before,
 * so an unchanged sheet keeps its revision.
 */
export function createViewBuilder(fogCache: ViewFogCache): (view: string, last: ViewState | undefined) => ViewState {
  const detailsOf = createDetailsCache();
  return (view, last) => {
    const { map, encounter } = useEncounterStore.getState();
    const { settings } = useAppStore.getState();
    const { linked, features } = useViewLinksStore.getState();
    const library = useLibraryStore.getState();
    const { overlay, notes, waiting } = playerFiles(view);
    const own = encounter ? ownCharacter(encounter, view) : undefined;
    const creature = own ? findCreature(own.creature) : null;
    const details = creature && features.sheets ? detailsOf(creature, overlay) : null;
    const detailsJson = details?.json ?? 'null';
    const revision = last && last.detailsJson === detailsJson ? last.detailsRevision : ++detailsRevision;
    const playerEncounter = encounter && {
      ...filterEncounterForPlayers(encounter, map, fogCache.cells(view), {
        showTurnOrder: usePlayerViewStore.getState().showTurnOrder,
        standees: settings?.tokenStandees ?? true,
        diagonalRule: settings?.diagonalRule ?? '5-5-5',
        privacy: settings?.playerPrivacy ?? defaultPlayerPrivacy(),
        tokenOf: (c) => combatantToken(c, library),
        typeIconOf: (c) => combatantTypeIcon(c.creature),
      }),
      ...(own && ownParts(encounter, own, creature, overlay?.hitDiceUsed, details && { revision })),
    };
    const fog = fogCache.payload(view);
    const { shown } = useHandoutStore.getState();
    return {
      name: linked.find((v) => v.id === view)?.name ?? view,
      encounter: playerEncounter,
      encounterJson: JSON.stringify(playerEncounter),
      fog: fog?.fog ?? null,
      fogJson: fog?.json ?? 'null',
      handout: shown && (shown.audience === null || shown.audience === view) ? shown.handout : null,
      details: details?.content ?? null,
      detailsJson,
      detailsRevision: revision,
      chat: encounter && view !== PARTY_VIEW ? playerChatLines(encounter.chat, view, features) : [],
      notes,
      waiting,
    };
  };
}

/**
 * The chat message that brings a view from `sent` to `lines`: the lines after the last one it got, or all of
 * them (`reset`) for a view that got none yet and when that line is gone, e.g. in another encounter or with the
 * chat switched off. Null when nothing changed.
 */
function chatUpdate(sent: PlayerChatLine[] | undefined, lines: PlayerChatLine[]): SyncPayload | null {
  const lastId = sent?.at(-1)?.id;
  const from = lastId === undefined ? 0 : lines.findIndex((l) => l.id === lastId) + 1;
  const reset = !sent || (lastId !== undefined && from === 0);
  const added = lines.slice(from);
  return reset || added.length > 0 ? { type: 'chatLines', lines: reset ? lines : added, reset } : null;
}

/** The encounter with its sheet's content, for receivers that lack this revision. */
function withDetails({ encounter, details: content }: ViewState): PlayerEncounter | null {
  const details = encounter?.sheet?.details;
  return encounter?.sheet && details && content
    ? { ...encounter, sheet: { ...encounter.sheet, details: { ...details, content } } }
    : encounter;
}

/**
 * The messages that bring a receiver of `view` from `last` to `next`. Without `last` they replace whatever the
 * receiver still holds, e.g. the chat of the character it showed before. The waiting edits are not repeated on
 * a change: the page adds and settles them itself, and an older list would undo a step just made there.
 */
export function viewMessages(view: string, last: ViewState | undefined, next: ViewState): SyncPayload[] {
  const newDetails = next.detailsRevision !== last?.detailsRevision;
  const messages: (SyncPayload | null)[] = [
    next.name !== last?.name ? { type: 'view', name: next.name, combatantId: view === PARTY_VIEW ? null : view } : null,
    next.encounterJson !== last?.encounterJson
      ? { type: 'encounter', encounter: newDetails ? withDetails(next) : next.encounter }
      : null,
    next.fogJson !== last?.fogJson ? { type: 'fog', fog: next.fog } : null,
    !last || next.handout?.id !== last.handout?.id ? { type: 'handout', handout: next.handout } : null,
    view === PARTY_VIEW ? null : chatUpdate(last?.chat, next.chat),
    next.waiting && !last?.waiting ? { type: 'waitingEdits', edits: next.waiting } : null,
    next.notes !== null && next.notes !== last?.notes ? { type: 'notes', text: next.notes } : null,
  ];
  return messages.filter((m) => m !== null);
}
