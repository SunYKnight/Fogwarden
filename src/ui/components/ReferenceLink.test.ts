import { describe, expect, it } from 'vitest';
import { referenceFinder } from './ReferenceLink';

interface Doc {
  id: string;
  name: string;
  description: string;
}

const doc = (id: string, name: string): Doc => ({ id, name, description: '' });
const entry = (id: string, name: string) => ({ ref: { id }, doc: doc(id, name) });

describe('referenceFinder', () => {
  const hidden = entry('pack-bless', 'Bless');
  const bless = entry('srd-bless', 'Bless');
  const mark = entry('srd-hunters-mark', 'Hunter’s Mark');
  const listing = { entries: [bless, hidden, mark], listed: [bless, mark] };
  const find = referenceFinder<Doc>();

  it('finds by id first, hidden duplicates too', () => {
    expect(find(listing, 'pack-bless', 'Anything')).toBe(hidden.doc);
  });

  it('falls back to the name, whatever its case and punctuation', () => {
    expect(find(listing, null, 'bless')).toBe(bless.doc);
    expect(find(listing, 'gone', "hunter's mark")).toBe(mark.doc);
    expect(find(listing, undefined, 'Hunter’s Mark')).toBe(mark.doc);
  });

  it('prefers the first listed entry of a name', () => {
    const twice = { entries: [bless, hidden], listed: [bless, hidden] };
    expect(find(twice, null, 'Bless')).toBe(bless.doc);
  });

  it('returns null for what the library does not hold', () => {
    expect(find(listing, null, 'Wish')).toBeNull();
    expect(find({ entries: [], listed: [] }, 'srd-bless', 'Bless')).toBeNull();
  });
});
