import type { Patch } from 'immer';
import { z } from 'zod';
import { assetRefSchema, docRefSchema, mapPointSchema, type BattleMap, type Encounter } from '@/core/model';
import type { FogSize } from '@/core/vision/fog';
import type { AcceptedUpload, PendingUpload } from '@/state/playerUploadStore';
import { dmCallSchema } from './dmCalls';
import type { LinkServersState } from './linkCards';
import { isObject, sessionChangeSchema, type SessionChange } from './mirrorSession';
import type { PendingViewEdit } from './playerData';
import type { ViewLinksState } from './views';

/** Raised with every change of the messages below; a remote DM's page of another version has to reload. */
export const MIRROR_PROTOCOL_VERSION = 1;

const patchSchema = z.object({
  op: z.enum(['add', 'remove', 'replace']),
  path: z.array(z.union([z.string(), z.number()])),
  value: z.unknown().optional(),
});

const commandSchema = z.discriminatedUnion('type', [
  /** Sent on every connect; the desktop answers with everything, the map only if `mapKey` is not its own. */
  z.object({ type: z.literal('hello'), mapKey: z.string().nullable() }),
  /** Immer patches of one change, made on top of the desktop's `base` in its `epoch`. */
  z.object({
    type: z.literal('update'),
    id: z.string(),
    encounterId: z.string(),
    base: z.number(),
    epoch: z.number(),
    label: z.string(),
    patches: z.array(patchSchema),
  }),
  z.object({ type: z.literal('undo'), epoch: z.number() }),
  z.object({ type: z.literal('redo'), epoch: z.number() }),
  z.object({ type: z.literal('session'), change: sessionChangeSchema }),
  z.object({ type: z.literal('ping'), at: mapPointSchema }),
  z.object({ type: z.literal('effect'), asset: assetRefSchema, volume: z.number() }),
  z.object({ type: z.literal('changeMap'), ref: docRefSchema.nullable() }),
  /** The remote DM wrote files; the desktop reads its library again. */
  z.object({ type: z.literal('refresh') }),
  /** Asks the desktop to run a `DmCall`; it answers with `answer` and the same id. */
  z.object({ type: z.literal('call'), id: z.string(), call: dmCallSchema }),
]);

/** A remote DM's message to the desktop. */
export type MirrorCommand = z.infer<typeof commandSchema>;

export interface EncodedFog {
  size: FogSize;
  cells: string;
}

export interface UndoState {
  /** Counts the desktop's tracked changes (undo steps), undo, redo and encounter switches. */
  base: number;
  /**
   * Counts refused updates and replaced encounters. Tracked updates of an earlier epoch are void: they were made
   * on top of one that never happened, so their indexes may mean other combatants.
   */
  epoch: number;
  canUndo: boolean;
  canRedo: boolean;
}

/** The desktop's player views; their link tokens stay on the desktop. */
type MirrorViews = Omit<ViewLinksState, 'tokens'>;

/** The desktop's message to its remote DMs. */
export type MirrorFrame =
  /** Answers a page of another version, whose version check then tells it to reload. */
  | { type: 'version' }
  /** The full map, once per map the encounter plays on (`mapKey`). */
  | { type: 'map'; mapKey: string; map: BattleMap | null }
  /** The whole encounter; after a hello, an encounter switch or a refused update (`rejected`: its id). */
  | ({
      type: 'snapshot';
      encounter: Encounter | null;
      revision: number;
      mapKey: string;
      rejected: string | null;
    } & UndoState)
  /** One change from revision `from` to `to`; `origin` is the id of the remote DM's update it came from. */
  | ({ type: 'patches'; patches: Patch[]; from: number; to: number; origin: string | null } & UndoState)
  | { type: 'fog'; fog: EncodedFog | null; computeMs: number | null }
  | { type: 'session'; change: SessionChange }
  /** Who the DM can show things to or whisper to; the desktop alone derives them (`startViewLinks`). */
  | ({ type: 'views' } & MirrorViews)
  | { type: 'ping'; at: z.infer<typeof mapPointSchema>; by: string }
  /** Player requests waiting for the DM, and the pictures kept this session. */
  | { type: 'inbox'; edits: PendingViewEdit[]; uploads: PendingUpload[]; accepted: AcceptedUpload[] }
  /** Link tokens and running servers, for handing out links. */
  | ({ type: 'links' } & LinkServersState)
  /** Player views with a player connected right now. */
  | { type: 'connected'; connected: string[] }
  /** Campaign documents changed outside the remote DM's open tab, which then reads them again. */
  | { type: 'campaignDocs' }
  /** Result of a `call`: its answer, or the error message it failed with. */
  | { type: 'answer'; id: string; value: string | null; error: string | null };

const frameSchema = z.custom<MirrorFrame>((value) => isObject(value) && typeof value.type === 'string');

export function mirrorText(message: MirrorCommand | MirrorFrame): string {
  return JSON.stringify({ ...message, protocol: MIRROR_PROTOCOL_VERSION });
}

// Checked before the message itself: another version's may have any shape.
function parseMirror<T>(text: string, schema: z.ZodType<T>): T | null {
  const message = JSON.parse(text) as unknown;
  return isObject(message) && message.protocol === MIRROR_PROTOCOL_VERSION ? schema.parse(message) : null;
}

/** The remote DM's command; null from a page of another version. */
export function parseMirrorCommand(text: string): MirrorCommand | null {
  return parseMirror(text, commandSchema);
}

/** The desktop's frame; null from an app of another version. */
export function parseMirrorFrame(text: string): MirrorFrame | null {
  return parseMirror(text, frameSchema);
}
