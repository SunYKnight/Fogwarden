import { useEffect, useRef, useState } from 'react';
import { PLAYER_CHAT_MAX } from '@/sync/protocol';
import type { PlayerSend } from './playerSend';
import { usePlayerStore } from './playerStore';

const NOTICE_MS = 6000;

/**
 * The Chat tab on a character's own link: every line this view may read, newest at the bottom, marked read
 * while shown. With `canWrite` the player writes to everyone or only to the DM; shared rolls show either way. A
 * line that could not leave stays in the box.
 */
export function PlayerChat({ canWrite, send }: { canWrite: boolean; send: PlayerSend }) {
  const lines = usePlayerStore((s) => s.chat);
  const markChatRead = usePlayerStore((s) => s.markChatRead);
  const [text, setText] = useState('');
  const [toDm, setToDm] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    markChatRead();
    end.current?.scrollIntoView({ block: 'end' });
  }, [lines.length, markChatRead]);

  const submit = () => {
    const line = text.trim();
    if (line !== '' && send({ type: 'chat', text: line, to: toDm ? 'dm' : 'all' })) {
      setText('');
    }
  };

  return (
    <div className="player-chat">
      <div className="chat-lines" aria-live="polite" aria-label="Chat">
        {lines.length === 0 && <p className="muted small">No messages yet.</p>}
        {lines.map((line) => (
          <div key={line.id} className={`chat-line ${line.kind}${line.whisper ? ' whisper' : ''}`}>
            <strong>{line.by}</strong>
            {line.whisper && <span className="muted small"> (whisper)</span>} {line.text}
          </div>
        ))}
        <div ref={end} />
      </div>
      {canWrite && (
        <div className="col">
          <div className="row">
            <input
              className="grow"
              aria-label="Message"
              placeholder={toDm ? 'Whisper to the DM' : 'Message to everyone'}
              maxLength={PLAYER_CHAT_MAX}
              enterKeyHint="send"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submit();
              }}
            />
            <button className="primary" disabled={text.trim() === ''} onClick={submit}>
              Send
            </button>
          </div>
          <label className="muted small">
            <input type="checkbox" checked={toDm} onChange={(e) => setToDm(e.target.checked)} /> Only to the DM
          </label>
        </div>
      )}
    </div>
  );
}

/** The DM app's latest news for this view, e.g. that a sheet change waits for the DM; it fades after a while. */
export function PlayerNotice() {
  const notice = usePlayerStore((s) => s.notice);
  const [hidden, setHidden] = useState<number | null>(null);
  useEffect(() => {
    const timer = notice && window.setTimeout(() => setHidden(notice.seq), NOTICE_MS);
    return () => {
      if (timer) window.clearTimeout(timer);
    };
  }, [notice]);
  return notice && hidden !== notice.seq ? (
    <div className="player-notice" role="status">
      {notice.text}
    </div>
  ) : null;
}
