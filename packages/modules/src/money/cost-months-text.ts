// How the months a store cost pays for are said, the same on the phone and the PC.
import { formatMoney, monthTitle, monthName as nameOfMonth } from '@bolusi/i18n';

import { lastCostMonth, type CostMonths } from './cost-months.js';
import { tm, type MoneyKey } from './i18n.js';

const calendarMonth = (month: string) => {
  const [year = 0, of = 1] = month.split('-').map(Number);
  return { year, month: of };
};

/** "Desember 2026" for `2026-12`. */
export const monthText = (month: string): string => monthTitle(calendarMonth(month));

/** "Januari sampai Desember 2027", "Juli 2026 sampai Juni 2027". */
export function monthsText(months: CostMonths): string {
  const first = calendarMonth(months.from);
  const last = calendarMonth(lastCostMonth(months));
  return tm('money.costMonths.range', {
    first: first.year === last.year ? nameOfMonth(first) : monthTitle(first),
    last: monthTitle(last),
  });
}

/** What one month of a cost comes to, said beside the months: "Rp 3.000.000 per bulan, …". */
export function monthsNote(amount: number | null, months: CostMonths): string {
  const range = monthsText(months);
  return amount === null || amount === 0
    ? tm('money.costMonths.for', { months: range })
    : tm('money.costMonths.each', {
        amount: formatMoney(Math.round(amount / months.count)),
        months: range,
      });
}

/** The lengths offered: what rent and insurance are paid for. */
const LENGTHS = {
  1: 'money.costMonths.length.m1',
  3: 'money.costMonths.length.m3',
  6: 'money.costMonths.length.m6',
  12: 'money.costMonths.length.m12',
  24: 'money.costMonths.length.m24',
} as const satisfies Readonly<Record<number, MoneyKey>>;
export type OfferedLength = keyof typeof LENGTHS;
export const OFFERED_LENGTHS = [1, 3, 6, 12, 24] as const satisfies readonly OfferedLength[];

/** "3 bulan", "1 tahun". */
export const lengthText = (count: OfferedLength): string => tm(LENGTHS[count]);
