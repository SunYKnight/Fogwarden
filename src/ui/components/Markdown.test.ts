import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

function html(text: string): string {
  return renderToStaticMarkup(createElement(Markdown, { text, empty: 'Nothing' }));
}

describe('Markdown', () => {
  it('keeps wrapped continuation lines inside their list item', () => {
    const text = [
      '- **People**: Sister Wren and Brother Aldric, linked to the',
      '  encounters they appear in.',
      '- **Quests**: open, done and failed.',
    ].join('\n');
    expect(html(text)).toBe(
      '<div class="markdown"><ul><li><strong>People</strong>: Sister Wren and Brother Aldric, linked to the ' +
        'encounters they appear in.</li><li><strong>Quests</strong>: open, done and failed.</li></ul></div>',
    );
  });

  it('continues numbered items and ends the list at a blank line or a new block', () => {
    const text = ['1. First', 'still first', '2. Second', '', 'After the list', '# Heading'].join('\n');
    expect(html(text)).toBe(
      '<div class="markdown"><ol><li>First still first</li><li>Second</li></ol><p>After the list</p>' +
        '<h1>Heading</h1></div>',
    );
  });

  it('starts a new list when the marker kind changes', () => {
    expect(html('- bullet\n1. number')).toBe(
      '<div class="markdown"><ul><li>bullet</li></ul><ol><li>number</li></ol></div>',
    );
  });
});
