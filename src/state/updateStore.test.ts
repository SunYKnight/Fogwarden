import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerPendingWrite } from './pendingWrites';
import { useUpdateStore } from './updateStore';

const steps: string[] = [];
const update = {
  version: '9.9.9',
  body: '',
  download: vi.fn(async () => void steps.push('download')),
  install: vi.fn(async () => void steps.push('install')),
};
vi.mock('@tauri-apps/plugin-updater', () => ({ check: () => Promise.resolve(update) }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: async () => void steps.push('restart') }));

describe('installing an update', () => {
  let unsaved = false;
  let failing = false;
  let unregister: () => void;

  beforeEach(async () => {
    steps.length = 0;
    unsaved = false;
    failing = false;
    unregister = registerPendingWrite({
      pending: () => unsaved,
      flush: async () => {
        if (failing) throw new Error('disk full');
        unsaved = false;
        steps.push('save');
      },
    });
    await useUpdateStore.getState().check();
  });

  afterEach(() => unregister());

  it('saves before the download and again what changed while it ran', async () => {
    unsaved = true;
    update.download.mockImplementationOnce(async () => {
      steps.push('download');
      unsaved = true;
    });
    await useUpdateStore.getState().install();
    expect(steps).toEqual(['save', 'download', 'save', 'install', 'restart']);
  });

  it('does not install while something cannot be saved', async () => {
    update.download.mockImplementationOnce(async () => {
      unsaved = true;
      failing = true;
    });
    await useUpdateStore.getState().install();
    expect(steps).toEqual([]);
    expect(useUpdateStore.getState().status).toEqual({
      kind: 'failed',
      message: 'Update not installed: disk full',
    });
  });
});
