import { describe, expect, it } from 'vitest';
import { requestNotice, runEach } from './requests';

const nameOf = (view: string) => (view === 'v1' ? 'Thorin' : view);

describe('requestNotice', () => {
  it('says nothing without new requests', () => {
    expect(requestNotice([], [], nameOf)).toBeNull();
  });

  it('shows a single edit by its text and a single picture by its sender', () => {
    expect(requestNotice([{ text: 'Thorin: HP 12 → 7' }], [], nameOf)).toBe(
      'To accept: Thorin: HP 12 → 7; see Requests on the Play page',
    );
    expect(requestNotice([], [{ view: 'v1' }], nameOf)).toBe('Thorin sent a picture; see Requests on the Play page');
  });

  it('counts several requests of both kinds', () => {
    expect(requestNotice([{ text: 'a' }], [{ view: 'v1' }, { view: 'v2' }], nameOf)).toBe(
      '3 player requests are waiting; see Requests on the Play page',
    );
  });
});

describe('runEach', () => {
  it('runs every item in order and collects failures without stopping', async () => {
    const seen: number[] = [];
    const failure = new Error('gone');
    const result = await runEach([1, 2, 3], async (n) => {
      seen.push(n);
      if (n === 2) throw failure;
    });
    expect(seen).toEqual([1, 2, 3]);
    expect(result).toEqual({ done: 2, errors: [failure] });
  });
});
