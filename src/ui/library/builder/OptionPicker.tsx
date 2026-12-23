import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AuroraIndex } from '@/core/import/aurora';
import { Markdown } from '../../components/Markdown';
import { Button, Icon } from '../../kit';
import { optionDetail, optionInfo, optionLabel, type FacetKey } from './elementInfo';
import { FACET_LABELS, facetValues, filterRows, type FacetFilters, type PickerRow } from './picker';

/** Rows rendered at once; long lists (every spell, every item) grow by this much on demand. */
const CHUNK = 150;
const PAGE = 8;

export interface OptionPickerProps {
  index: AuroraIndex;
  /** What is picked, for screen readers, e.g. "Ranger 2: Fighting Style". */
  label: string;
  rows: PickerRow[];
  /** Rows the build rules out, each with its reason; shown on demand. */
  blocked: PickerRow[];
  /** Picked ids, one entry per pick. */
  picked: string[];
  /** How many picks there are; Infinity for a catalogue. */
  capacity: number;
  /** A row may be picked more than once. */
  repeatable: boolean;
  facets: readonly FacetKey[];
  /** The pick button is the accent of the screen. */
  accent: boolean;
  pickLabel: string;
  /** Decides the requirements of single rules of an element against the build, for the detail pane. */
  met: (requirements: string) => boolean;
  onPick: (row: PickerRow) => void;
  /** Takes one pick of the row back; without it picks only go elsewhere (the equipment list). */
  onUnpick?: (row: PickerRow) => void;
  focusSearch: boolean;
}

