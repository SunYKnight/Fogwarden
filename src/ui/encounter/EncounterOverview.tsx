import type { Combatant, LogEntry } from '@/core/model';
import { countOf } from '@/core/plural';
import { currentCombatant } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { NotesEditor } from '../campaign/campaignUi';
import { Section, Term } from '../kit';
import { lastFight, useCombatPhase, type CombatPhase } from './combatPhase';
import { DifficultyBreakdown } from './EncounterDifficulty';
import { useEncounterFields } from './encounterFields';
import { HpBar } from './HpBar';

const select = (id: string) => useEncounterStore.getState().select(id);

function PartyList({ party, summary }: { party: Combatant[]; summary: boolean }) {
  const current = party.reduce((sum, c) => sum + Math.max(0, c.hp.current), 0);
  const max = party.reduce((sum, c) => sum + c.hp.max, 0);
  const down = party.filter((c) => c.hp.current <= 0).map((c) => c.name);
  return (
    <>
      {party.length === 0 && <p className="muted small">No player characters yet.</p>}
      {summary && party.length > 0 && (
        <p className="small">
          <Term k="hp">HP</Term> {current} of {max}
          {down.length > 0 && <span className="overview-down"> · down: {down.join(', ')}</span>}
        </p>
      )}
      {party.map((c) => (
        <button key={c.id} type="button" className="overview-member" onClick={() => select(c.id)}>
          <span className="overview-name">{c.name}</span>
          <HpBar hp={c.hp} />
          <span className="hp small">
            {c.hp.current}/{c.hp.max}
            {c.hp.temp > 0 && (
              <span className="muted" title="Temporary hit points, lost first">
                {' '}
                +{c.hp.temp} temp
              </span>
            )}
          </span>
        </button>
      ))}
    </>
  );
}

function MonsterSummary({ enemies, phase }: { enemies: Combatant[]; phase: CombatPhase }) {
  const fallen = enemies.filter((c) => c.hp.current <= 0).map((c) => c.name);
  const text =
    phase === 'setup'
      ? enemies.map((c) => c.name).join(', ')
      : `${enemies.length - fallen.length} of ${enemies.length} remaining`;
  return enemies.length === 0 ? (
    <p className="muted small">No monsters yet.</p>
  ) : (
    <>
      <p className="small">{text}</p>
      {phase !== 'setup' && fallen.length > 0 && <p className="muted small">Fallen: {fallen.join(', ')}</p>}
    </>
  );
}

/** Round, whose turn it is and who follows. */
function TurnSummary() {
  const encounter = useEncounterFields('combatants', 'round', 'turnIndex');
  const combatants = encounter?.combatants ?? [];
  const current = encounter && currentCombatant(encounter);
  const next = encounter && combatants[(encounter.turnIndex + 1) % Math.max(1, combatants.length)];
  return (
    <Section title={`Round ${encounter?.round ?? 0}`}>
      {current && (
        <button type="button" className="overview-member" onClick={() => select(current.id)}>
          <span className="overview-name">
            Turn: <strong>{current.name}</strong>
          </span>
          <HpBar hp={current.hp} />
          <span className="hp small">
            {current.hp.current}/{current.hp.max}
          </span>
        </button>
      )}
      {next && next !== current && <p className="muted small">Next: {next.name}</p>}
    </Section>
  );
}

interface ResultsProps {
  combatants: Combatant[];
  rounds: number | null;
  /** XP and loot lines the fight logged when it ended. */
  spoils: readonly LogEntry[];
}

/** How the fight went: rounds, fallen monsters, characters down and the logged XP and loot. */
function Results({ combatants, rounds, spoils }: ResultsProps) {
  const enemies = combatants.filter((c) => c.side === 'enemy');
  const fallen = enemies.filter((c) => c.hp.current <= 0).map((c) => c.name);
  const down = combatants.filter((c) => c.side === 'player' && c.hp.current <= 0).map((c) => c.name);
  return (
    <>
      <p className="small">
        {rounds === null ? 'No rounds fought.' : `${countOf(rounds, 'round')} fought.`}{' '}
        {enemies.length > 0 && `${fallen.length} of ${enemies.length} monsters defeated.`}
      </p>
      {fallen.length > 0 && <p className="muted small">Defeated: {fallen.join(', ')}</p>}
      {down.length > 0 && <p className="small overview-down">Down: {down.join(', ')}</p>}
      {spoils.map((e) => (
        <p key={e.id} className="small">
          {e.text}
        </p>
      ))}
    </>
  );
}

/** Results of the fight that ended last, from the log; nothing before the first one ends. */
function LastFight({ combatants }: { combatants: Combatant[] }) {
  const encounter = useEncounterFields('log', 'round');
  const fight = encounter && lastFight(encounter);
  return (
    fight && (
      <Section title="Last fight" collapsible>
        <Results combatants={combatants} rounds={fight.rounds} spoils={fight.spoils} />
      </Section>
    )
  );
}

/**
 * Encounter tab: set up shows the difficulty, combat the turn and the casualties, wrap up the results so far.
 * An ended fight is back in set up, as the header says; its results stay as "Last fight".
 */
export function EncounterOverview() {
  const encounter = useEncounterFields('id', 'round', 'combatants', 'notes');
  const round = encounter?.round ?? 0;
  const phase = useCombatPhase(round);
  const combatants = encounter?.combatants ?? [];
  const party = combatants.filter((c) => c.side === 'player');
  const enemies = combatants.filter((c) => c.side === 'enemy');
  return (
    <div className="col encounter-overview">
      {phase === 'setup' && (
        <p className="muted small">Click a token or a name to show it in the creature dock under the map.</p>
      )}
      {phase === 'combat' && <TurnSummary />}
      {phase === 'wrapup' && (
        <Section title="Results">
          <Results combatants={combatants} rounds={round > 0 ? round : null} spoils={[]} />
        </Section>
      )}
      {phase === 'setup' && <LastFight combatants={combatants} />}
      <Section title="Party">
        <PartyList party={party} summary={phase !== 'setup'} />
      </Section>
      <Section title="Monsters">
        <MonsterSummary enemies={enemies} phase={phase} />
      </Section>
      <Section key={phase} title="Difficulty" collapsible={phase !== 'setup'} defaultOpen={phase === 'setup'}>
        <DifficultyBreakdown combatants={combatants} />
      </Section>
      <Section title="Notes">
        <NotesEditor
          key={encounter?.id}
          value={encounter?.notes ?? ''}
          label="Encounter notes"
          placeholder="Setup, tactics, treasure: only you see these notes."
          onCommit={async (text) => {
            useEncounterStore.getState().update((d) => {
              d.notes = text;
            }, 'Edit encounter notes');
          }}
        />
      </Section>
    </div>
  );
}
