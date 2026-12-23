import { expect, it } from 'vitest';
import { advanceCalendar, createCalendar, toMinutes } from '@/core/campaign/calendar';
import { CampaignFiles } from '@/data/campaignFiles';
import { MemoryStorage } from '@/data/memoryStorage';
import { Repository } from '@/data/repository';
import { useAppStore } from './appStore';
import { setCalendarTimeOfDay, updateCampaignCalendar, useCalendarStore } from './calendarStore';

it('changes the calendar as it is stored, keeping an event another device added and every quick step', async () => {
  const storage = new MemoryStorage();
  useAppStore.setState({ repository: new Repository(storage) });
  const files = new CampaignFiles(storage, 'saga');
  const shown = await files.saveCalendar(createCalendar('harptos'));
  useCalendarStore.setState({ campaignId: 'saga', calendar: shown });
  const event = { id: 'fair', at: shown.now, title: 'Fair', notes: '' };
  await files.saveCalendar({ ...shown, events: [event] });

  await setCalendarTimeOfDay(600);
  const before = (await files.loadCalendar())!;
  const hour = () => updateCampaignCalendar('saga', (stored) => advanceCalendar(stored!, 60));
  await Promise.all([hour(), hour()]);
  const after = (await files.loadCalendar())!;
  expect(after.events).toEqual([event]);
  expect(toMinutes(after.months, after.now) - toMinutes(before.months, before.now)).toBe(120);
  expect(useCalendarStore.getState().calendar).toEqual(after);
});
