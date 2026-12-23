import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { RELAY_API_VERSION, RELAY_HASH_HEADER, relayLinksSchema, type RelaySession } from '@/sync/relayApi';
import { assetRoutes } from './assets';
import { decodeSegment, readJson, requestUrl, secretMatches, send, sendEmpty, sendJson, type Handler } from './http';
import { LinkTable } from './links';
import { PlayerUploads } from './playerUploads';
import { RelaySockets } from './sockets';
import { FileStore, HttpError } from './store';

const RELAY_SERVICE = 'fogwarden-relay';
/** Room for `RELAY_MAX_UPLOAD_BYTES` over a 1 Mbit/s uplink; Node's default of 5 minutes ends such uploads. */
const REQUEST_TIMEOUT_MS = 3 * 60 * 60 * 1000;

export interface RelayOptions {
  /** Shared secret of the DM app, created by the install script. */
  dmKey: string;
  /** Uploaded assets, player bundle and the player links live here. */
  dataDir: string;
}

export interface Relay {
  server: Server;
  close(): Promise<void>;
}

/** Key: method plus the route's leading segments; the remaining segments become `rest`. */
type Routes = Record<string, { segments: number; handler: Handler }>;

/** The handler behind the DM key, checked before anything of the body is read. */
function dmOnly(dmKey: string, handler: Handler): Handler {
  return async (req) => {
    const given = (req.request.headers.authorization ?? '').replace(/^Bearer /, '');
    if (!secretMatches(dmKey, given)) {
      throw new HttpError(401, 'missing or wrong DM key');
    }
    await handler(req);
  };
}

async function dispatch(routes: Routes, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = requestUrl(request);
  if (url === null) {
    throw new HttpError(400, 'not a valid URL');
  }
  const segments = url.pathname.split('/').slice(1);
  const api = segments[0] === 'api';
  const method = request.method === 'HEAD' ? 'GET' : (request.method ?? '');
  const route = routes[`${method} /${api ? `api/${segments[1] ?? ''}` : (segments[0] ?? '')}`];
  if (api) {
    // The DM app's webview calls from its own origin with a bearer key,
    // never with cookies, so any origin may ask.
    response.setHeader('access-control-allow-origin', '*');
  }
  if (api && method === 'OPTIONS') {
    response.writeHead(204, {
      'access-control-allow-methods': 'GET, POST, PUT, DELETE',
      'access-control-allow-headers': `authorization, content-type, ${RELAY_HASH_HEADER}`,
      'access-control-max-age': '600',
    });
    response.end();
  } else if (route) {
    const rest = segments.slice(route.segments).map(decodeSegment);
    await route.handler({ request, response, url, rest });
  } else {
    throw new HttpError(404, 'not found');
  }
}

function sendError(request: IncomingMessage, response: ServerResponse, error: unknown): void {
  const known = error instanceof HttpError;
  const invalid = error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError');
  if (!known && !invalid) {
    console.error(`${request.method} ${request.url?.split('?')[0]} failed:`, error);
  }
  const status = known ? error.status : invalid ? 400 : 500;
  if (response.headersSent) {
    response.destroy();
  } else {
    // A rejected upload may still be streaming; closing the connection
    // stops the client instead of reading the rest of the body.
    response.setHeader('connection', 'close');
    send(response, status, known || invalid ? error.message : 'internal error');
  }
}

// The DM app's connection test calls this cross-origin from its webview.
const health: Handler = async ({ response }) => {
  response.setHeader('access-control-allow-origin', '*');
  sendJson(response, 200, { ok: true, service: RELAY_SERVICE });
};

/**
 * HTTP + WebSocket relay between one DM app and the players' browsers, mirroring the LAN server
 * (`src-tauri/src/lan.rs`): the DM publishes over `/ws`, players receive and may only send the messages
 * `rebuildPlayerMessage` accepts for their view, at a limited rate. The DM
 * uploads assets and the player bundle; the relay never sees anything the DM's player filter removed. Each
 * player link token shows one view; the DM addresses every frame to views and the relay forwards it only to
 * players of those views. Character views the DM allows may upload pictures; they wait for the DM app, so no
 * player ever sees another player's upload through the relay.
 */
export async function createRelay({ dmKey, dataDir }: RelayOptions): Promise<Relay> {
  if (dmKey.length < 32) {
    throw new Error('The DM key must have at least 32 characters');
  }
  const store = new FileStore(dataDir);
  const links = await LinkTable.load(store);
  const uploads = await PlayerUploads.load(store, links, () => sockets.tellDms(uploads.frame()));
  const sockets = new RelaySockets(dmKey, links, () => uploads.frame());
  const files = assetRoutes(store, links);

  const session: Handler = async ({ response }) => {
    const body: RelaySession = { api: RELAY_API_VERSION, players: sockets.playerCount };
    sendJson(response, 200, body);
  };

  const putLinks: Handler = async ({ request, response }) => {
    await links.replace(relayLinksSchema.parse(await readJson(request)));
    sendEmpty(response);
    sockets.linksChanged();
  };

  const routes: Routes = {
    'GET /health': { segments: 1, handler: health },
    'GET /': { segments: 1, handler: files.playerPage },
    'GET /player.html': { segments: 1, handler: files.playerPage },
    'GET /assets': { segments: 1, handler: files.bundleFile },
    'GET /asset': { segments: 1, handler: files.asset },
    'GET /api/session': { segments: 2, handler: dmOnly(dmKey, session) },
    'PUT /api/links': { segments: 2, handler: dmOnly(dmKey, putLinks) },
    'POST /api/missing': { segments: 2, handler: dmOnly(dmKey, files.missing) },
    'PUT /api/asset': { segments: 2, handler: dmOnly(dmKey, files.upload('asset')) },
    'PUT /api/bundle': { segments: 2, handler: dmOnly(dmKey, files.upload('bundle')) },
    'PUT /api/player-upload': { segments: 2, handler: uploads.receive },
    'GET /api/player-upload': { segments: 2, handler: dmOnly(dmKey, uploads.fetch) },
    'DELETE /api/player-upload': { segments: 2, handler: dmOnly(dmKey, uploads.remove) },
  };

  const server = createServer((request, response) => {
    dispatch(routes, request, response).catch((error: unknown) => sendError(request, response, error));
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.on('upgrade', (request, socket, head) => sockets.upgrade(request, socket, head));

  const close = async () => {
    sockets.close();
    const closed = new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    server.closeAllConnections();
    await closed;
  };

  return { server, close };
}
