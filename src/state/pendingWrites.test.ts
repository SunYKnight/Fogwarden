import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPendingWrites, hasPendingWrites, registerPendingWrite, trackWrites } from './pendingWrites';

/** A place holding one unsaved text; `write` stores it. */
function place(write: (text: string) => Promise<void> | void) {
  let text: string | null = null;
  const unregister = registerPendingWrite({
    pending: () => text !== null,
    flush: async () => {
      await write(text!);
      text = null;
    },
  });
  return { set: (next: string) => void (text = next), unregister };
}

describe('pending writes', () => {
  const places: (() => void)[] = [];
  afterEach(() => places.splice(0).forEach((unregister) => unregister()));

  it('saves a draft that only its flush hands over to the document', async () => {
    const saved: string[] = [];
    const document = place((text) => void saved.push(text));
    const draft = place((text) => document.set(text));
    places.push(document.unregister, draft.unregister);
    draft.set('The bridge is trapped');
    await flushPendingWrites();
    expect(saved).toEqual(['The bridge is trapped']);
    expect(hasPendingWrites()).toBe(false);
  });

  it('fails when one place cannot save, after the others saved', async () => {
    const saved: string[] = [];
    const broken = place(() => Promise.reject(new Error('disk full')));
    const other = place((text) => void saved.push(text));
    places.push(broken.unregister, other.unregister);
    broken.set('a');
    other.set('b');
    await expect(flushPendingWrites()).rejects.toThrow('disk full');
    expect(saved).toEqual(['b']);
    expect(hasPendingWrites()).toBe(true);
  });

  it('waits for a write that is already running', async () => {
    const track = trackWrites();
    const { promise, resolve } = Promise.withResolvers<void>();
    void track(promise);
    const done = vi.fn();
    const flushed = flushPendingWrites().then(done);
    await new Promise((next) => setTimeout(next, 0));
    expect(done).not.toHaveBeenCalled();
    resolve();
    await flushed;
    expect(hasPendingWrites()).toBe(false);
  });
});
