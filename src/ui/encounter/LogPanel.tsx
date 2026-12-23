import { useEffect, useRef, useState } from 'react';
import type { Encounter, LogEntry } from '@/core/model';
import { useAppStore } from '@/state/appStore';
import { addLog } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { Button, confirmDialog } from '../kit';
import { groupLog, splitDetail } from './logGroups';

const MAX_SHOWN = 200;

function time(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Sentence first; dice and formulas muted, so the outcome reads at a glance. */
function LogLine({ entry }: { entry: LogEntry }) {
  return (
    <div className={`log-entry ${entry.kind}`} title={time(entry.at)}>
      {splitDetail(entry.text).map((part, i) =>
        part.detail ? (
          <span key={i} className="log-detail">
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
      {entry.detail && <div className="log-detail">{entry.detail}</div>}
    </div>
  );
}

/** Encounter log, oldest first under its rounds and scrolled to the newest entry, with a free note input. */
export function LogPanel({ encounter }: { encounter: Encounter }) {
  const update = useEncounterStore((s) => s.update);
  const [note, setNote] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const groups = groupLog(encounter.log, MAX_SHOWN);
  const count = encounter.log.length;

  useEffect(() => end.current?.scrollIntoView({ block: 'nearest' }), [count]);

  const addNote = () => {
    const text = note.trim();
    if (text !== '') {
      update((d) => addLog(d, 'note', text));
      setNote('');
    }
  };

  return (
    <div className="col log-panel">
      <div className="log">
        {count === 0 && <p className="muted small">Rolls, damage, turns and notes show up here.</p>}
        {groups.map((g, i) => (
          <section key={`${i}-${g.title}`} className="log-group" aria-label={g.title}>
            <h4 className="log-round">{g.title}</h4>
            {g.entries.map((e) => (
              <LogLine key={e.id} entry={e} />
            ))}
          </section>
        ))}
      </div>
      <div className="row" ref={end}>
        <input
          className="grow"
          placeholder="Add a note"
          aria-label="Note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addNote();
          }}
        />
        <Button label="Add" onClick={addNote} />
        <Button
          icon="trash"
          label="Clear log"
          iconOnly
          variant="ghost"
          disabled={count === 0}
          onClick={() => {
            confirmDialog({
              title: 'Clear log',
              message: 'All log entries of this encounter are deleted. This cannot be undone.',
              confirmLabel: 'Clear log',
              danger: true,
            })
              .then((ok) => ok && update((d) => void (d.log = [])))
              .catch(useAppStore.getState().reportError);
          }}
        />
      </div>
    </div>
  );
}
