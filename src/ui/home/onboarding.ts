import type { Onboarding, OnboardingStep } from '@/core/model';
import { useAppStore } from '@/state/appStore';
import { ensureSampleCampaign } from './sampleCampaign';
import { SAMPLE_CAMPAIGN_ID, SAMPLE_ENCOUNTER_ID } from './sampleContent';
import { useSessionGuide } from './sessionGuide';

async function updateOnboarding(change: (onboarding: Onboarding) => Onboarding): Promise<void> {
  const { settings, setSettings } = useAppStore.getState();
  if (!settings) {
    throw new Error('Settings are not loaded yet');
  }
  await setSettings({ ...settings, onboarding: change(settings.onboarding) });
}

/** Ticks a first step on the Home page; no write when it is already done. */
export async function completeOnboardingStep(step: OnboardingStep): Promise<void> {
  if (!useAppStore.getState().settings?.onboarding.done[step]) {
    await updateOnboarding((o) => ({ ...o, done: { ...o.done, [step]: true } }));
  }
}

export function dismissFirstSteps(): Promise<void> {
  return updateOnboarding((o) => ({ ...o, dismissed: true }));
}

/** Ends the guided first session for good, finished or dismissed. */
export async function finishSessionGuide(): Promise<void> {
  useSessionGuide.setState({ step: null, baseline: null });
  await updateOnboarding((o) => ({ ...o, guideDone: true }));
}

/**
 * Creates the missing parts of the sample campaign, then shows its goblin ambush on the Play page, with the guided
 * first session unless the DM finished or dismissed it before.
 */
export async function openSampleEncounter(): Promise<void> {
  const { repository, openEncounter } = useAppStore.getState();
  await ensureSampleCampaign(repository);
  await completeOnboardingStep('sampleEncounter');
  await openEncounter({ campaignId: SAMPLE_CAMPAIGN_ID, encounterId: SAMPLE_ENCOUNTER_ID });
  if (!useAppStore.getState().settings?.onboarding.guideDone && useSessionGuide.getState().step === null) {
    useSessionGuide.setState({ step: 0, baseline: null });
  }
}
