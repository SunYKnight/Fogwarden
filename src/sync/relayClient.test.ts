import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetRef } from '@/core/model';
import { createRelay, type Relay } from '../../server/relayServer';
import { collectAssetRefs, fetchRelaySession, modelSideFiles, relayBaseUrl, RelayUploader } from './relayClient';
import type { PlayerBundle } from './relayApi';

const encode = (text: string) => new TextEncoder().encode(text);

describe('collectAssetRefs', () => {
  it('finds every exact asset reference in a payload', () => {
    const payload = {
      type: 'map',
      map: {
        image: { asset: { area: 'data', path: 'library/maps/m1/assets/map.png' }, widthPx: 10, heightPx: 10 },
        props: [{ id: 'p1', asset: { area: 'content', path: 'models/tree.glb' } }],
        walls: [{ points: [{ x: 1, y: 2 }] }],
      },
      combatants: [{ token: { area: 'data', path: 'library/creatures/assets/goblin.png' } }, { token: null }],
      // Same keys plus more is something else, e.g. a document reference.
      other: { area: 'data', path: 'x.png', id: 'not-an-asset' },
    };
    expect(collectAssetRefs(payload)).toEqual([
      { area: 'data', path: 'library/maps/m1/assets/map.png' },
      { area: 'content', path: 'models/tree.glb' },
      { area: 'data', path: 'library/creatures/assets/goblin.png' },
    ]);
  });
});

describe('modelSideFiles', () => {
  const gltf: AssetRef = { area: 'data', path: 'library/maps/m1/assets/house.gltf' };

  it('resolves buffers and images next to a glTF model and skips embedded or absolute URIs', () => {
    const model = {
      asset: { version: '2.0' },
      buffers: [{ uri: 'house.bin' }, { uri: 'data:application/octet-stream;base64,AAAA' }],
      images: [{ uri: 'textures/roof%20tiles.png' }, { uri: '../shared/wood.png' }, { uri: 'https://x.org/a.png' }],
    };
    expect(modelSideFiles(gltf, encode(JSON.stringify(model)))).toEqual([
      { uri: 'house.bin', ref: { area: 'data', path: 'library/maps/m1/assets/house.bin' } },
      {
        uri: 'textures/roof%20tiles.png',
        ref: { area: 'data', path: 'library/maps/m1/assets/textures/roof tiles.png' },
      },
      { uri: '../shared/wood.png', ref: { area: 'data', path: 'library/maps/m1/shared/wood.png' } },
    ]);
  });

  it('rejects a model that points outside its storage area', () => {
    const model = { images: [{ uri: '../../../../../secret.png' }] };
    expect(() => modelSideFiles(gltf, encode(JSON.stringify(model)))).toThrow('outside its storage area');
  });

  it('reads the JSON chunk of a binary glTF', () => {
    const json = encode(JSON.stringify({ images: [{ uri: 'skin.png' }] }));
    const glb = new Uint8Array(20 + json.length);
    const view = new DataView(glb.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(12, json.length, true);
    view.setUint32(16, 0x4e4f534a, true);
    glb.set(json, 20);
    expect(modelSideFiles({ area: 'content', path: 'models/orc.glb' }, glb)).toEqual([
      { uri: 'skin.png', ref: { area: 'content', path: 'models/skin.png' } },
    ]);
    expect(() => modelSideFiles({ area: 'content', path: 'models/bad.glb' }, new Uint8Array(24))).toThrow(
      'not a binary glTF',
    );
  });
});

describe('relayBaseUrl', () => {
  it('accepts https anywhere and plain http on this machine only', () => {
    expect(relayBaseUrl(' https://fogwarden.example.org/ ')).toBe('https://fogwarden.example.org');
    expect(relayBaseUrl('http://127.0.0.1:7718/x')).toBe('http://127.0.0.1:7718');
    expect(() => relayBaseUrl('http://fogwarden.example.org')).toThrow('https://');
  });
});

describe('RelayUploader', () => {
  it('never uploads kept versions from the history', async () => {
    const readAsset = vi.fn(async () => encode('PNG'));
    const uploader = new RelayUploader('https://relay.test', 'k', readAsset);
    const kept: AssetRef = { area: 'data', path: 'History/2026-10-12/library/maps/m1/assets/map.png' };
    await expect(uploader.ensure([kept])).rejects.toThrow('never leaves this computer');
    expect(readAsset).not.toHaveBeenCalled();
  });
});

describe('fetchRelaySession', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks to update a relay from before per-view links', async () => {
    // Version 1 answered with its single player token and no version.
    vi.stubGlobal('fetch', async () => Response.json({ token: 'abc', players: 0 }));
    await expect(fetchRelaySession('https://relay.test', 'k')).rejects.toThrow(/outdated.*run the setup again/);
  });

  it('asks to update the app for a newer relay', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ api: 99, players: 0 }));
    await expect(fetchRelaySession('https://relay.test', 'k')).rejects.toThrow('update the app');
  });
});

