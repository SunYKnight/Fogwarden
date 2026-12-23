import { randomBytes } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { PARTY_VIEW } from '@/core/model';
import {
  isPlayerUploadName,
  PLAYER_UPLOAD_MAX_PENDING,
  PLAYER_UPLOAD_TYPES,
  playerUploadSchema,
  type PlayerUpload,
  type RelayUploads,
} from '@/sync/relayApi';
import { sendEmpty, sendJson, serveFile, type Handler } from './http';
import type { LinkTable } from './links';
import { HttpError, type FileStore } from './store';

/** `<view>/<id>` holds a player's picture, `<view>/<id>.json` its `PlayerUpload` record. */
const UPLOADS_DIR = 'player-uploads';

/**
 * The waiting player uploads, from their records in `player-uploads/<view>/`. A picture without a record is left
 * over from a crash between writing the two and goes.
 */
async function loadUploads(store: FileStore): Promise<Map<string, PlayerUpload>> {
  const found = new Map<string, PlayerUpload>();
  for (const view of await store.list(store.file(UPLOADS_DIR))) {
    const dir = store.file(UPLOADS_DIR, view);
    const names = await store.list(dir);
    const records = names.filter((name) => name.endsWith('.json'));
    for (const record of records) {
      const upload = playerUploadSchema.parse(JSON.parse(await readFile(join(dir, record), 'utf8')));
      found.set(upload.id, upload);
    }
    const orphans = names.filter((name) => !name.endsWith('.json') && !records.includes(`${name}.json`));
    await Promise.all(orphans.map((name) => rm(join(dir, name), { force: true })));
  }
  return found;
}

/** Pictures players sent, waiting for the DM app; it alone fetches and deletes them. */
export class PlayerUploads {
  // Uploads of a view still streaming in, counted against its limit.
  private readonly receiving = new Map<string, number>();

  private constructor(
    private readonly store: FileStore,
    private readonly links: LinkTable,
    private readonly changed: () => void,
    private readonly waiting: Map<string, PlayerUpload>,
  ) {}

  /** `changed` runs whenever an upload arrives or is deleted. */
  static async load(store: FileStore, links: LinkTable, changed: () => void): Promise<PlayerUploads> {
    return new PlayerUploads(store, links, changed, await loadUploads(store));
  }

  frame(): RelayUploads {
    return { uploads: [...this.waiting.values()].sort((a, b) => a.at - b.at) };
  }

  private pictureFile(upload: PlayerUpload): string {
    return this.store.file(UPLOADS_DIR, upload.view, upload.id);
  }

  private find(rest: string[]): PlayerUpload | undefined {
    return rest.length === 1 ? this.waiting.get(rest[0]!) : undefined;
  }

  // One picture per request, streamed to disk; only its first bytes are
  // read here, the DM app checks the picture itself.
  readonly receive: Handler = async ({ request, response, url, rest }) => {
    const token = url.searchParams.get('token') ?? '';
    const view = this.links.require(token);
    const [name = ''] = rest;
    const { receiving, waiting, store } = this;
    const pending = [...waiting.values()].filter((u) => u.view === view).length + (receiving.get(view) ?? 0);
    // Every attempt counts against the rate, refused ones too.
    const refusals: [boolean, number, string][] = [
      [!this.links.allow('upload', token), 429, 'too many uploads, wait a moment'],
      [rest.length !== 1 || !isPlayerUploadName(name), 400, `invalid file name: ${rest.join('/')}`],
      [view === PARTY_VIEW, 403, 'the party view cannot upload'],
      [!this.links.mayUpload(view), 403, 'the DM does not take pictures from players'],
      [pending >= PLAYER_UPLOAD_MAX_PENDING, 429, `${PLAYER_UPLOAD_MAX_PENDING} pictures already wait for the DM`],
    ];
    const refused = refusals.find(([refuse]) => refuse);
    if (refused) {
      throw new HttpError(refused[1], refused[2]);
    }
    const id = randomBytes(16).toString('hex');
    receiving.set(view, (receiving.get(view) ?? 0) + 1);
    try {
      const { type, size } = await store.receivePicture(request, store.file(UPLOADS_DIR, view, id));
      const upload: PlayerUpload = { id, view, name, type, size, at: Date.now() };
      await store.writeText(join(UPLOADS_DIR, view, `${id}.json`), JSON.stringify(upload));
      waiting.set(id, upload);
    } finally {
      receiving.set(view, receiving.get(view)! - 1);
    }
    this.changed();
    sendJson(response, 201, { id });
  };

  readonly fetch: Handler = (req) => {
    const upload = this.find(req.rest);
    if (!upload) {
      throw new HttpError(404, 'no such upload');
    }
    return serveFile(this.store, req, this.pictureFile(upload), {
      'content-type': PLAYER_UPLOAD_TYPES[upload.type],
      'cache-control': 'no-store',
    });
  };

  // Repeating a delete whose answer got lost is no error.
  readonly remove: Handler = async ({ response, rest }) => {
    const upload = this.find(rest);
    if (upload) {
      this.waiting.delete(upload.id);
      // The record goes first: a picture without one is removed on start.
      await rm(this.store.file(UPLOADS_DIR, upload.view, `${upload.id}.json`), { force: true });
      await rm(this.pictureFile(upload), { force: true });
      this.changed();
    }
    sendEmpty(response);
  };
}
