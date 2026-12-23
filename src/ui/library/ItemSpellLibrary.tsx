import { isTauri } from '@tauri-apps/api/core';
import { useEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from 'react';
import { create } from 'zustand';
import { itemSubtitle } from '@/core/items';
import { nowIso } from '@/core/model';
import { spellSubtitle } from '@/core/spells';
import { MY_CONTENT } from '@/data/packs';
import type { LibraryDocs, LibraryEntry } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { packName, useLibraryStore } from '@/state/libraryStore';
import { Button, confirmDialog, EmptyState, openContextMenu, type IconName, type MenuItem } from '../kit';
import { openAuroraImport, openDndApiImport } from './compendiumUi';
import { FilterRow, FilterSelect, type FilterChip } from './FilterRow';
import { OriginBadge } from './OriginBadge';
import { ItemEditorDialog, SpellEditorDialog, type ReferenceEditorProps } from './ReferenceEditorDialog';
import { formatLevel, itemFacts, itemKind, SPELL_LEVELS, spellFacts, type ReferenceKind } from './referenceForm';
import { ReferenceView } from './ReferenceView';
import { SplitButton } from './SplitButton';
import { activateOnKey } from './listRow';

/** Rows rendered at once; more need a narrower search, so typing stays quick with thousands of entries. */
const MAX_ROWS = 300;
const MUNDANE = '(mundane)';

/** Sorted unique non-blank values, for filter options and list keys. */
export function distinct(values: string[]): string[] {
  return [...new Set(values.filter((v) => v !== ''))].sort((a, b) => a.localeCompare(b));
}

const AURORA_TITLE = isTauri() ? undefined : 'Needs the desktop app';

interface ReferenceUiState {
  /** What the editor dialog is open on; `id` null writes a new entry. */
  editing: { kind: ReferenceKind; id: string | null } | null;
}

// The header action opens the editor; the tab's list renders it and selects
// what it saved.
const useReferenceUi = create<ReferenceUiState>(() => ({ editing: null }));

function openEditor(kind: ReferenceKind, id: string | null): void {
  useReferenceUi.setState({ editing: { kind, id } });
}

function closeEditor(): void {
  useReferenceUi.setState({ editing: null });
}

/** Compendium header actions of the Items and Spells tabs: write an entry, or import the books' ones. */
function ReferenceActions({ kind }: { kind: ReferenceKind }) {
  const navigate = useAppStore((s) => s.navigate);
  return (
    <>
      <Button icon="plus" label={`New ${kind}`} variant="primary" onClick={() => openEditor(kind, null)} />
      <SplitButton
        icon="download"
        label="Import from the D&D 5e API…"
        onClick={openDndApiImport}
        menuLabel="More ways to add content"
        items={[
          { label: 'Import from Aurora Builder…', icon: 'upload', disabled: !isTauri(), run: openAuroraImport },
          {
            label: 'Manage content packs…',
            icon: 'package',
            run: () => navigate({ page: 'settings', section: 'content' }),
          },
        ]}
      />
    </>
  );
}

export function ItemActions() {
  return <ReferenceActions kind="item" />;
}

export function SpellActions() {
  return <ReferenceActions kind="spell" />;
}

/** Duplicate, delete or revert, and the row menu of library items and spells; `select` shows a new duplicate. */
function useReferenceActions<K extends ReferenceKind>(kind: K, select: (id: string) => void) {
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const refresh = useLibraryStore((s) => s.refresh);

  const duplicate = async (doc: LibraryDocs[K]) => {
    const at = nowIso();
    const name = `${doc.name} copy`;
    const id = await repository.newLibraryId(kind, name);
    const stored = await repository.save(kind, { ...doc, id, name, createdAt: at, updatedAt: at });
    await refresh(kind);
    select(stored.id);
    useAppStore.getState().notify(`Created "${stored.name}"`);
  };

  /** Deletes a My content entry or reverts the user's copy of a pack entry, after asking. */
  const remove = async ({ ref, doc, overrides }: LibraryEntry<K>) => {
    const original = overrides[0] && packName(useLibraryStore.getState().packs, overrides[0]);
    const ok = await confirmDialog(
      original
        ? {
            title: 'Revert to pack version',
            message: `Your copy of "${doc.name}" is deleted and the version from "${original}" comes back.`,
            confirmLabel: 'Revert',
            danger: true,
          }
        : {
            title: `Delete ${kind}`,
            message: `"${doc.name}" is removed from your compendium.`,
            confirmLabel: `Delete ${kind}`,
            danger: true,
          },
    );
    if (ok) {
      await repository.remove(kind, ref.id);
      await refresh(kind);
    }
  };

  const menuItems = (entry: LibraryEntry<K>): MenuItem[] => [
    { label: 'Edit', icon: 'edit', run: () => openEditor(kind, entry.ref.id) },
    { label: 'Duplicate', icon: 'copy', run: () => duplicate(entry.doc).catch(reportError) },
    {
      label: entry.overrides.length > 0 ? 'Revert to pack version' : 'Delete',
      icon: entry.overrides.length > 0 ? 'undo' : 'trash',
      danger: true,
      disabled: entry.pack !== MY_CONTENT,
      run: () => remove(entry).catch(reportError),
    },
  ];

  return { duplicate, remove, menuItems };
}

/** Chip for a select filter that is set; `clear` resets it to "any". */
function selectChip(value: string, label: string, clear: () => void): FilterChip[] {
  return value === '' ? [] : [{ label, clear }];
}

interface SplitProps<K extends ReferenceKind> {
  /** Also the noun of the texts: "item", "spell". */
  kind: K;
  icon: IconName;
  /** Every entry of the tab; the selection stays readable while filters hide its row. */
  listed: LibraryEntry<K>[];
  /** `listed` after search and filters. */
  entries: LibraryEntry<K>[];
  search: { label: string; value: string; onChange: (text: string) => void };
  chips: FilterChip[];
  /** Fields of the Filters popover. */
  filters: ReactNode;
  reset: () => void;
  describe: (doc: LibraryDocs[K]) => string;
  facts: (doc: LibraryDocs[K]) => [string, string][];
  /** Dialog that writes a new entry or changes one. */
  Editor: ComponentType<ReferenceEditorProps<K>>;
  /** Entry selected and scrolled to on mount. */
  initialId?: string;
}

/** List left (filters, rows), preview right (actions, name, subtitle, facts, description). */
function ReferenceSplit<K extends ReferenceKind>(props: SplitProps<K>) {
  const { kind, icon, listed, entries, search, chips, filters, reset, describe, facts, Editor, initialId } = props;
  const reportError = useAppStore((s) => s.reportError);
  const [selectedId, setSelectedId] = useState<string | null>(initialId ?? null);
  const actions = useReferenceActions(kind, setSelectedId);
  const editing = useReferenceUi((s) => (s.editing?.kind === kind ? s.editing : null));
  const list = useRef<HTMLDivElement>(null);
  // On mount, and when a save, rename or duplicate moved the selected row.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, listed]);
  // An editor left open must not come back with the tab.
  useEffect(() => closeEditor, []);
  const total = listed.length;
  const selected = listed.find((e) => e.ref.id === selectedId);
  const edited = listed.find((e) => e.ref.id === editing?.id);

  const showMenu = (e: MouseEvent, entry: LibraryEntry<K>) => {
    e.preventDefault();
    setSelectedId(entry.ref.id);
    openContextMenu(e.clientX, e.clientY, actions.menuItems(entry));
  };

  return (
    <div className="compendium-split">
      <div className="compendium-list">
        <FilterRow search={search} chips={chips} reset={reset}>
          {filters}
        </FilterRow>
        <span className="muted">
          {entries.length} of {total}
          {entries.length > MAX_ROWS && `, showing ${MAX_ROWS}: refine the search`}
        </span>
        <div className="list" role="listbox" aria-label={`${kind}s`} ref={list}>
          {entries.slice(0, MAX_ROWS).map((entry) => (
            <div
              key={entry.ref.id}
              role="option"
              tabIndex={0}
              aria-selected={entry.ref.id === selectedId}
              className={entry.ref.id === selectedId ? 'list-item selected' : 'list-item'}
              onClick={() => setSelectedId(entry.ref.id)}
              onDoubleClick={() => openEditor(kind, entry.ref.id)}
              onKeyDown={activateOnKey(() => setSelectedId(entry.ref.id))}
              onContextMenu={(e) => showMenu(e, entry)}
            >
              <span className="row-name">{entry.doc.name}</span>
              <span className="muted row-detail" title={describe(entry.doc)}>
                {describe(entry.doc)}
              </span>
              <span className="muted row-source" title={entry.doc.source}>
                {entry.doc.source || 'No source'}
              </span>
            </div>
          ))}
        </div>
        {entries.length === 0 && (
          <EmptyState
            icon={icon}
            title={total === 0 ? `No ${kind}s yet.` : `No ${kind}s match the filters.`}
            action={
              total === 0 ? (
                <>
                  <Button icon="plus" label={`New ${kind}`} onClick={() => openEditor(kind, null)} />
                  <Button icon="download" label="Import from the D&D 5e API…" onClick={openDndApiImport} />
                  <Button
                    icon="upload"
                    label="Import from Aurora Builder…"
                    disabled={!isTauri()}
                    title={AURORA_TITLE}
                    onClick={openAuroraImport}
                  />
                </>
              ) : (
                <Button label="Reset filters" onClick={reset} />
              )
            }
          >
            {total === 0 && `Write your own, or import the SRD ${kind}s from the D&D 5e API.`}
          </EmptyState>
        )}
      </div>
      <div className="creature-preview">
        {selected ? (
          <div className="col" key={selected.ref.id}>
            <div className="row">
              <OriginBadge entry={selected} />
              <div className="spacer" />
              <Button icon="edit" label="Edit" onClick={() => openEditor(kind, selected.ref.id)} />
              <Button
                icon="copy"
                label="Duplicate"
                onClick={() => actions.duplicate(selected.doc).catch(reportError)}
              />
              {selected.pack === MY_CONTENT && (
                <Button
                  icon={selected.overrides.length > 0 ? 'undo' : 'trash'}
                  label={selected.overrides.length > 0 ? 'Revert' : 'Delete'}
                  variant="danger"
                  onClick={() => actions.remove(selected).catch(reportError)}
                />
              )}
            </div>
            <ReferenceView
              name={selected.doc.name}
              subtitle={describe(selected.doc)}
              facts={facts(selected.doc)}
              description={selected.doc.description}
            />
          </div>
        ) : (
          <EmptyState icon={icon} title={`Select a ${kind} to read it.`} />
        )}
      </div>
      {editing && (editing.id === null || edited) && (
        <Editor
          entry={edited ?? null}
          onClose={closeEditor}
          onSaved={(id) => {
            setSelectedId(id);
            closeEditor();
          }}
        />
      )}
    </div>
  );
}

const NO_ITEM_FILTER = { text: '', type: '', rarity: '', source: '' };
const formatRarity = (r: string) => (r === MUNDANE ? 'Mundane' : r);

/** Compendium tab Items: mundane and magic items with search, type and rarity filters. */
export function ItemLibrary({ entryId }: { entryId?: string }) {
  const listing = useLibraryStore((s) => s.listings.item);
  const [filter, setFilter] = useState(NO_ITEM_FILTER);
  const entries = useMemo(() => {
    const needle = filter.text.toLowerCase();
    return listing.listed.filter(
      ({ doc }) =>
        doc.name.toLowerCase().includes(needle) &&
        (filter.type === '' || itemKind(doc) === filter.type) &&
        (filter.rarity === '' || (doc.rarity || MUNDANE) === filter.rarity) &&
        (filter.source === '' || doc.source === filter.source),
    );
  }, [listing, filter]);
  const options = useMemo(() => {
    const docs = listing.listed.map((e) => e.doc);
    return {
      types: distinct(docs.map(itemKind)),
      rarities: [MUNDANE, ...distinct(docs.map((d) => d.rarity))],
      sources: distinct(docs.map((d) => d.source)),
    };
  }, [listing]);
  return (
    <ReferenceSplit<'item'>
      icon="shield"
      kind="item"
      listed={listing.listed}
      Editor={ItemEditorDialog}
      initialId={entryId}
      entries={entries}
      search={{ label: 'Search items', value: filter.text, onChange: (text) => setFilter({ ...filter, text }) }}
      chips={[
        ...selectChip(filter.type, `Type: ${filter.type}`, () => setFilter({ ...filter, type: '' })),
        ...selectChip(filter.rarity, `Rarity: ${formatRarity(filter.rarity)}`, () =>
          setFilter({ ...filter, rarity: '' }),
        ),
        ...selectChip(filter.source, `Source: ${filter.source}`, () => setFilter({ ...filter, source: '' })),
      ]}
      reset={() => setFilter(NO_ITEM_FILTER)}
      describe={itemSubtitle}
      facts={itemFacts}
      filters={
        <>
          <FilterSelect
            label="Type"
            all="All types"
            value={filter.type}
            options={options.types}
            onChange={(type) => setFilter({ ...filter, type })}
          />
          <FilterSelect
            label="Rarity"
            all="All rarities"
            value={filter.rarity}
            options={options.rarities}
            format={formatRarity}
            onChange={(rarity) => setFilter({ ...filter, rarity })}
          />
          <FilterSelect
            label="Source"
            all="All sources"
            value={filter.source}
            options={options.sources}
            onChange={(source) => setFilter({ ...filter, source })}
          />
        </>
      }
    />
  );
}

const NO_SPELL_FILTER = { text: '', level: '', school: '', className: '', source: '' };

/** Compendium tab Spells: search with level, school and class filters. */
export function SpellLibrary({ entryId }: { entryId?: string }) {
  const listing = useLibraryStore((s) => s.listings.spell);
  const [filter, setFilter] = useState(NO_SPELL_FILTER);
  const entries = useMemo(() => {
    const needle = filter.text.toLowerCase();
    return listing.listed.filter(
      ({ doc }) =>
        doc.name.toLowerCase().includes(needle) &&
        (filter.level === '' || String(doc.level) === filter.level) &&
        (filter.school === '' || doc.school === filter.school) &&
        (filter.className === '' || doc.classes.includes(filter.className)) &&
        (filter.source === '' || doc.source === filter.source),
    );
  }, [listing, filter]);
  const options = useMemo(() => {
    const docs = listing.listed.map((e) => e.doc);
    return {
      schools: distinct(docs.map((d) => d.school)),
      classes: distinct(docs.flatMap((d) => d.classes)),
      sources: distinct(docs.map((d) => d.source)),
    };
  }, [listing]);
  return (
    <ReferenceSplit<'spell'>
      icon="book"
      kind="spell"
      listed={listing.listed}
      Editor={SpellEditorDialog}
      initialId={entryId}
      entries={entries}
      search={{ label: 'Search spells', value: filter.text, onChange: (text) => setFilter({ ...filter, text }) }}
      chips={[
        ...selectChip(filter.level, formatLevel(filter.level), () => setFilter({ ...filter, level: '' })),
        ...selectChip(filter.school, `School: ${filter.school}`, () => setFilter({ ...filter, school: '' })),
        ...selectChip(filter.className, `Class: ${filter.className}`, () => setFilter({ ...filter, className: '' })),
        ...selectChip(filter.source, `Source: ${filter.source}`, () => setFilter({ ...filter, source: '' })),
      ]}
      reset={() => setFilter(NO_SPELL_FILTER)}
      describe={spellSubtitle}
      facts={spellFacts}
      filters={
        <>
          <FilterSelect
            label="Level"
            all="All levels"
            value={filter.level}
            options={SPELL_LEVELS.map(String)}
            format={formatLevel}
            onChange={(level) => setFilter({ ...filter, level })}
          />
          <FilterSelect
            label="School"
            all="All schools"
            value={filter.school}
            options={options.schools}
            onChange={(school) => setFilter({ ...filter, school })}
          />
          <FilterSelect
            label="Class"
            all="All classes"
            value={filter.className}
            options={options.classes}
            onChange={(className) => setFilter({ ...filter, className })}
          />
          <FilterSelect
            label="Source"
            all="All sources"
            value={filter.source}
            options={options.sources}
            onChange={(source) => setFilter({ ...filter, source })}
          />
        </>
      }
    />
  );
}