function Detail({ index, row, met }: { index: AuroraIndex; row: PickerRow; met: OptionPickerProps['met'] }) {
  const detail = useMemo(() => optionDetail(index, row.id, met), [index, row.id, met]);
  return detail ? (
    <>
      {detail.facts.length > 0 && (
        <dl className="cb-facts">
          {detail.facts.map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {detail.grants.length > 0 && (
        <dl className="cb-facts cb-grants">
          {detail.grants.map((group) => (
            <div key={group.label}>
              <dt>{group.label}</dt>
              <dd>{group.items.join(', ')}</dd>
            </div>
          ))}
        </dl>
      )}
      <Markdown text={detail.markdown} empty="No description in the element files." />
    </>
  ) : (
    <p>{row.name}</p>
  );
}

/**
 * Searchable list of options with a detail pane: a click or the arrow keys show an option's description and
 * what it grants, Enter, a double click, the mark in front or the button picks it.
 */
export const OptionPicker = memo(function OptionPicker(props: OptionPickerProps) {
  const { index, rows, blocked, picked, capacity, repeatable, facets, onPick, onUnpick } = props;
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<FacetFilters>({});
  const [showBlocked, setShowBlocked] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [limit, setLimit] = useState(CHUNK);
  const search = useRef<HTMLInputElement>(null);
  // Read once: later renders must not pull the focus back into the search.
  const focusOnOpen = useRef(props.focusSearch);
  const domId = useId();

  const info = useMemo(() => (row: PickerRow) => optionInfo(index, row.id, row.name, row.source), [index]);
  const all = useMemo(() => {
    // A pick the build rules out by now stays in sight, so it can be taken back.
    const extra = showBlocked ? blocked : blocked.filter((row) => picked.includes(row.id));
    return extra.length === 0
      ? rows
      : [...rows, ...extra].sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
  }, [rows, blocked, picked, showBlocked]);
  const facetLists = useMemo(
    () => facets.map((facet) => ({ facet, values: facetValues(all, info, facet) })).filter((f) => f.values.length > 1),
    [all, facets, info],
  );
  const visible = useMemo(() => filterRows(all, info, query, filters), [all, info, query, filters]);
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const id of picked) {
      result.set(id, (result.get(id) ?? 0) + 1);
    }
    return result;
  }, [picked]);

  const current =
    visible.find((row) => row.id === highlight) ?? visible.find((row) => counts.has(row.id)) ?? visible[0] ?? null;
  const at = current ? visible.indexOf(current) : 0;
  const shown = visible.slice(0, limit);
  const single = capacity === 1;
  const full = picked.length >= capacity;
  const currentId = current?.id ?? null;

  useEffect(() => {
    if (focusOnOpen.current) {
      search.current?.focus({ preventScroll: true });
    }
  }, []);
  useEffect(() => {
    if (currentId !== null) {
      document.getElementById(`${domId}-${currentId}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [domId, currentId]);

  const pickable = (row: PickerRow) =>
    row.reason === undefined && (single || !full) && (repeatable || !counts.has(row.id));
  const removable = (row: PickerRow) => onUnpick !== undefined && counts.has(row.id);
  const pick = (row: PickerRow) => {
    if (pickable(row)) {
      onPick(row);
    }
  };
  const toggle = (row: PickerRow) => {
    if (pickable(row)) {
      onPick(row);
    } else if (removable(row)) {
      onUnpick?.(row);
    }
  };
  const move = (to: number) => {
    const target = visible[Math.max(0, Math.min(visible.length - 1, to))];
    if (target) {
      setHighlight(target.id);
      setLimit((value) => Math.max(value, visible.indexOf(target) + 1));
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const inList = event.currentTarget !== search.current;
    // Home and End move the caret while the search has the focus.
    const targets: Record<string, number> = {
      ArrowDown: at + 1,
      ArrowUp: at - 1,
      PageDown: at + PAGE,
      PageUp: at - PAGE,
      ...(inList ? { Home: 0, End: visible.length - 1 } : {}),
    };
    const to = targets[event.key];
    // A focused row button handles its own keys.
    const own = event.target === event.currentTarget && current !== null;
    if (to !== undefined) {
      event.preventDefault();
      move(to);
    } else if (own && event.key === 'Enter') {
      // Enter only ever picks: pressed twice it must not take the pick back.
      event.preventDefault();
      pick(current);
    } else if (own && inList && event.key === ' ') {
      event.preventDefault();
      toggle(current);
    }
  };
  const narrow = (change: () => void) => {
    change();
    setLimit(CHUNK);
  };

  const pickedCurrent = current !== null && counts.has(current.id);
  const currentName = current ? optionLabel(current.name) : '';
  const actionLabel = pickedCurrent && !repeatable ? `Remove ${currentName}` : `${props.pickLabel} ${currentName}`;
  return (
    <div className="cb-picker">
      <div className="cb-picker-tools row wrap">
        <label className="search-field">
          <Icon name="search" size={14} />
          <input
            ref={search}
            type="search"
            placeholder="Search…"
            aria-label={`Search ${props.label}`}
            value={query}
            onChange={(e) => narrow(() => setQuery(e.target.value))}
            onKeyDown={onKeyDown}
          />
        </label>
        {facetLists.map(({ facet, values }) => (
          <select
            key={facet}
            aria-label={FACET_LABELS[facet]}
            value={filters[facet] ?? ''}
            onChange={(e) => narrow(() => setFilters({ ...filters, [facet]: e.target.value }))}
          >
            <option value="">{FACET_LABELS[facet]}</option>
            {values.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        ))}
        {blocked.length > 0 && (
          <label className="row small cb-blocked-toggle">
            <input type="checkbox" checked={showBlocked} onChange={(e) => setShowBlocked(e.target.checked)} />
            Show unavailable ({blocked.length})
          </label>
        )}
        <span className="spacer" />
        <span className="muted small" aria-live="polite">
          {Number.isFinite(capacity) && !single ? `${picked.length} of ${capacity} picked · ` : ''}
          {visible.length === all.length ? `${all.length} to choose from` : `${visible.length} of ${all.length}`}
        </span>
      </div>
      <div className="cb-picker-panes">
        <ul
          className="cb-options"
          role="listbox"
          tabIndex={0}
          aria-label={props.label}
          aria-multiselectable={!single}
          aria-activedescendant={current ? `${domId}-${current.id}` : undefined}
          onKeyDown={onKeyDown}
        >
          {shown.map((row) => {
            const count = counts.get(row.id) ?? 0;
            const rowInfo = info(row);
            const name = optionLabel(row.name);
            const classes = [
              'cb-option',
              row === current ? 'selected' : '',
              count > 0 ? 'picked' : '',
              row.reason !== undefined ? 'blocked' : '',
            ];
            return (
              <li
                key={row.id}
                id={`${domId}-${row.id}`}
                role="option"
                aria-selected={count > 0}
                aria-disabled={row.reason !== undefined}
                className={classes.filter((c) => c !== '').join(' ')}
                onClick={() => setHighlight(row.id)}
                onDoubleClick={() => pick(row)}
              >
                <button
                  type="button"
                  className={single ? 'cb-mark cb-mark-single' : 'cb-mark'}
                  tabIndex={-1}
                  aria-label={count > 0 && !repeatable ? `Remove ${name}` : `${props.pickLabel} ${name}`}
                  disabled={!pickable(row) && !removable(row)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHighlight(row.id);
                    toggle(row);
                  }}
                >
                  {count > 0 && <Icon name="check" size={12} />}
                </button>
                <span className="cb-option-text">
                  <span className="cb-option-top">
                    <span className="cb-option-name">
                      {name}
                      {count > 1 || (count > 0 && repeatable) ? ` ×${count}` : ''}
                    </span>
                    <span className="cb-option-source" title={rowInfo.source}>
                      {rowInfo.source}
                    </span>
                  </span>
                  <span className="cb-option-short" title={row.reason ?? rowInfo.short}>
                    {row.reason ?? rowInfo.short}
                  </span>
                </span>
                {repeatable && count > 0 && onUnpick && (
                  <Button
                    icon="minus"
                    label={`Remove one ${name}`}
                    iconOnly
                    variant="ghost"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUnpick(row);
                    }}
                  />
                )}
              </li>
            );
          })}
          {visible.length > shown.length && (
            <li className="cb-options-more">
              <Button
                label={`Show ${Math.min(CHUNK, visible.length - shown.length)} more of ${visible.length}`}
                onClick={() => setLimit(limit + CHUNK)}
              />
            </li>
          )}
          {visible.length === 0 && <li className="cb-options-empty muted">Nothing matches the search and filters.</li>}
        </ul>
        <div className="cb-detail">
          {current ? (
            <>
              <div className="cb-detail-head">
                <div>
                  <h4>{currentName}</h4>
                  <span className="muted small">{info(current).source}</span>
                </div>
                <Button
                  icon={pickedCurrent && !repeatable ? 'close' : 'check'}
                  label={actionLabel}
                  variant={props.accent && pickable(current) ? 'primary' : 'default'}
                  disabled={!pickable(current) && !(removable(current) && !repeatable)}
                  onClick={() => toggle(current)}
                />
              </div>
              {current.reason !== undefined && <p className="hint-bar">{current.reason}</p>}
              {!single && full && !pickedCurrent && current.reason === undefined && (
                <p className="muted small">All {capacity} are picked; remove one to pick another.</p>
              )}
              <Detail index={index} row={current} met={props.met} />
            </>
          ) : (
            <p className="muted">Nothing to show.</p>
          )}
        </div>
      </div>
    </div>
  );
});
