import type { SyncPayload } from '@/sync/protocol';
import { Button, Term } from '../../kit';
import { usePlayerStore } from '../playerStore';

/**
 * Shown while the DM waits for this character's initiative: the player only asks, the DM app rolls it from the
 * character's Dexterity and answers like any roll. The answer stays as "You rolled 14" until the fight starts.
 * Renders nothing otherwise.
 */
export function InitiativePrompt({ send }: { send: (payload: SyncPayload) => void }) {
  const ask = usePlayerStore((s) => s.encounter?.askInitiative === true);
  const id = usePlayerStore((s) => s.encounter?.sheet?.id ?? null);
  const encounterId = usePlayerStore((s) => s.encounter?.encounterId ?? null);
  const waiting = usePlayerStore((s) => s.encounter !== null && s.encounter.round === 0);
  const sent = usePlayerStore((s) => s.initiativeSent);
  const rolled = usePlayerStore((s) => s.initiativeRolled);
  const sendInitiative = usePlayerStore((s) => s.sendInitiative);
  const result = !ask && waiting && rolled !== null && rolled.encounterId === encounterId ? rolled.total : null;
  return ask && id !== null ? (
    <div className="initiative-prompt" role="alert">
      <span>
        The DM asks for your <Term k="initiative">initiative</Term>.
      </span>
      <Button
        icon="dice"
        label={sent ? 'Rolling…' : 'Roll initiative'}
        variant="primary"
        disabled={sent}
        onClick={() => sendInitiative(send, id)}
      />
    </div>
  ) : result !== null ? (
    <div className="initiative-prompt" role="status">
      <span>
        You rolled <strong className="initiative-result">{result}</strong> for <Term k="initiative">initiative</Term>.
        The fight starts soon.
      </span>
    </div>
  ) : null;
}
