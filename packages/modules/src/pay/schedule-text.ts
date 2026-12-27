// A week's days and start times in words. NODE-SAFE: Tanya AI says them too.
import { t } from '@bolusi/i18n';

import { startTimeText } from './attendance.js';
import { tpay } from './i18n.js';
import { WEEKDAYS, type StoreStarts, type Weekday } from './schedule.js';

/** "Senin". */
export function weekdayText(day: Weekday): string {
  return t(`auth.overview.weekday.${day}`);
}

/** "Minggu 10.00": the weekdays the store starts at another time, as it opens then; null without any. */
export function otherStartsText({ usual, days }: StoreStarts): string | null {
  const others = WEEKDAYS.flatMap((day, index) => {
    const start = days[index] ?? null;
    return start === null || start === usual ? [] : [`${weekdayText(day)} ${startTimeText(start)}`];
  });
  return others.length === 0 ? null : others.join(', ');
}

/** "Jam masuk toko 08.00, Minggu 10.00." */
export function storeStartText(starts: StoreStarts): string {
  if (starts.usual === null) return tpay('pay.schedule.noStoreStart');
  const others = otherStartsText(starts);
  const usual = startTimeText(starts.usual);
  return tpay('pay.schedule.storeStart', {
    time: others === null ? usual : `${usual}, ${others}`,
  });
}

/** The store's time on a weekday, where their own may be left empty; undefined without one. */
export function startPlaceholder({ usual, days }: StoreStarts, index: number): string | undefined {
  const start = days[index] ?? usual;
  return start === null ? undefined : startTimeText(start);
}
