import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { errorMessage } from '@/core/errors';
import { countOf } from '@/core/plural';
import { useAppStore } from '@/state/appStore';
import { usePlayerUploadStore, viewName, type AcceptedUpload, type PendingUpload } from '@/state/playerUploadStore';
import { callDm, type DmCall } from '@/sync/dmCalls';
import { usePlayerDataStore } from '@/sync/playerData';
import { AssetImage } from '../components/AssetImage';
import { Button, confirmDialog, EmptyState } from '../kit';
import { runEach } from './requests';

/** Requests waiting for the DM: sheet edits to accept and pictures to review. */
export function useRequestCount(): number {
  const edits = usePlayerDataStore((s) => s.pending.length);
  const pictures = usePlayerUploadStore((s) => s.pending.length);
  return edits + pictures;
}

/** Runs a call once at a time per row and tells the DM how it went; `problem` is why the last one failed. */
function useCall(): { busy: boolean; problem: string | null; run: (call: DmCall) => void } {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = (call: DmCall) => {
    const { notify, reportError } = useAppStore.getState();
    setBusy(true);
    setProblem(null);
    callDm(call)
      .then(
        (text) => {
          if (text !== null) notify(text, 'success');
        },
        (error: unknown) => {
          setProblem(errorMessage(error));
          reportError(error);
        },
      )
      .finally(() => setBusy(false));
  };
  return { busy, problem, run };
}

/** Moves the focus to the row after `row`, else the one before, so keys keep working after it is gone. */
function focusNeighbour(row: HTMLElement, step: 1 | -1 | 0): void {
  const rows = [...(row.closest('.requests')?.querySelectorAll<HTMLElement>('.request-row') ?? [])];
  const at = rows.indexOf(row);
  const target = step === 0 ? (rows[at + 1] ?? rows[at - 1]) : rows[at + step];
  target?.focus();
}

interface RowProps {
  label: string;
  thumb?: ReactNode;
  /** Second line, e.g. who sent a picture. */
  detail?: string;
  busy: boolean;
  /** Why Accept is unavailable; null while it is. */
  acceptBlocked: string | null;
  acceptHint: string;
  onAccept: () => void;
  onReject: () => void;
}

/** A request with Accept and Reject; focused, A accepts, R rejects and the arrow keys move between requests. */
function RequestRow({ label, thumb, detail, busy, acceptBlocked, acceptHint, onAccept, onReject }: RowProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = event.currentTarget;
    const key = event.key.toLowerCase();
    const own = event.target === row && !event.ctrlKey && !event.metaKey && !event.altKey;
    const accept = own && key === 'a' && !busy && acceptBlocked === null;
    const reject = own && (key === 'r' || key === 'delete') && !busy;
    const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : null;
    if (accept || reject || move !== null) event.preventDefault();
    if (accept || reject) focusNeighbour(row, 0);
    if (move !== null) focusNeighbour(row, move);
    if (accept) onAccept();
    if (reject) onReject();
  };
  return (
    <div
      className="request-row"
      role="group"
      aria-label={label}
      tabIndex={0}
      aria-keyshortcuts="A R"
      onKeyDown={onKeyDown}
    >
      {thumb}
      <div className="request-text">
        <strong title={label}>{label}</strong>
        {detail && <span className="muted small">{detail}</span>}
      </div>
      <div className="request-actions">
        <Button
          icon="check"
          label="Accept"
          disabled={busy || acceptBlocked !== null}
          title={acceptBlocked ?? `${acceptHint} (A)`}
          onClick={onAccept}
        />
        <Button icon="close" label="Reject" disabled={busy} title="Reject (R)" onClick={onReject} />
      </div>
    </div>
  );
}

function EditRow({ id, text }: { id: string; text: string }) {
  const { busy, problem, run } = useCall();
  return (
    <RequestRow
      label={text}
      detail={problem ?? undefined}
      busy={busy}
      acceptBlocked={null}
      acceptHint="Apply it as one undo step; it is dropped if you changed the value meanwhile"
      onAccept={() => run({ type: 'acceptEdit', id })}
      onReject={() => run({ type: 'rejectEdit', id })}
    />
  );
}

/** A waiting picture, previewed through the desktop app; one it cannot decode cannot be accepted. */
function UploadRow({ upload }: { upload: PendingUpload }) {
  const reportError = useAppStore((s) => s.reportError);
  const [preview, setPreview] = useState<string | null | undefined>(undefined);
  const { busy, run } = useCall();
  const { id } = upload;

  useEffect(() => {
    let live = true;
    callDm({ type: 'previewUpload', id }).then((url) => {
      if (live) setPreview(url);
    }, reportError);
    return () => {
      live = false;
    };
  }, [id, reportError]);

  const who = viewName(upload.view);
  const blocked = preview === undefined ? 'Loading the preview…' : preview === null ? 'Not a readable picture' : null;
  return (
    <RequestRow
      label={upload.name}
      thumb={
        preview ? <img src={preview} alt={upload.name} className="request-thumb" /> : <span className="request-thumb" />
      }
      detail={`${who} · ${Math.ceil(upload.size / 1024)} KB${preview === null ? ' · not a readable picture' : ''}`}
      busy={busy}
      acceptBlocked={blocked}
      acceptHint="Keep it in the campaign's folder; players see it only once you use it"
      onAccept={() => run({ type: 'acceptUpload', id })}
      onReject={() => run({ type: 'rejectUpload', id })}
    />
  );
}

