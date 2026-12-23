import { afterEach, describe, expect, it, vi } from 'vitest';
import { importFile, restoreHistory, TauriStorage, watchDataFiles } from './tauriStorage';

const desktop = vi.hoisted(() => ({ fails: false }));
vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (path: string) => path,
  invoke: async () => {
    if (desktop.fails) throw new Error('disk full');
    return { dataRoot: '/new', contentRoot: '/content' };
  },
}));

describe('watchDataFiles', () => {
  const changed: string[] = [];
  const stop = watchDataFiles((path) => changed.push(path));

  afterEach(() => {
    changed.length = 0;
    desktop.fails = false;
  });

  it('names every file and folder the app writes or removes, by any route', async () => {
    const storage = new TauriStorage();
    await storage.writeText('a.json', '{}');
    await storage.writeBytes('b.png', new Uint8Array([1]));
    await storage.remove('maps/m1');
    await storage.copy('content', 'packs/x', 'maps/m2');
    await importFile('/home/dm/token.png', 'library/creatures/goblin.token.png');
    await restoreHistory([{ folder: '2026-10-10', path: 'c.json' }]);
    await storage.setDataRoot('/new');
    const all = ['a.json', 'b.png', 'maps/m1', 'maps/m2', 'library/creatures/goblin.token.png', 'c.json', ''];
    expect(changed).toEqual(all);
  });

  it('stays quiet about a failed write and after unsubscribing', async () => {
    const storage = new TauriStorage();
    desktop.fails = true;
    await expect(storage.writeText('a.json', '{}')).rejects.toThrow('disk full');
    desktop.fails = false;
    stop();
    await storage.writeText('a.json', '{}');
    expect(changed).toEqual([]);
  });
});
