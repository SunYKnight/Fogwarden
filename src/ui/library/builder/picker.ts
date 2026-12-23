import type { FacetKey, OptionInfo } from './elementInfo';

/**
 * List side of the builder's pickers: which rows a search and the facet filters leave, and which filter
 * values a list offers. Rows are options of a choice or items of the equipment catalogue.
 */

export interface PickerRow {
  id: string;
  name: string;
  source: string;
  /** Why the row cannot be picked; absent for available rows. */
  reason?: string;
}

export type FacetFilters = Partial<Record<FacetKey, string>>;

export const FACET_LABELS: Record<FacetKey, string> = {
  kind: 'All kinds',
  category: 'All categories',
  level: 'All levels',
  school: 'All schools',
  source: 'All books',
};

/**
 * Rows matching every word of `query` and every set filter. With a query, rows named exactly so come first,
 * then those whose name starts with it ("elf": Elf, Elf (Variant), Astral Elf).
 */
export function filterRows(
  rows: PickerRow[],
  info: (row: PickerRow) => OptionInfo,
  query: string,
  filters: FacetFilters,
): PickerRow[] {
  const words = query
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/\s+/)
    .filter((w) => w !== '');
  const typed = words.join(' ');
  const set = (Object.entries(filters) as [FacetKey, string][]).filter(([, value]) => value !== '');
  const rank = (row: PickerRow) => {
    const name = row.name.toLowerCase().replace(/[’‘]/g, "'");
    return name === typed ? 0 : name.startsWith(typed) ? 1 : 2;
  };
  const matching = rows.filter((row) => {
    const { haystack, facets } = info(row);
    return words.every((w) => haystack.includes(w)) && set.every(([key, value]) => facets[key] === value);
  });
  return typed === '' ? matching : matching.sort((a, b) => rank(a) - rank(b));
}

/** The values of `facet` among `rows` in reading order ("Level 2" before "Level 10"), without ''. */
export function facetValues(rows: PickerRow[], info: (row: PickerRow) => OptionInfo, facet: FacetKey): string[] {
  const values = new Set(rows.map((row) => info(row).facets[facet]));
  values.delete('');
  return [...values].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
