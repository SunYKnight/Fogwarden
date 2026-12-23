import { describe, expect, it } from 'vitest';
import { appendTimeline } from './journal';
import { mergeText } from './mergeText';

describe('mergeText', () => {
  it('keeps timeline lines Play appended while the notes were being edited', () => {
    const base = 'We met.\n\n## Timeline\n\n- 20:00 a';
    const disk = appendTimeline(base, ['- 20:10 b', '- 20:20 c']);
    const mine = 'We met at the inn.\nMirt pays.\n\n## Timeline\n\n- 20:00 a, a hard fight';
    expect(mergeText(base, mine, disk)).toBe(
      'We met at the inn.\nMirt pays.\n\n## Timeline\n\n- 20:00 a, a hard fight\n- 20:10 b\n- 20:20 c',
    );
  });

  it('keeps the first timeline of an entry that was empty', () => {
    const merged = mergeText('', 'Notes', appendTimeline('', ['- 20:00 a']));
    expect(merged.split('\n')).toEqual(expect.arrayContaining(['Notes', '## Timeline', '- 20:00 a']));
  });

  it('takes over removals of either side', () => {
    expect(mergeText('a\nb\nc', 'a\nb', 'b\nc')).toBe('b');
  });

  it('keeps both versions of a line both sides changed, and one of the same change', () => {
    expect(mergeText('a\nb', 'a\nmine', 'a\ntheirs')).toBe('a\nmine\ntheirs');
    expect(mergeText('a', 'a\nb', 'a\nb')).toBe('a\nb');
    expect(mergeText('a\nz', 'a\nb\nz\nq', 'a\nb\nz')).toBe('a\nb\nz\nq');
  });
});
