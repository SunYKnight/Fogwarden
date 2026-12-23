import { describe, expect, it } from 'vitest';
import { playerFiles } from './vite-relay-plugin';

describe('player bundle', () => {
  it('lists what the player page can load, page last, and nothing only the DM app loads', () => {
    const bundle = {
      'index.html': { source: '<script src="/assets/dm-1.js"></script><link href="/assets/base-1.js">' },
      'player.html': { source: '<script src="/assets/player-1.js"></script><link href="/assets/player-1.css">' },
      'assets/dm-1.js': { code: 'import"./base-1.js";new Worker("/assets/dm.worker-1.js")' },
      'assets/dm.worker-1.js': { source: 'postMessage(1)' },
      'assets/player-1.js': { code: 'import"./base-1.js";import("./lazy-1.js")' },
      'assets/player-1.css': { source: 'a{background:url(/assets/paper-1.webp)}' },
      'assets/base-1.js': { code: 'new Worker(new URL("/assets/fog.worker-1.js",import.meta.url))' },
      'assets/fog.worker-1.js': { source: new TextEncoder().encode('fetch("/assets/table-1.wasm")') },
      'assets/lazy-1.js': { code: '' },
      'assets/table-1.wasm': { source: new Uint8Array([0]) },
      'assets/paper-1.webp': { source: new Uint8Array([0]) },
      'relay.mjs': { source: '' },
    };
    const files = playerFiles(bundle);
    expect(files.at(-1)).toBe('player.html');
    expect(files.toSorted()).toEqual([
      'assets/base-1.js',
      'assets/fog.worker-1.js',
      'assets/lazy-1.js',
      'assets/paper-1.webp',
      'assets/player-1.css',
      'assets/player-1.js',
      'assets/table-1.wasm',
      'player.html',
    ]);
  });
});
