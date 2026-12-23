import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Encounter } from '@/core/model';
import { CampaignFiles, type CampaignDoc, type CampaignDocKind } from '@/data/campaignFiles';
import type { LoadProblem } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { inCampaignQueue, onCampaignDocsChanged, queueCampaignWrite } from '@/state/campaignDocs';
import { registerPendingWrite, trackWrites } from '@/state/pendingWrites';
import { Field } from '../components/fields';
import { Markdown } from '../components/Markdown';
import { Button, Dialog } from '../kit';
import { serialQueue } from '../library/serialQueue';

const SAVE_MS = 800;
// Counts note commits as pending past the editor that started them.
const track = trackWrites();

export interface CampaignTabProps {
  campaignId: string;
  /** The campaign's encounters, newest first, for links. */
  encounters: Encounter[];
}

/** Asks for a name; used for new and renamed campaigns, people, places and quests. */
export function NameDialog(props: {
  title: string;
  initial: string;
  confirmLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const { title, initial, confirmLabel, onSubmit, onClose } = props;
  const reportError = useAppStore((s) => s.reportError);
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const valid = name.trim() !== '' && !busy;
  const submit = () => {
    setBusy(true);
    onSubmit(name.trim()).then(onClose, (error: unknown) => {
      setBusy(false);
      reportError(error);
    });
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <Button label={confirmLabel} variant="primary" disabled={!valid} onClick={submit} />
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) submit();
        }}
      >
        <Field label="Name" htmlFor={id}>
          <input id={id} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

/** Files of the campaign that could not be read, so broken files never disappear silently. */
export function Problems({ problems }: { problems: LoadProblem[] }) {
  return problems.map((p) => (
    <div key={p.path} className="error-text">
      {p.path}: {p.message}
    </div>
  ));
}

/**
 * One campaign folder's documents of a kind. Every change reads the file it changes when its turn comes, so what
 * the journal recorder or another DM device wrote since stays; the list follows changes made elsewhere.
 */
export function useCampaignDocs<T extends CampaignDoc>(campaignId: string, kind: CampaignDocKind<T>) {
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const files = useMemo(() => new CampaignFiles(repository.storage, campaignId), [repository, campaignId]);
  const [listing, setListing] = useState<{ docs: T[]; problems: LoadProblem[] } | null>(null);

  useEffect(() => {
    let shown = true;
    const load = () => {
      inCampaignQueue(() => files.list(kind)).then((loaded) => {
        if (shown) setListing(loaded);
      }, reportError);
    };
    load();
    const stop = onCampaignDocsChanged(load);
    return () => {
      shown = false;
      stop();
    };
  }, [files, kind, reportError]);

  /** Queues `write` and shows the document it stored. */
  const add = useCallback(
    (write: () => Promise<T>) =>
      queueCampaignWrite(async () => {
        const saved = await write();
        setListing((l) => l && { ...l, docs: [...l.docs.filter((d) => d.id !== saved.id), saved] });
        return saved;
      }),
    [],
  );
  /** Queues `write` with the document as its file holds it then. */
  const edit = useCallback(
    (id: string, write: (doc: T) => Promise<T>) =>
      add(async () => {
        if (!(await files.exists(kind, id))) throw new Error('This entry was deleted in the meantime.');
        return write(await files.load(kind, id));
      }),
    [add, files, kind],
  );
  const update = useCallback(
    (id: string, change: Partial<T> | ((doc: T) => Partial<T>)) =>
      edit(id, (doc) => files.save(kind, { ...doc, ...(typeof change === 'function' ? change(doc) : change) })),
    [edit, files, kind],
  );
  const remove = useCallback(
    (id: string) =>
      queueCampaignWrite(async () => {
        await files.remove(kind, id);
        setListing((l) => l && { ...l, docs: l.docs.filter((d) => d.id !== id) });
      }),
    [files, kind],
  );
  return { files, docs: listing?.docs ?? null, problems: listing?.problems ?? [], add, edit, update, remove };
}

interface NotesEditorProps {
  value: string;
  label: string;
  placeholder: string;
  /** Stores `text`; `base` is the stored text it was written from, for merging what others added since. */
  onCommit: (text: string, base: string) => Promise<unknown>;
}

/**
 * Markdown notes with a Write/Preview switch; saves 800 ms after typing stops, on blur and when it closes. A
 * `value` changed from outside (undo, the journal recorder) replaces the text once nothing in it is unsaved.
 * Mount it with a `key` per document so a switch never saves into the wrong file.
 */
