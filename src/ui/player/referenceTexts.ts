import { itemSubtitle } from '@/core/items';
import { spellSubtitle } from '@/core/spells';
import type { CharacterDetails } from '@/sync/protocol';

/** What the player reads of a spell or item of the own sheet: the DM's library text as sent with the sheet. */
export interface ReferenceText {
  /** "1st-level evocation", "Wondrous item, uncommon (requires attunement)"; may be empty. */
  subtitle: string;
  /** Label and value pairs; empty values are not shown. */
  facts: [string, string][];
  /** Markdown. */
  description: string;
}

/** The text of the sheet's spell with library id `id`; null while the DM's library lacks the spell. */
export function spellReference(details: CharacterDetails | null, id: string | null): ReferenceText | null {
  const info = details && id !== null && Object.hasOwn(details.spells, id) ? details.spells[id] : undefined;
  // The sent details leave the level to the sheet's own entry.
  const level = details?.sheet.spells.find((s) => s.spell === id)?.level ?? 0;
  return info
    ? {
        subtitle: spellSubtitle({ level, school: info.school, ritual: info.ritual }),
        facts: [
          ['Casting time', info.castingTime],
          ['Range', info.range],
          ['Components', info.components],
          ['Duration', info.duration],
        ],
        description: info.description,
      }
    : null;
}

/** The text of the sheet's item called `name`; null while the DM's library lacks the item. */
export function itemReference(details: CharacterDetails | null, name: string): ReferenceText | null {
  const items = details?.items;
  const info = items && Object.hasOwn(items, name) ? items[name] : undefined;
  return info ? { subtitle: itemSubtitle(info), facts: [], description: info.description } : null;
}
