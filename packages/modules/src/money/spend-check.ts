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
  /** What will be missing or left, and when. */
  readonly lead: string;
  /** What that is counted from: one line each. */
  readonly details: readonly string[];
  /** The most that can still be spent safely; null when nothing can. */
  readonly most: string | null;
  /** The lead in a few words, beside the button of a form the note may be scrolled out of. */
  readonly hint: string;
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
  const { next } = warning;
  const order = asked.kind === 'order';
  const empty = warning.kind === 'empty';
  const when = (of: string): string =>
    Math.abs(dayAt(of) - now) <= 86_400_000 * 1.5
      ? formatDayInText(dayAt(of), now)
      : tm('money.spend.on', { day: formatShortDate(dayAt(of), now) });
  const said = { day: when(warning.day) };
  const short = formatMoney(saidAtMost(-warning.left));
  const left = formatMoney(saidAtLeast(warning.left));
  const spare = saidAtLeast(warning.spare);
  return {
    lead: empty
      ? tm(order ? 'money.spend.orderEmpty' : 'money.spend.empty', { ...said, amount: short })
      : tm(order ? 'money.spend.orderUnder' : 'money.spend.under', { ...said, amount: left }),
    details: [
      ...(empty ? [] : [tm('money.spend.safe', { amount: formatMoney(warning.safe) })]),
      ...(order ? [tm('money.spend.order', { amount: formatMoney(saidAtMost(res.amount)) })] : []),
      ...(next === null
        ? []
        : [
            tm(`money.spend.next.${next.kind}`, {
              amount: formatMoney(next.amount),
              name: next.name ?? '',
              day: next.dueOn === warning.day ? tm('money.spend.sameDay') : when(next.dueOn),
            }),
          ]),
    ],
    most:
      spare > 0
        ? tm(order ? 'money.spend.orderMost' : 'money.spend.most', { amount: formatMoney(spare) })
        : null,
    hint: tm(empty ? 'money.spend.hintEmpty' : 'money.spend.hintUnder'),
  };
}