export function NotesEditor({ value, label, placeholder, onCommit }: NotesEditorProps) {
  const reportError = useAppStore((s) => s.reportError);
  const [draft, setDraft] = useState(value);
  const [preview, setPreview] = useState(value.trim() !== '');
  // Text of the last commit, and text known to be stored: a commit under way
  // or failed is not, and merging against it would drop its lines.
  const [committed, setCommitted] = useState(value);
  const [stored, setStored] = useState(value);
  const [seen, setSeen] = useState(value);
  const [saving, setSaving] = useState(0);
  const [queue] = useState(serialQueue);
  const latest = useRef({ draft, committed, stored, onCommit });
  const unsaved = draft !== committed || saving > 0;
  if (value !== seen && (!unsaved || value === stored)) {
    // The own last commit coming back leaves what was typed since alone.
    setSeen(value);
    if (!unsaved) {
      setDraft(value);
      setCommitted(value);
      setStored(value);
    }
  }
  useEffect(() => {
    latest.current = { draft, committed, stored, onCommit };
  });

  /** Commits the draft unless that is done; rejects when storing it fails. */
  const commit = useCallback(async (): Promise<void> => {
    const { draft: text, committed: before, onCommit: store } = latest.current;
    if (text !== before) {
      latest.current.committed = text;
      setCommitted(text);
      setSaving((n) => n + 1);
      try {
        await track(
          queue(async () => {
            await store(text, latest.current.stored);
            latest.current.stored = text;
            setStored(text);
          }),
        );
      } catch (error) {
        // Unsaved again, so the next blur or keystroke retries the write.
        if (latest.current.committed === text) {
          latest.current.committed = latest.current.stored;
          setCommitted(latest.current.stored);
        }
        throw error;
      } finally {
        setSaving((n) => n - 1);
      }
    }
  }, [queue]);
  const flush = useCallback(() => void commit().catch(reportError), [commit, reportError]);

  useEffect(() => {
    const timer = window.setTimeout(flush, SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [draft, flush]);
  useEffect(() => flush, [flush]);
  useEffect(
    () =>
      registerPendingWrite({
        pending: () => latest.current.draft !== latest.current.committed,
        flush: commit,
      }),
    [commit],
  );

  return (
    <div className="notes-editor">
      <div className="row">
        <div className="kit-tabs" role="tablist" aria-label={`${label} view`}>
          <button
            type="button"
            role="tab"
            aria-selected={!preview}
            className={preview ? 'kit-tab' : 'kit-tab active'}
            onClick={() => setPreview(false)}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={preview}
            className={preview ? 'kit-tab active' : 'kit-tab'}
            onClick={() => {
              flush();
              setPreview(true);
            }}
          >
            Preview
          </button>
        </div>
        <div className="spacer" />
        <span className="muted">{unsaved ? 'Saving…' : 'Saved'}</span>
      </div>
      {preview ? (
        <div className="notes-preview" onDoubleClick={() => setPreview(false)} title="Double-click to edit">
          <Markdown text={draft} empty={placeholder} />
        </div>
      ) : (
        <textarea
          className="notes-text"
          aria-label={label}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={flush}
        />
      )}
    </div>
  );
}

interface EncounterLinksProps {
  /** Linked encounter ids, in order. */
  linked: string[];
  encounters: Encounter[];
  onChange: (ids: string[]) => void;
  /** Encounters found without a link (e.g. by name mention), shown without a remove button. */
  mentioned?: string[];
}

/** Chips of linked encounters (Play, unlink) and a picker to link one more. */
export function EncounterLinks({ linked, encounters, onChange, mentioned = [] }: EncounterLinksProps) {
  const reportError = useAppStore((s) => s.reportError);
  const unlinked = encounters.filter((e) => !linked.includes(e.id) && !mentioned.includes(e.id));
  const play = (encounter: Encounter) =>
    useAppStore
      .getState()
      .openEncounter({ campaignId: encounter.campaignId, encounterId: encounter.id })
      .catch(reportError);
  const chip = (id: string, removable: boolean) => {
    const encounter = encounters.find((e) => e.id === id);
    return (
      <span key={id} className="link-chip" title={removable ? undefined : 'Mentioned by name'}>
        <span>{encounter?.name ?? `${id} (deleted)`}</span>
        {encounter && <Button icon="play" label={`Play ${encounter.name}`} iconOnly onClick={() => play(encounter)} />}
        {removable && (
          <Button
            icon="close"
            label="Unlink"
            iconOnly
            variant="ghost"
            onClick={() => onChange(linked.filter((l) => l !== id))}
          />
        )}
      </span>
    );
  };
  return (
    <div className="link-chips">
      {linked.map((id) => chip(id, true))}
      {mentioned.filter((id) => !linked.includes(id)).map((id) => chip(id, false))}
      {unlinked.length > 0 && (
        <select
          aria-label="Link an encounter"
          value=""
          onChange={(e) => e.target.value !== '' && onChange([...linked, e.target.value])}
        >
          <option value="">Link encounter…</option>
          {unlinked.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}
