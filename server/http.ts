import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { fileExtension } from '@/sync/relayApi';
import { HttpError, type FileStore } from './store';

const JSON_BODY_LIMIT = 1024 * 1024;
/** Text files worth compressing; pictures, fonts and models are compressed formats already. */
const GZIP_EXTENSIONS: Record<string, true> = { html: true, js: true, css: true, json: true };

export interface Request {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  /** Decoded path segments after the route's own segments. */
  rest: string[];
}

export type Handler = (request: Request) => Promise<void>;

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

// Comparing digests keeps the time constant and independent of the length.
export function secretMatches(expected: string, given: string): boolean {
  return timingSafeEqual(digest(expected), digest(given));
}

export function cookie(request: IncomingMessage, name: string): string {
  const pairs = (request.headers.cookie ?? '').split(';').map((pair) => pair.trim().split('='));
  return pairs.find(([key]) => key === name)?.[1] ?? '';
}

export function send(response: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  response.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  send(response, status, JSON.stringify(body), 'application/json');
}

export function sendEmpty(response: ServerResponse): void {
  response.writeHead(204);
  response.end();
}

export async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > JSON_BODY_LIMIT) {
      throw new HttpError(413, 'request body too large');
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export function contentType(types: Record<string, string>, path: string): string {
  const type = types[fileExtension(path)];
  if (!type) {
    throw new HttpError(403, `file type not allowed: ${path}`);
  }
  return type;
}

export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new HttpError(400, `malformed path segment: ${segment}`);
  }
}

/**
 * The URL of a request, null for a target that is none, such as `//host:99999/`. `URL.parse` would do, but the
 * install script keeps a server's Node 20, which lacks it.
 */
export function requestUrl(request: IncomingMessage): URL | null {
  const target = request.url ?? '/';
  return URL.canParse(target, 'http://relay') ? new URL(target, 'http://relay') : null;
}

/**
 * The single range of a `Range: bytes=…` header (Safari needs ranges to play audio and video); null without
 * one or for several ranges, which get the whole file.
 */
function byteRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  const [, from = '', to = ''] = match ?? [];
  const suffix = from === '' && to !== '';
  const start = suffix ? Math.max(0, size - Number(to)) : Number(from);
  const end = suffix || to === '' ? size - 1 : Math.min(size - 1, Number(to));
  const satisfiable = start <= end && start < size;
  return !match || (from === '' && to === '') ? null : satisfiable ? { start, end } : 'unsatisfiable';
}

/** Whether an `Accept-Encoding` header allows gzip; `accepts_gzip` in `lan.rs` mirrors it. */
function acceptsGzip(header: string): boolean {
  return header.split(',').some((entry) => {
    const [coding = '', ...params] = entry.split(';').map((part) => part.trim().toLowerCase());
    return coding === 'gzip' && !params.some((param) => /^q=0(\.0*)?$/.test(param));
  });
}

/** Answers with a stored file: ETag, byte ranges, and gzip for text files. */
export async function serveFile(
  store: FileStore,
  { request, response }: Request,
  file: string,
  fixedHeaders: Record<string, string>,
): Promise<void> {
  const info = await stat(file).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new HttpError(404, 'not found') : error;
  });
  const sha256 = await store.sha256(file);
  const text = GZIP_EXTENSIONS[fileExtension(file)] === true;
  // Ranges count bytes of the file as stored, so they get it uncompressed.
  const gzip = text && request.headers.range === undefined && acceptsGzip(String(request.headers['accept-encoding']));
  const etag = `"${sha256}${gzip ? '-gzip' : ''}"`;
  const headers = text ? { ...fixedHeaders, vary: 'accept-encoding' } : fixedHeaders;
  const range = byteRange(request.headers.range, info.size);
  if (request.headers['if-none-match'] === etag) {
    response.writeHead(304, { ...headers, etag });
    response.end();
  } else if (gzip) {
    const body = await store.gzip(file, sha256);
    response.writeHead(200, { ...headers, etag, 'content-encoding': 'gzip', 'content-length': body.length });
    response.end(body);
  } else if (range === 'unsatisfiable') {
    response.writeHead(416, { ...headers, 'content-range': `bytes */${info.size}` });
    response.end();
  } else if (range) {
    response.writeHead(206, {
      ...headers,
      etag,
      'accept-ranges': 'bytes',
      'content-range': `bytes ${range.start}-${range.end}/${info.size}`,
      'content-length': range.end - range.start + 1,
    });
    await pipeline(createReadStream(file, range), response);
  } else {
    response.writeHead(200, { ...headers, etag, 'accept-ranges': 'bytes', 'content-length': info.size });
    await pipeline(createReadStream(file), response);
  }
}