/** An accepted picture: the DM may make it the character's portrait or token picture. */
function AcceptedRow({ accepted }: { accepted: AcceptedUpload }) {
  const { busy, run } = useCall();
  const who = viewName(accepted.view);
  return (
    <div className="request-row kept">
      <AssetImage asset={accepted.ref} alt={accepted.name} className="request-thumb" />
      <div className="request-text">
        <strong title={accepted.name}>{accepted.name}</strong>
        <span className="muted small">{who} · kept</span>
      </div>
      <div className="request-actions">
        <Button
          icon="user"
          label="Portrait"
          disabled={busy}
          title={`Make it ${who}'s portrait`}
          onClick={() => run({ type: 'applyPicture', id: accepted.id, kind: 'image' })}
        />
        <Button
          icon="image"
          label="Token"
          disabled={busy}
          title={`Make it ${who}'s token picture`}
          onClick={() => run({ type: 'applyPicture', id: accepted.id, kind: 'token' })}
        />
      </div>
    </div>
  );
}

interface KindProps {
  title: string;
  /** Ids oldest first. */
  ids: string[];
  noun: string;
  /** What Reject all does, for its confirmation. */
  rejectNote: string;
  accept: (id: string) => DmCall;
  reject: (id: string) => DmCall;
  children: ReactNode;
}

/** One kind of request with Accept all and Reject all; each runs one after another, oldest first. */
function RequestKind({ title, ids, noun, rejectNote, accept, reject, children }: KindProps) {
  const reportError = useAppStore((s) => s.reportError);
  const [busy, setBusy] = useState(false);
  const runAll = async (make: (id: string) => DmCall, verb: string) => {
    const { notify } = useAppStore.getState();
    setBusy(true);
    try {
      const { done, errors } = await runEach(ids, (id) => callDm(make(id)));
      if (done > 0) notify(`${verb} ${countOf(done, noun)}`, 'success');
      for (const error of errors) {
        reportError(error);
      }
    } finally {
      setBusy(false);
    }
  };
  const rejectAll = async () => {
    const ok = await confirmDialog({
      title: `Reject all ${countOf(ids.length, noun)}?`,
      message: rejectNote,
      confirmLabel: 'Reject all',
      danger: true,
    });
    if (ok) await runAll(reject, 'Rejected');
  };
  return (
    <section className="request-kind" aria-label={title}>
      <div className="request-kind-head">
        <strong>
          {title} ({ids.length})
        </strong>
        {ids.length > 1 && (
          <div className="row">
            <Button
              icon="check"
              label="Accept all"
              disabled={busy}
              onClick={() => void runAll(accept, 'Accepted').catch(reportError)}
            />
            <Button
              icon="close"
              label="Reject all"
              disabled={busy}
              onClick={() => void rejectAll().catch(reportError)}
            />
          </div>
        )}
      </div>
      {children}
    </section>
  );
}

/**
 * The Play page's inbox: sheet changes players ask the DM to accept and pictures they sent, oldest first, plus
 * the pictures kept this session. Works the same on a remote DM, whose calls the desktop app runs.
 */
export function RequestsPanel() {
  const edits = usePlayerDataStore((s) => s.pending);
  const uploads = usePlayerUploadStore((s) => s.pending);
  const accepted = usePlayerUploadStore((s) => s.accepted);
  const empty = edits.length === 0 && uploads.length === 0;
  return (
    <div className="requests col">
      {empty && (
        <EmptyState icon="inbox" title="Nothing to review">
          Sheet changes waiting for your OK and pictures players send show here.
        </EmptyState>
      )}
      {!empty && <p className="muted small">On a focused request: A accepts, R rejects, ↑ ↓ move.</p>}
      {edits.length > 0 && (
        <RequestKind
          title="Sheet and condition changes"
          ids={edits.map((e) => e.id)}
          noun="change"
          rejectNote="Each player is told you declined their change."
          accept={(id) => ({ type: 'acceptEdit', id })}
          reject={(id) => ({ type: 'rejectEdit', id })}
        >
          {edits.map((edit) => (
            <EditRow key={edit.id} id={edit.id} text={edit.text} />
          ))}
        </RequestKind>
      )}
      {uploads.length > 0 && (
        <RequestKind
          title="Pictures"
          ids={uploads.map((u) => u.id)}
          noun="picture"
          rejectNote="The pictures are deleted; nothing is kept."
          accept={(id) => ({ type: 'acceptUpload', id })}
          reject={(id) => ({ type: 'rejectUpload', id })}
        >
          {uploads.map((upload) => (
            <UploadRow key={upload.id} upload={upload} />
          ))}
        </RequestKind>
      )}
      {accepted.length > 0 && (
        <section className="request-kind" aria-label="Pictures kept this session">
          <div className="request-kind-head">
            <strong className="grow">Kept this session</strong>
          </div>
          {accepted.map((each) => (
            <AcceptedRow key={each.id} accepted={each} />
          ))}
        </section>
      )}
    </div>
  );
}