describe('RelayUploader against the relay', () => {
  const DM_KEY = 'k'.repeat(64);
  const PLAYER_TOKEN = 'player_0123456789abcdef';
  let dataDir: string;
  let relay: Relay;
  let base: string;

  beforeEach(async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'relay-client-'));
    relay = await createRelay({ dmKey: DM_KEY, dataDir });
    const { promise, resolve } = Promise.withResolvers<void>();
    relay.server.listen(0, '127.0.0.1', resolve);
    await promise;
    base = `http://127.0.0.1:${(relay.server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await relay.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const files: Record<string, Uint8Array<ArrayBuffer>> = {
    'data/maps/house.gltf': encode(JSON.stringify({ buffers: [{ uri: 'house.bin' }], images: [{ uri: 'wall.png' }] })),
    'data/maps/house.bin': new Uint8Array([1, 2, 3]),
    'data/maps/wall.png': new Uint8Array([4, 5]),
  };
  const readAsset = (ref: AssetRef) => Promise.resolve(files[`${ref.area}/${ref.path}`] ?? new Uint8Array());
  const puts = (spy: { mock: { calls: Parameters<typeof fetch>[] } }) =>
    spy.mock.calls.filter(([, init]) => init?.method === 'PUT').map(([url]) => String(url).slice(base.length));
  const addPlayerLink = async () => {
    const response = await fetch(`${base}/api/links`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${DM_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ links: { [PLAYER_TOKEN]: 'party' } }),
    });
    expect(response.status).toBe(204);
  };

  it('uploads a model with its side files once and skips them on the next connection', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const model: AssetRef = { area: 'data', path: 'maps/house.gltf' };
    await new RelayUploader(base, DM_KEY, readAsset).ensure([model, model]);
    expect(puts(fetchSpy).sort()).toEqual([
      '/api/asset/data/maps/house.bin',
      '/api/asset/data/maps/house.gltf',
      '/api/asset/data/maps/wall.png',
    ]);

    await addPlayerLink();
    const served = await fetch(`${base}/asset/data/maps/house.bin`, {
      headers: { cookie: `fogwarden-relay=${PLAYER_TOKEN}` },
    });
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(files['data/maps/house.bin']);

    fetchSpy.mockClear();
    await new RelayUploader(base, DM_KEY, readAsset).ensure([model]);
    expect(puts(fetchSpy)).toEqual([]);
  });

  it('uploads the player bundle with the page last and only changed files later', async () => {
    const bundle: Record<string, Uint8Array<ArrayBuffer>> = {
      'assets/player-1.js': encode('chunk'),
      // As the desktop app serves it: rewritten after the build (CSP).
      'player.html': encode('<meta http-equiv="Content-Security-Policy"><script src="/assets/player-1.js"></script>'),
    };
    const manifest: PlayerBundle = { files: Object.keys(bundle).map((path) => ({ path })) };
    const readFile = (path: string) =>
      Promise.resolve(path === 'player-bundle.json' ? encode(JSON.stringify(manifest)) : (bundle[path] ?? encode('')));

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await new RelayUploader(base, DM_KEY, readAsset).uploadBundle(readFile);
    expect(puts(fetchSpy)).toEqual(['/api/bundle/assets/player-1.js', '/api/bundle/player.html']);
    await addPlayerLink();
    expect(await (await fetch(`${base}/?t=${PLAYER_TOKEN}`)).text()).toContain('player-1.js');

    fetchSpy.mockClear();
    await new RelayUploader(base, DM_KEY, readAsset).uploadBundle(readFile);
    expect(puts(fetchSpy)).toEqual([]);
  });

  const picture = (name: string): AssetRef => ({ area: 'data', path: `maps/${name}.png` });

  it('uploads the readable assets, then reports the broken ones, and retries only those', async () => {
    const present = new Set(['maps/map.png', 'maps/late.png']);
    const read = (ref: AssetRef) =>
      present.has(ref.path) ? Promise.resolve(encode(ref.path)) : Promise.reject(new Error(`no ${ref.path}`));
    const uploader = new RelayUploader(base, DM_KEY, read);
    const refs = [picture('gone'), { area: 'data', path: 'maps/notes.svg' } as const, picture('map'), picture('late')];
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(uploader.ensure(refs)).rejects.toThrow(/no maps\/gone\.png.*notes\.svg/);
    expect(puts(fetchSpy)).toEqual(['/api/asset/data/maps/map.png', '/api/asset/data/maps/late.png']);

    fetchSpy.mockClear();
    present.add('maps/gone.png');
    await uploader.ensure([picture('gone'), picture('map')]);
    expect(puts(fetchSpy)).toEqual(['/api/asset/data/maps/gone.png']);
  });

  it('goes on with the next asset when the relay refuses one', async () => {
    const uploader = new RelayUploader(base, DM_KEY, (ref) => Promise.resolve(encode(ref.path)));
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) =>
      init?.method === 'PUT' && String(url).endsWith('big.png')
        ? Promise.resolve(new Response('too large', { status: 413 }))
        : real(url, init),
    );
    await expect(uploader.ensure([picture('big'), picture('map')])).rejects.toThrow('HTTP 413 (too large)');
    await addPlayerLink();
    expect((await real(`${base}/asset/data/maps/map.png?token=${PLAYER_TOKEN}`)).status).toBe(200);
  });

  it('uploads a picture or a file of a model again after the app replaced it at the same path', async () => {
    const content: typeof files = { ...files, 'data/maps/token.png': encode('first') };
    let whileReading = () => {};
    const uploader = new RelayUploader(base, DM_KEY, async (ref) => {
      const bytes = content[`${ref.area}/${ref.path}`]!;
      whileReading();
      return bytes;
    });
    const refs = [picture('token'), { area: 'data', path: 'maps/house.gltf' } as const];
    await uploader.ensure(refs);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await uploader.ensure(refs);
    expect(puts(fetchSpy)).toEqual([]);

    content['data/maps/token.png'] = encode('second');
    uploader.forget('maps/token.png');
    await uploader.ensure(refs);
    content['data/maps/wall.png'] = new Uint8Array([6]);
    uploader.forget('maps');
    // Replaced once more while the upload already has the old bytes.
    whileReading = () => uploader.forget('maps/token.png');
    await uploader.ensure(refs);
    expect(puts(fetchSpy)).toEqual(['/api/asset/data/maps/token.png', '/api/asset/data/maps/wall.png']);
    whileReading = () => {};
    content['data/maps/token.png'] = encode('third');
    await uploader.ensure(refs);
    await addPlayerLink();
    const served = await fetch(`${base}/asset/data/maps/token.png?token=${PLAYER_TOKEN}`);
    expect(await served.text()).toBe('third');
  });
});
