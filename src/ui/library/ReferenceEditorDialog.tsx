import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { itemSubtitle } from '@/core/items';
import { nowIso } from '@/core/model';
import { spellSubtitle } from '@/core/spells';
import { MY_CONTENT } from '@/data/packs';
import type { LibraryDocs, LibraryEntry } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { packName, useLibraryStore } from '@/state/libraryStore';
import { Button, confirmDialog, Dialog } from '../kit';
import {
  attunementCondition,
  attunementOf,
  CASTING_TIMES,
  checkItem,
  checkSpell,
  classList,
  formatLevel,
  hasClass,
  isConcentration,
  ITEM_RARITIES,
  ITEM_TYPES,
  itemDraft,
  itemFacts,
  itemKind,
  itemOf,
  NEW_ITEM,
  NEW_SPELL,
  SPELL_CLASSES,
  SPELL_DURATIONS,
  SPELL_LEVELS,
  SPELL_RANGES,
  SPELL_SCHOOLS,
  spellDraft,
  spellFacts,
  spellOf,
  toggleClass,
  withConcentration,
  withKnown,
  type ItemDraft,
  type ReferenceKind,
  type SpellDraft,
} from './referenceForm';
import { ReferenceView } from './ReferenceView';

export interface ReferenceEditorProps<K extends ReferenceKind> {
  /** Entry to change; null writes a new one. A pack's entry is saved as the user's copy with the same id. */
  entry: LibraryEntry<K> | null;
  onClose: () => void;
  /** Called with the stored id once the library lists the entry. */
  onSaved: (id: string) => void;
}

interface FieldRowProps {
  label: string;
  /** Id of the control; the error line is `${htmlFor}-error`. */
  htmlFor: string;
  error?: string;
  children: ReactNode;
}

/** Label, control and, below the control, what is wrong with its value. */
function FieldRow({ label, htmlFor, error, children }: FieldRowProps) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error !== undefined && (
        <span id={`${htmlFor}-error`} className="error-text small field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

interface LineFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  /** Offered while typing; any other text stays allowed. */
  suggestions?: readonly string[];
  /** Controls beside the input, e.g. a checkbox on the same fact. */
  after?: ReactNode;
}

