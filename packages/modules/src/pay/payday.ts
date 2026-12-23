// Payday ("Tanggal gajian"): one day a month for the whole business, set by an owner. Pay slips a few
// days in some months, and comes a few days early in others, so a payday is told apart from the
// payouts themselves: one paid near it is that payday's, whatever month it was recorded for.

/** The last day of any month: 31 in the setting is "akhir bulan". */
export const PAYDAY_MONTH_END = 31;
/** Paid within this many days of a payday, either side, is that payday's pay. */
export const PAYDAY_SLIP_DAYS = 10;

const DAY_MS = 86_400_000;

/** The payday of a month (0 for January, and past December into the next year). */
function paydayIn(year: number, month: number, payday: number): string {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(payday, last))).toISOString().slice(0, 10);
}

/**
 * The paydays someone is still to be paid on, up to `until`: a past one within the slip that
 * nothing was paid for yet, then those to come. `lastPaidOn` is the day of their last payout, and
 * `since` the day their pay was first set: a payday before that owes them nothing.
 */
export function paydaysToCome(input: {
  readonly payday: number;
  readonly today: string;
  readonly until: string;
  readonly lastPaidOn: string | null;
  readonly since: string;
}): readonly string[] {
  const { today, until, lastPaidOn, since } = input;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  const from = (day: string, by: number) =>
    new Date(Date.parse(day) + by * DAY_MS).toISOString().slice(0, 10);
  const days: string[] = [];
  for (let ahead = -1; ; ahead += 1) {
    const day = paydayIn(year, month + ahead, input.payday);
    if (day > until) return days;
    // Longer ago than pay slips, it was paid outside Bolusi.
    if (from(day, PAYDAY_SLIP_DAYS) < today || day < since) continue;
    if (lastPaidOn !== null && lastPaidOn >= from(day, -PAYDAY_SLIP_DAYS)) continue;
    days.push(day);
  }
}
