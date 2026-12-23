import { z } from 'zod';
import {
  acceptPlayerUpload,
  applyPlayerPicture,
  fetchPendingUpload,
  rejectPlayerUpload,
  usePlayerUploadStore,
  viewName,
} from '@/state/playerUploadStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PLAYER_UPLOAD_TYPES } from './relayApi';
import { acceptSheetEdit, rejectSheetEdit } from './sheetEdits';
import { linkCampaign, rotateLink } from './views';

/**
 * What the DM's screens ask the desktop app to do beyond encounter changes: review player requests and manage
 * links. The desktop runs them itself; a remote DM sends them through the mirror.
 */
export const dmCallSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('acceptEdit'), id: z.string() }),
  z.object({ type: z.literal('rejectEdit'), id: z.string() }),
  z.object({ type: z.literal('acceptUpload'), id: z.string() }),
  z.object({ type: z.literal('rejectUpload'), id: z.string() }),
  z.object({ type: z.literal('applyPicture'), id: z.string(), kind: z.enum(['image', 'token']) }),
  /** Answers a small JPEG data URL, or null when the picture cannot be decoded. */
  z.object({ type: z.literal('previewUpload'), id: z.string() }),
  z.object({ type: z.literal('rotateLink'), view: z.string() }),
  z.object({ type: z.literal('linkCampaign'), campaignId: z.string() }),
]);
export type DmCall = z.infer<typeof dmCallSchema>;

// Long enough for the review list; small enough for one mirror frame.
const PREVIEW_EDGE_PX = 480;

function pendingUpload(id: string) {
  const upload = usePlayerUploadStore.getState().pending.find((u) => u.id === id);
  if (!upload) {
    throw new Error('This picture is no longer waiting.');
  }
  return upload;
}

/** The picture scaled down as JPEG data URL; null when the webview cannot decode it. */
async function previewDataUrl(bytes: Uint8Array<ArrayBuffer>, mime: string): Promise<string | null> {
  // An undecodable picture is an answer, not a failure: it cannot be accepted.
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime })).then(
    (decoded) => decoded,
    () => null,
  );
  let url: string | null = null;
  if (bitmap) {
    const scale = Math.min(1, PREVIEW_EDGE_PX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    url = canvas.toDataURL('image/jpeg', 0.85);
  }
  return url;
}

/**
 * Runs `call` in this app (the desktop); resolves with a notice for the DM, or the preview. Sheet edits answer
 * nothing: `acceptSheetEdit` tells the DM itself when it refuses one.
 */
export async function runDmCall(call: DmCall): Promise<string | null> {
  let answer: string | null = null;
  switch (call.type) {
    case 'acceptEdit':
      acceptSheetEdit(call.id);
      break;
    case 'rejectEdit':
      rejectSheetEdit(call.id);
      break;
    case 'acceptUpload': {
      const upload = pendingUpload(call.id);
      await acceptPlayerUpload(upload);
      answer = `Kept ${viewName(upload.view)}'s picture`;
      break;
    }
    case 'rejectUpload': {
      const upload = pendingUpload(call.id);
      await rejectPlayerUpload(upload);
      answer = `Deleted ${viewName(upload.view)}'s picture`;
      break;
    }
    case 'applyPicture': {
      const accepted = usePlayerUploadStore.getState().accepted.find((a) => a.id === call.id);
      if (!accepted) {
        throw new Error('This picture is no longer in the list.');
      }
      await applyPlayerPicture(accepted, call.kind);
      const who = viewName(accepted.view);
      answer = call.kind === 'image' ? `${who} has a new portrait` : `${who} has a new token picture`;
      break;
    }
    case 'previewUpload': {
      const upload = pendingUpload(call.id);
      answer = await previewDataUrl(await fetchPendingUpload(upload), PLAYER_UPLOAD_TYPES[upload.type]);
      break;
    }
    case 'rotateLink':
      await rotateLink(call.view);
      break;
    case 'linkCampaign':
      linkCampaign(call.campaignId);
      break;
  }
  return answer;
}

let remoteRunner: ((call: DmCall) => Promise<string | null>) | null = null;

/** A remote DM's mirror routes every call to the desktop app while it runs; null gives them back to this app. */
export function setDmCallRunner(runner: ((call: DmCall) => Promise<string | null>) | null): void {
  remoteRunner = runner;
}

/** Runs `call` where the authority is: here on the desktop, through the mirror on a remote DM. */
export async function callDm(call: DmCall): Promise<string | null> {
  const answer = remoteRunner ? await remoteRunner(call) : await runDmCall(call);
  // The desktop refreshed its own library; this window lists it separately.
  if (remoteRunner && call.type === 'applyPicture') await useLibraryStore.getState().refresh('creature');
  return answer;
}
