// The warning on a form money goes out from ("Uang keluar", an order to a supplier): when what is
// about to be spent would bring the forecast (Perkiraan uang) below nothing or under "Batas aman",
// the owner is told before saving, with what else is to be paid by then and how much is still safe.
// It never stops them. Counted on the server, so with no connection nothing is said.
import { formatDayInText, formatMoney, formatShortDate } from '@bolusi/i18n';
import type { AheadSpendReq, AheadSpendRes } from '@bolusi/schemas';

import { saidAtLeast, saidAtMost } from './forecast.js';
import { tm } from './i18n.js';

/** Asks the server what spending this would do; null when it cannot be told now. */
export type SpendCheck = (asked: AheadSpendReq) => Promise<AheadSpendRes | null>;

export interface SpendWarning {
  /** What will be missing, and when. */
  readonly lead: string;
  /** Why, and what can still be spent: one line each. */
  readonly details: readonly string[];
}

const dayAt = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** What the answer says on the form; null when there is nothing to warn of. */
export function spendWarningText(
  asked: AheadSpendReq,
  res: AheadSpendRes,
  now: number,
): SpendWarning | null {
  const { warning } = res;
  if (warning === null) return null;
  const at = dayAt(warning.day);
  const day =
    Math.abs(at - now) <= 86_400_000 * 1.5
      ? formatDayInText(at, now)
      : tm('money.spend.on', { day: formatShortDate(at, now) });
  const lead =
    warning.kind === 'empty'
      ? tm('money.spend.empty', { amount: formatMoney(saidAtMost(-warning.left)), day })
      : tm('money.spend.safe', {
          amount: formatMoney(saidAtLeast(warning.left)),
          day,
          safe: formatMoney(warning.safe),
        });
  const { next } = warning;
  const spare = saidAtLeast(warning.spare);
  const details = [
    ...(asked.kind === 'order'
      ? [tm('money.spend.order', { amount: formatMoney(saidAtMost(res.amount)) })]
      : []),
    ...(next === null
      ? []
      : [
          tm(`money.spend.next.${next.kind}`, {
            amount: formatMoney(next.amount),
            name: next.name ?? '',
            day: formatShortDate(dayAt(next.dueOn), now),
          }),
        ]),
    ...(spare > 0 ? [tm('money.spend.spare', { amount: formatMoney(spare) })] : []),
  ];
  return { lead, details };
}