function LineField({ label, value, onChange, error, placeholder, suggestions, after }: LineFieldProps) {
  const id = useId();
  return (
    <FieldRow label={label} htmlFor={id} error={error}>
      <div className="row">
        <input
          id={id}
          type="text"
          className="grow"
          value={value}
          placeholder={placeholder}
          list={suggestions && `${id}-list`}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${id}-error`}
          onChange={(e) => onChange(e.target.value)}
        />
        {after}
      </div>
      {suggestions && (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </FieldRow>
  );
}

interface ChoiceFieldProps {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  format?: (value: string) => string;
  error?: string;
  after?: ReactNode;
}

function ChoiceField({ label, value, options, onChange, format, error, after }: ChoiceFieldProps) {
  const id = useId();
  return (
    <FieldRow label={label} htmlFor={id} error={error}>
      <div className="row">
        <select
          id={id}
          className="grow"
          value={value}
          aria-invalid={error !== undefined}
          aria-describedby={error === undefined ? undefined : `${id}-error`}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {format ? format(o) : o}
            </option>
          ))}
        </select>
        {after}
      </div>
    </FieldRow>
  );
}

function DescriptionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <FieldRow label="Description" htmlFor={id}>
      <textarea
        id={id}
        rows={12}
        value={value}
        placeholder={'Markdown: **bold**, *italic*, - lists, | tables |'}
        onChange={(e) => onChange(e.target.value)}
      />
    </FieldRow>
  );
}

interface ShellProps<K extends ReferenceKind> extends ReferenceEditorProps<K> {
  kind: K;
  /** The checked form as an entry; null while a field has a problem. */
  doc: LibraryDocs[K] | null;
  dirty: boolean;
  /** The entry as the Compendium will show it. */
  preview: ReactNode;
  /** The fields; `showErrors` once Save found problems, so a fresh form shows none. */
  children: (showErrors: boolean) => ReactNode;
}

/** Dialog around an editor's fields: live preview, pack hint, Save, and a question before changes are lost. */
function EditorShell<K extends ReferenceKind>(props: ShellProps<K>) {
  const { kind, entry, doc, dirty, preview, children, onClose, onSaved } = props;
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const refresh = useLibraryStore((s) => s.refresh);
  const packs = useLibraryStore((s) => s.packs);
  const [attempts, setAttempts] = useState(0);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const formId = useId();
  const shipped = entry !== null && entry.pack !== MY_CONTENT;

  // A refused save leads to the first field that is wrong.
  useEffect(() => {
    if (attempts > 0) {
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [attempts]);

  const close = async () => {
    const leave =
      !busy &&
      (!dirty ||
        (await confirmDialog({
          title: 'Discard changes',
          message: `Your unsaved changes to this ${kind} will be lost.`,
          confirmLabel: 'Discard',
          danger: true,
        })));
    if (leave) {
      onClose();
    }
  };

  const save = async () => {
    if (doc === null) {
      setAttempts((n) => n + 1);
    } else {
      setBusy(true);
      try {
        // Ids outlive renames, so a new one comes from the first saved name.
        const id = entry ? entry.ref.id : await repository.newLibraryId(kind, doc.name);
        const stored = await repository.save(kind, { ...doc, id, createdAt: entry ? doc.createdAt : nowIso() });
        await refresh(kind);
        const done = shipped ? 'Saved your copy of' : entry ? 'Saved' : 'Created';
        useAppStore.getState().notify(`${done} "${stored.name}"`);
        onSaved(stored.id);
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <Dialog
      title={entry ? `Edit ${kind}` : `New ${kind}`}
      width={980}
      onClose={() => {
        close().catch(reportError);
      }}
      footer={
        <>
          <Button
            label="Cancel"
            disabled={busy}
            onClick={() => {
              close().catch(reportError);
            }}
          />
          <Button
            icon="check"
            label={shipped ? 'Save your copy' : 'Save'}
            variant="primary"
            type="submit"
            form={formId}
            // Nothing to save while untouched; a new one shows what is missing.
            disabled={busy || (entry !== null && !dirty)}
          />
        </>
      }
    >
      <div className="reference-editor">
        <form
          id={formId}
          ref={form}
          className="reference-editor-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save().catch(reportError);
          }}
        >
          {shipped && (
            <p className="hint-bar">
              From the pack &quot;{packName(packs, entry.pack)}&quot;: saving creates your copy, which you can revert.
            </p>
          )}
          {children(attempts > 0)}
        </form>
        <div className="reference-editor-preview">
          <span className="muted small">Preview</span>
          {preview}
        </div>
      </div>
    </Dialog>
  );
}

/** Whether two forms hold the same values; drafts are copies of each other, so their keys are in one order. */
function sameValues(a: object, b: object): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** New item, or changes to one: fields left, the entry as the Compendium shows it right. */
export function ItemEditorDialog({ entry, onClose, onSaved }: ReferenceEditorProps<'item'>) {
  const listing = useLibraryStore((s) => s.listings.item);
  const [initial] = useState(() => (entry ? itemDraft(entry.doc) : NEW_ITEM));
  const [draft, setDraft] = useState(initial);
  const attuneId = useId();
  const checked = useMemo(() => checkItem(draft), [draft]);
  const options = useMemo(() => {
    const docs = listing.entries.map((e) => e.doc);
    return {
      types: withKnown(ITEM_TYPES, docs.map(itemKind)),
      // The entry's own rarity too, should the library no longer list it.
      rarities: ['', ...withKnown(ITEM_RARITIES, [...docs.map((d) => d.rarity), initial.rarity])],
      sources: withKnown(
        [NEW_ITEM.source],
        docs.map((d) => d.source),
      ),
    };
  }, [listing, initial]);
  const set = (change: Partial<ItemDraft>) => setDraft((d) => ({ ...d, ...change }));
  const attuned = draft.attunement !== '';
  const condition = attunementCondition(draft.attunement);

  return (
    <EditorShell
      kind="item"
      entry={entry}
      doc={checked.fields && itemOf(checked.fields, entry?.doc ?? null)}
      dirty={!sameValues(draft, initial)}
      onClose={onClose}
      onSaved={onSaved}
      preview={
        <ReferenceView
          name={draft.name.trim() || 'Unnamed item'}
          subtitle={itemSubtitle(draft)}
          facts={itemFacts(draft)}
          description={draft.description}
        />
      }
    >
      {(showErrors) => {
        const errors: typeof checked.errors = showErrors ? checked.errors : {};
        return (
          <>
            <LineField label="Name" value={draft.name} error={errors.name} onChange={(name) => set({ name })} />
            <LineField
              label="Type"
              value={draft.type}
              error={errors.type}
              placeholder="Weapon (longsword), Wondrous Item …"
              suggestions={options.types}
              onChange={(type) => set({ type })}
            />
            <ChoiceField
              label="Rarity"
              value={draft.rarity}
              options={options.rarities}
              format={(rarity) => (rarity === '' ? 'Mundane (no rarity)' : rarity)}
              error={errors.rarity}
              onChange={(rarity) => set({ rarity })}
            />
            <FieldRow label="Attunement" htmlFor={attuneId} error={errors.attunement}>
              <div className="row">
                <input
                  id={attuneId}
                  type="checkbox"
                  title="Requires attunement"
                  checked={attuned}
                  onChange={(e) => set({ attunement: attunementOf(e.target.checked, condition) })}
                />
                <input
                  type="text"
                  className="grow"
                  aria-label="Attunement condition"
                  placeholder={attuned ? 'By whom? e.g. by a spellcaster (optional)' : 'Not required'}
                  disabled={!attuned}
                  value={condition}
                  onChange={(e) => set({ attunement: attunementOf(true, e.target.value) })}
                />
              </div>
            </FieldRow>
            <LineField
              label="Cost"
              value={draft.cost}
              error={errors.cost}
              placeholder="50 gp"
              onChange={(cost) => set({ cost })}
            />
            <LineField
              label="Weight"
              value={draft.weight}
              error={errors.weight}
              placeholder="3 lb."
              onChange={(weight) => set({ weight })}
            />
            <LineField
              label="Source"
              value={draft.source}
              error={errors.source}
              suggestions={options.sources}
              onChange={(source) => set({ source })}
            />
            <DescriptionField value={draft.description} onChange={(description) => set({ description })} />
          </>
        );
      }}
    </EditorShell>
  );
}

/** New spell, or changes to one: fields left, the entry as the Compendium shows it right. */
export function SpellEditorDialog({ entry, onClose, onSaved }: ReferenceEditorProps<'spell'>) {
  const listing = useLibraryStore((s) => s.listings.spell);
  const [initial] = useState(() => (entry ? spellDraft(entry.doc) : NEW_SPELL));
  const [draft, setDraft] = useState(initial);
  const classesId = useId();
  const checked = useMemo(() => checkSpell(draft), [draft]);
  const options = useMemo(() => {
    const docs = listing.entries.map((e) => e.doc);
    return {
      // The entry's own school too, should the library no longer list it.
      schools: ['', ...withKnown(SPELL_SCHOOLS, [...docs.map((d) => d.school), initial.school])],
      sources: withKnown(
        [NEW_SPELL.source],
        docs.map((d) => d.source),
      ),
    };
  }, [listing, initial]);
  const set = (change: Partial<SpellDraft>) => setDraft((d) => ({ ...d, ...change }));
  const shown = { ...draft, classes: classList(draft.classes) };

  return (
    <EditorShell
      kind="spell"
      entry={entry}
      doc={checked.fields && spellOf(checked.fields, entry?.doc ?? null)}
      dirty={!sameValues(draft, initial)}
      onClose={onClose}
      onSaved={onSaved}
      preview={
        <ReferenceView
          name={draft.name.trim() || 'Unnamed spell'}
          subtitle={spellSubtitle(shown).trim()}
          facts={spellFacts(shown)}
          description={draft.description}
        />
      }
    >
      {(showErrors) => {
        const errors: typeof checked.errors = showErrors ? checked.errors : {};
        return (
          <>
            <LineField label="Name" value={draft.name} error={errors.name} onChange={(name) => set({ name })} />
            <ChoiceField
              label="Level"
              value={String(draft.level)}
              options={SPELL_LEVELS.map(String)}
              format={formatLevel}
              error={errors.level}
              onChange={(level) => set({ level: Number(level) })}
              after={
                <label className="row">
                  <input type="checkbox" checked={draft.ritual} onChange={(e) => set({ ritual: e.target.checked })} />
                  Ritual
                </label>
              }
            />
            <ChoiceField
              label="School"
              value={draft.school}
              options={options.schools}
              format={(school) => (school === '' ? 'Choose a school…' : school)}
              error={errors.school}
              onChange={(school) => set({ school })}
            />
            <LineField
              label="Casting time"
              value={draft.castingTime}
              error={errors.castingTime}
              suggestions={CASTING_TIMES}
              onChange={(castingTime) => set({ castingTime })}
            />
            <LineField
              label="Range"
              value={draft.range}
              error={errors.range}
              placeholder="60 feet, Self (15-foot cone) …"
              suggestions={SPELL_RANGES}
              onChange={(range) => set({ range })}
            />
            <LineField
              label="Components"
              value={draft.components}
              error={errors.components}
              placeholder="V, S, M (a pinch of salt)"
              onChange={(components) => set({ components })}
            />
            <LineField
              label="Duration"
              value={draft.duration}
              error={errors.duration}
              suggestions={SPELL_DURATIONS}
              onChange={(duration) => set({ duration })}
              after={
                <label className="row">
                  <input
                    type="checkbox"
                    checked={isConcentration(draft.duration)}
                    onChange={(e) => set({ duration: withConcentration(draft.duration, e.target.checked) })}
                  />
                  Concentration
                </label>
              }
            />
            <FieldRow label="Classes" htmlFor={classesId} error={errors.classes}>
              <div className="col">
                <input
                  id={classesId}
                  type="text"
                  value={draft.classes}
                  placeholder="Wizard, Sorcerer"
                  aria-invalid={errors.classes !== undefined}
                  aria-describedby={errors.classes === undefined ? undefined : `${classesId}-error`}
                  onChange={(e) => set({ classes: e.target.value })}
                />
                <div className="row wrap reference-editor-classes" role="group" aria-label="Classes of the rules">
                  {SPELL_CLASSES.map((c) => (
                    <label key={c} className="row">
                      <input
                        type="checkbox"
                        checked={hasClass(draft.classes, c)}
                        onChange={() => set({ classes: toggleClass(draft.classes, c) })}
                      />
                      {c}
                    </label>
                  ))}
                </div>
              </div>
            </FieldRow>
            <LineField
              label="Source"
              value={draft.source}
              error={errors.source}
              suggestions={options.sources}
              onChange={(source) => set({ source })}
            />
            <DescriptionField value={draft.description} onChange={(description) => set({ description })} />
          </>
        );
      }}
    </EditorShell>
  );
}
