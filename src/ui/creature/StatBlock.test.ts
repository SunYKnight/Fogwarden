import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createCreature } from '@/core/model';
import { StatBlock } from './StatBlock';

describe('StatBlock', () => {
  it('shows "?" for a damage formula that is no dice instead of throwing', () => {
    const creature = {
      ...createCreature('Goblin'),
      actions: [
        {
          name: 'Bite',
          description: '',
          attack: {
            kind: 'melee-weapon' as const,
            toHit: 4,
            reachFt: 5,
            rangeFt: null,
            targets: 'one target',
            damage: [{ formula: '1d', type: 'piercing' as const }],
          },
        },
      ],
    };
    const html = renderToStaticMarkup(createElement(StatBlock, { creature }));
    expect(html).toContain('Hit: ? (1d) piercing damage.');
  });

  it('shows the level of a player character instead of a challenge rating', () => {
    const creature = { ...createCreature('Elara'), kind: 'player' as const, level: 5 };
    const html = renderToStaticMarkup(createElement(StatBlock, { creature }));
    expect(html).toContain('<strong>Level</strong> 5 <strong>Proficiency Bonus</strong> +3');
    expect(html).not.toContain('Challenge');
  });

  it('keeps the challenge rating of a monster', () => {
    const html = renderToStaticMarkup(createElement(StatBlock, { creature: createCreature('Goblin') }));
    expect(html).toContain('<strong>Challenge</strong> 0 (0 XP) <strong>Proficiency Bonus</strong> +2');
  });

  it('leaves the spells of a Spellcasting trait as text while the library has none', () => {
    const description = 'Elara is a 3rd-level spellcaster.\nCantrips (at will): guidance, sacred flame';
    const creature = { ...createCreature('Elara'), traits: [{ name: 'Spellcasting (Cleric)', description }] };
    const html = renderToStaticMarkup(createElement(StatBlock, { creature }));
    expect(html).toContain(description);
    expect(html).not.toContain('reference-link');
  });
});
