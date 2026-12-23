import { create } from 'zustand';
import { withTimeOfDay, type Calendar } from '@/core/campaign/calendar';
import { CampaignFiles } from '@/data/campaignFiles';
import type { Repository } from '@/data/repository';
import { useAppStore } from './appStore';
import { campaignDocsChanged, queueCampaignWrite } from './campaignDocs';
import { useEncounterStore } from './encounterStore';

interface CalendarState {
  /** Campaign of the running encounter; null without one. */
  campaignId: string | null;
  /** Its calendar; null while it has none (the Scene's time of day is then free). */
  calendar: Calendar | null;
}

export const useCalendarStore = create<CalendarState>(() => ({ campaignId: null, calendar: null }));

function filesOf(campaignId: string): CampaignFiles {
  return new CampaignFiles(useAppStore.getState().repository.storage, campaignId);
}

/**
 * Changes the calendar as its file holds it now (null: none yet), so another tab's or device's change stays; the
 * store follows when it belongs to the running encounter's campaign.
 */
export function updateCampaignCalendar(
  campaignId: string,
  change: (calendar: Calendar | null) => Calendar,
): Promise<Calendar> {
  return queueCampaignWrite(async () => {
    const files = filesOf(campaignId);
    const saved = await files.saveCalendar(change(await files.loadCalendar()));
    if (useCalendarStore.getState().campaignId === campaignId) {
      useCalendarStore.setState({ calendar: saved });
    }
    campaignDocsChanged();
    return saved;
  });
}

/** Sets the running campaign's time on the same in-game day (minutes since midnight). */
export async function setCalendarTimeOfDay(minute: number): Promise<void> {
  const { campaignId } = useCalendarStore.getState();
  if (campaignId === null) {
    throw new Error('No encounter is running');
  }
  await updateCampaignCalendar(campaignId, (calendar) => {
    if (calendar === null) throw new Error('The running encounter has no campaign calendar');
    return withTimeOfDay(calendar, minute);
  });
}

/** Keeps the store on the calendar of the running encounter's campaign; returns the stop function. */
export function startCalendarSync(): () => void {
  let loaded: { campaignId: string | null; repository: Repository | null } = { campaignId: null, repository: null };
  const sync = () => {
    const campaignId = useEncounterStore.getState().encounter?.campaignId ?? null;
    const repository = useAppStore.getState().repository;
    if (campaignId !== loaded.campaignId || repository !== loaded.repository) {
      loaded = { campaignId, repository };
      useCalendarStore.setState({ campaignId, calendar: null });
      if (campaignId !== null) {
        filesOf(campaignId)
          .loadCalendar()
          .then((calendar) => {
            // The same campaign id in another data folder is another campaign.
            if (loaded.campaignId === campaignId && loaded.repository === repository) {
              useCalendarStore.setState({ calendar });
            }
          })
          .catch(useAppStore.getState().reportError);
      }
    }
  };
  sync();
  const stopEncounter = useEncounterStore.subscribe(sync);
  const stopApp = useAppStore.subscribe(sync);
  return () => {
    stopEncounter();
    stopApp();
  };
}
