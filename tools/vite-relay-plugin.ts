import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Plugin } from 'vite';
import { PLAYER_BUNDLE_MANIFEST, RELAY_PLAYER_PAGE, type PlayerBundle } from '../src/sync/relayApi.ts';

const RELAY_SCRIPT = 'relay.mjs';
const TEXT_FILE = /\.(html|js|css)$/;

/** The part of Vite's output bundle needed here; chunks carry `code`, everything else `source`. */
export type BuiltFiles = Record<string, { code?: string; source?: string | Uint8Array }>;

/**
 * Names of the built files the player page can load, the page last. Built files name each other in full, in static
 * and dynamic imports, preload lists, stylesheets and worker URLs, so a file nothing reachable names is not needed.
 */
export function playerFiles(bundle: BuiltFiles): string[] {
  const names = Object.keys(bundle);
  const text = (name: string) => {
    const { code, source = '' } = bundle[name]!;
    return code ?? (typeof source === 'string' ? source : new TextDecoder().decode(source));
  };
  const reached = new Set([RELAY_PLAYER_PAGE]);
  // A set yields what is added while it is walked.
  for (const name of reached) {
    const content = TEXT_FILE.test(name) ? text(name) : '';
    names.filter((other) => content.includes(basename(other))).forEach((other) => reached.add(other));
  }
  return [...reached].filter((name) => name !== RELAY_PLAYER_PAGE).concat(RELAY_PLAYER_PAGE);
}

/**
 * Ships the internet relay with the app: copies `dist-server/relay.mjs` (from `pnpm build:server`) into the
 * frontend build, which the desktop app deploys over SSH, and lists the files the relay must host for the
 * player page in `player-bundle.json`, which the DM app uploads on connect.
 */
export function relayBundle(relayScript: string): Plugin {
  return {
    name: 'fogwarden-relay-bundle',
    apply: 'build',
    generateBundle() {
      if (!existsSync(relayScript)) {
        this.error(`${relayScript} is missing; run \`pnpm build:server\` first`);
      }
      this.emitFile({ type: 'asset', fileName: RELAY_SCRIPT, source: readFileSync(relayScript) });
    },
    // After writing: the manifest lists the files exactly as they land in dist/.
    writeBundle(options, bundle) {
      const dir = options.dir ?? 'dist';
      // The page goes last, so the relay never serves it before its chunks.
      const manifest: PlayerBundle = { files: playerFiles(bundle).map((path) => ({ path })) };
      writeFileSync(join(dir, PLAYER_BUNDLE_MANIFEST), JSON.stringify(manifest, null, 2));
    },
  };
}
