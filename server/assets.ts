import {
  RELAY_ASSET_TYPES,
  RELAY_BUNDLE_TYPES,
  RELAY_HASH_HEADER,
  RELAY_LINK_PARAM,
  RELAY_PLAYER_PAGE,
  RELAY_TOKEN_COOKIE,
  relayMissingRequestSchema,
} from '@/sync/relayApi';
import { contentType, cookie, decodeSegment, readJson, sendEmpty, sendJson, serveFile, type Handler } from './http';
import type { LinkTable } from './links';
import { containedPath, HttpError, type FileStore } from './store';

const SHA256_HEX = /^[0-9a-f]{64}$/;
const AREAS: Record<string, true> = { data: true, content: true };

/** Routes of the files the DM app uploads: the player page with its chunks (`bundle/`) and the assets. */
export function assetRoutes(store: FileStore, links: LinkTable) {
  // Upload target → file: `asset/{area}/{path}` or `bundle/{path}` below the data folder.
  const uploadFile = (segments: string[]) => {
    const [kind, ...rest] = segments;
    const area = rest[0] ?? '';
    const isAsset = kind === 'asset' && AREAS[area] === true;
    if (!isAsset && kind !== 'bundle') {
      throw new HttpError(404, `unknown upload target: ${segments.join('/')}`);
    }
    const path = (isAsset ? rest.slice(1) : rest).join('/');
    contentType(isAsset ? RELAY_ASSET_TYPES : RELAY_BUNDLE_TYPES, path);
    return isAsset ? containedPath(store.file('assets', area), path) : containedPath(store.file('bundle'), path);
  };

  const playerPage: Handler = async (req) => {
    const token = req.url.searchParams.get(RELAY_LINK_PARAM) ?? req.url.searchParams.get('token') ?? '';
    links.require(token);
    const page = store.file('bundle', RELAY_PLAYER_PAGE);
    if ((await store.sha256(page)) === null) {
      throw new HttpError(503, 'The DM has not connected to this server yet.');
    }
    const secure = (req.request.headers['x-forwarded-proto'] ?? '').toString().startsWith('https') ? '; Secure' : '';
    await serveFile(store, req, page, {
      'content-type': contentType(RELAY_BUNDLE_TYPES, RELAY_PLAYER_PAGE),
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'set-cookie': `${RELAY_TOKEN_COOKIE}=${token}; Path=/asset; HttpOnly; SameSite=Strict${secure}`,
    });
  };

  // Vite's chunk names carry a content hash and hold app code, no user data.
  const bundleFile: Handler = (req) => {
    const path = req.rest.join('/');
    const type = contentType(RELAY_BUNDLE_TYPES, path);
    const file = containedPath(store.file('bundle', 'assets'), path);
    return serveFile(store, req, file, {
      'content-type': type,
      'cache-control': 'public, max-age=31536000, immutable',
    });
  };

  const asset: Handler = (req) => {
    const [area = '', ...rest] = req.rest;
    links.require(req.url.searchParams.get('token') ?? cookie(req.request, RELAY_TOKEN_COOKIE));
    if (AREAS[area] !== true) {
      throw new HttpError(404, `unknown area: ${area}`);
    }
    const path = rest.join('/');
    const type = contentType(RELAY_ASSET_TYPES, path);
    // CORS: three.js loaders request in CORS mode, and a player page from
    // the Vite dev server loads assets cross-origin.
    return serveFile(store, req, containedPath(store.file('assets', area), path), {
      'content-type': type,
      'cache-control': 'no-cache',
      'access-control-allow-origin': '*',
    });
  };

  const missing: Handler = async ({ request, response }) => {
    const { files } = relayMissingRequestSchema.parse(await readJson(request));
    const current = await Promise.all(
      files.map(async ({ target, sha256 }) => {
        if (!target.startsWith('/api/')) {
          throw new HttpError(400, `not an upload target: ${target}`);
        }
        const file = uploadFile(target.split('/').slice(2).map(decodeSegment));
        return (await store.sha256(file)) === sha256;
      }),
    );
    sendJson(response, 200, { missing: files.filter((_, i) => !current[i]).map((f) => f.target) });
  };

  const upload =
    (kind: 'asset' | 'bundle'): Handler =>
    async ({ request, response, rest }) => {
      const sha256 = String(request.headers[RELAY_HASH_HEADER] ?? '');
      if (!SHA256_HEX.test(sha256)) {
        throw new HttpError(400, `${RELAY_HASH_HEADER} header with a lowercase hex SHA-256 required`);
      }
      await store.receive(request, uploadFile([kind, ...rest]), sha256);
      sendEmpty(response);
    };

  return { playerPage, bundleFile, asset, missing, upload };
}
