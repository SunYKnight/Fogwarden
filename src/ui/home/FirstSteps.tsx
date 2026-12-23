import { useState, type ReactNode } from 'react';
import type { Campaign, OnboardingStep } from '@/core/model';
import { useAppStore } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Button, Icon, Term, type IconName } from '../kit';
import { openNewCampaign } from '../library/CampaignLibrary';
import { openDndApiImport } from '../library/compendiumUi';
import { openNewMapWizard } from '../library/NewMapWizard';
import { dismissFirstSteps, openSampleEncounter } from './onboarding';
import { SAMPLE_CAMPAIGN_ID } from './sampleContent';
import { SAMPLE_CHARACTERS } from './sampleParty';

/** The sample's characters do not count as the DM's own party. */
const SAMPLE_PC_IDS = new Set(Object.values(SAMPLE_CHARACTERS).map((c) => c.creature.id));

/** Ticked steps live in the settings; players and campaign are read from the library. */
type StepId = OnboardingStep | 'players' | 'campaign';

interface StepSpec {
  id: StepId;
  icon: IconName;
  title: ReactNode;
  text: string;
  action: string;
  /** Offered, but the card counts and closes without it. */
  optional?: boolean;
}

/** A new DM's order of work: where data lives, rules content, the party, its campaign, then maps. */
const STEPS: StepSpec[] = [
  {
    id: 'dataFolder',
    icon: 'folder',
    title: 'Choose data folder',
    text: 'Where your maps, creatures and campaigns are stored; pick a synced folder to share them.',
    action: 'Open settings',
  },
  {
    id: 'srdData',
    icon: 'download',
    title: (
      <>
        Download the <Term k="srd">SRD</Term> rules content
      </>
    ),
    text:
      'Monsters, spells, items and area templates from the free D&D 5e API; monster pictures are optional ' +
      '(about 580 MB).',
    action: 'Download…',
  },
  {
    id: 'players',
    icon: 'user',
    title: 'Add the player characters',
    text: 'Import them from Aurora Builder or create them in Compendium > Players.',
    action: 'Open players',
  },
  {
    id: 'campaign',
    icon: 'swords',
    title: 'Create a campaign',
    text: 'It holds the party, the encounters, the journal and the quests of one group.',
    action: 'New campaign…',
  },
  {
    id: 'mapFromImage',
    icon: 'image',
    title: 'Create a map from an image',
    text: 'Pick a battlemap image and line up its grid in three steps.',
    action: 'New map…',
  },
  {
    id: 'sampleEncounter',
    icon: 'play',
    title: 'Try the sample encounter',
    text:
      'Optional: a guided first fight. Four goblins ambush two heroes at a ruined chapel, part of a sample ' +
      'campaign with party, journal and quests.',
    action: 'Open sample',
    optional: true,
  },
];

const REQUIRED = STEPS.filter((s) => !s.optional);

export interface FirstStepsState {
  done: Record<StepId, boolean>;
  remaining: number;
  /** The first open required step; its button is the page's accent. */
  next: StepId;
}

/** Progress of the first steps; null while the card is hidden: dismissed, all required steps done, or loading. */
export function useFirstSteps(campaigns: readonly Campaign[] | null): FirstStepsState | null {
  const onboarding = useAppStore((s) => s.settings?.onboarding);
  const hasPlayers = useLibraryStore((s) =>
    s.listings.creature.entries.some((e) => e.doc.kind === 'player' && !SAMPLE_PC_IDS.has(e.ref.id)),
  );
  const done: Record<StepId, boolean> | null =
    onboarding && campaigns
      ? { ...onboarding.done, players: hasPlayers, campaign: campaigns.some((c) => c.id !== SAMPLE_CAMPAIGN_ID) }
      : null;
  const open = done ? REQUIRED.filter((s) => !done[s.id]) : [];
  return onboarding && done && !onboarding.dismissed && open.length > 0
    ? { done, remaining: open.length, next: open[0]!.id }
    : null;
}

/** Next actions for a new user; `steps` from `useFirstSteps`, nothing while that is null. */
export function FirstSteps({ steps }: { steps: FirstStepsState | null }) {
  const reportError = useAppStore((s) => s.reportError);
  const [busy, setBusy] = useState(false);

  // Settings > Data ticks the folder step once a folder is chosen there.
  const actions: Record<StepId, () => Promise<void>> = {
    dataFolder: async () => useAppStore.getState().navigate({ page: 'settings', section: 'data' }),
    srdData: async () => openDndApiImport(),
    players: async () => useAppStore.getState().navigate({ page: 'compendium', tab: 'players' }),
    campaign: async () => openNewCampaign(),
    mapFromImage: async () => openNewMapWizard(),
    sampleEncounter: async () => {
      setBusy(true);
      try {
        await openSampleEncounter();
      } finally {
        setBusy(false);
      }
    },
  };

  return steps ? (
    <section className="home-card first-steps" aria-label="First steps">
      <div className="home-card-head">
        <h2>First steps</h2>
        <span className="muted">
          {REQUIRED.length - steps.remaining} of {REQUIRED.length} done
        </span>
        <div className="spacer" />
        <Button
          icon="close"
          label="Hide first steps"
          variant="ghost"
          onClick={() => dismissFirstSteps().catch(reportError)}
        />
      </div>
      <ol className="first-steps-list">
        {STEPS.map((step) => (
          <li key={step.id} className={steps.done[step.id] ? 'done' : ''}>
            <span className="first-step-icon">
              <Icon name={steps.done[step.id] ? 'check' : step.icon} />
            </span>
            <div className="first-step-text">
              <strong>{step.title}</strong>
              <span className="muted">{steps.done[step.id] ? 'Done' : step.text}</span>
            </div>
            <Button
              label={step.action}
              variant={steps.done[step.id] ? 'ghost' : step.id === steps.next ? 'primary' : 'default'}
              disabled={busy}
              onClick={() => actions[step.id]().catch(reportError)}
            />
          </li>
        ))}
      </ol>
    </section>
  ) : null;
}
