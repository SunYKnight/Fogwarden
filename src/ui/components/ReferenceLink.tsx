import type { ReactNode } from 'react';
import { slug } from '@/core/import/ids';
import { itemSubtitle, type Item } from '@/core/items';
import { spellSubtitle, type Spell } from '@/core/spells';
import { useAppStore, type CompendiumTab } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Button, Popover } from '../kit';
import { Markdown } from './Markdown';

/**
 * Spell and item names in the DM app that open the Compendium text in a popover; plain text while the library
 * does not hold the spell or item.
 */

interface ReferenceDoc {
  id: string;
  name: string;
  description: string;
}

interface ReferenceListing<D> {
  entries: { ref: { id: string }; doc: D }[];
  listed: { doc: D }[];
}

interface ReferenceIndex<D> {
  byId: Map<string, D>;
  byName: Map<string, D>;
}

/**
 * Lookup in a library listing by id, else by name (case, diacritics and punctuation aside). A stat block asks
 * for every spell it names, so each listing is indexed once.
 */
export function referenceFinder<D extends ReferenceDoc>(): (
  listing: ReferenceListing<D>,
  id: string | null | undefined,
  name: string,
) => D | null {
  const indexes = new WeakMap<ReferenceListing<D>, ReferenceIndex<D>>();
  return (listing, id, name) => {
    let index = indexes.get(listing);
    if (!index) {
      index = {
        byId: new Map(listing.entries.map((e) => [e.ref.id, e.doc])),
        // Reversed, so the first listed entry of a name wins.
        byName: new Map([...listing.listed].reverse().map((e) => [slug(e.doc.name), e.doc])),
      };
      indexes.set(listing, index);
    }
    return (id ? index.byId.get(id) : undefined) ?? index.byName.get(slug(name)) ?? null;
  };
}

const findSpell = referenceFinder<Spell>();
const findItem = referenceFinder<Item>();

export interface ReferenceLinkProps {
  /** Library id of the spell or item, where the text naming it carries one. */
  id?: string | null;
  name: string;
  /** Shown instead of `name`, e.g. the name as a stat block writes it. */
  children?: ReactNode;
}

interface ReferencePopoverProps {
  shown: ReactNode;
  doc: ReferenceDoc;
  subtitle: string;
  facts: [string, string][];
  tab: CompendiumTab;
}

function ReferencePopover({ shown, doc, subtitle, facts, tab }: ReferencePopoverProps) {
  return (
    <Popover
      label={doc.name}
      trigger={(open, toggle) => (
        <button
          type="button"
          className="reference-link"
          aria-expanded={open}
          title={`Show ${doc.name}`}
          onClick={toggle}
        >
          {shown}
        </button>
      )}
    >
      {(close) => (
        <div className="col reference-popover">
          <strong>{doc.name}</strong>
          {subtitle !== '' && <em className="muted">{subtitle}</em>}
          <dl className="reference-facts">
            {facts
              .filter(([, value]) => value !== '')
              .map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
          <Markdown text={doc.description} empty="No description." />
          <div className="row">
            <Button
              icon="book"
              label="Open in Compendium"
              variant="ghost"
              onClick={() => {
                close();
                useAppStore.getState().navigate({ page: 'compendium', tab, entryId: doc.id });
              }}
            />
          </div>
        </div>
      )}
    </Popover>
  );
}

/** A spell name that shows the library spell's level, school, casting facts and description. */
export function SpellLink({ id, name, children }: ReferenceLinkProps) {
  const spell = useLibraryStore((s) => findSpell(s.listings.spell, id, name));
  const shown = children ?? name;
  return spell ? (
    <ReferencePopover
      shown={shown}
      doc={spell}
      subtitle={spellSubtitle(spell)}
      facts={[
        ['Casting time', spell.castingTime],
        ['Range', spell.range],
        ['Components', spell.components],
        ['Duration', spell.duration],
      ]}
      tab="spells"
    />
  ) : (
    <>{shown}</>
  );
}

/** An item name that shows the library item's type, rarity, cost, weight and description. */
export function ItemLink({ id, name, children }: ReferenceLinkProps) {
  const item = useLibraryStore((s) => findItem(s.listings.item, id, name));
  const shown = children ?? name;
  return item ? (
    <ReferencePopover
      shown={shown}
      doc={item}
      subtitle={itemSubtitle(item)}
      facts={[
        ['Cost', item.cost],
        ['Weight', item.weight],
      ]}
      tab="items"
    />
  ) : (
    <>{shown}</>
  );
}
