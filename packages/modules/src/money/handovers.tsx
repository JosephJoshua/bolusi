// "Setor ke pemilik" as the owner answers it in Perlu dicek, shared by the phone and the PC: cash
// someone took out of a drawer for the owner waits until an owner says "Sudah terima". "Belum"
// keeps it there with the person's name until the cash comes, it becomes their kasbon, or it is
// written off (payment-checks.tsx `useSettleDeposit`).
import { OWNER_POWER_PERMISSIONS } from '@bolusi/core';
import { formatDayTime, formatMoney } from '@bolusi/i18n';

import { useActionRunner, useDoneNote } from '../screen-kit/index.js';
import { MONEY_PERMISSION, type PaymentCheckOutcome } from './constants.js';
import { tm } from './i18n.js';
import type { MoneyEntryRow } from './queries.js';
import type { MoneyPort } from './runtime.js';

/**
 * The handovers this owner is asked about; null for whoever is no owner. One an owner recorded is
 * not asked: the cash was theirs to take. With `createdBy`, only what that person handed over.
 */
export async function readHandovers(
  money: MoneyPort,
  createdBy?: string,
): Promise<readonly MoneyEntryRow[] | null> {
  const owner = (userId: string): boolean =>
    OWNER_POWER_PERMISSIONS.some((permission) => money.colleagueHasPermission(userId, permission));
  if (!money.hasPermission(MONEY_PERMISSION.checkPayments) || !owner(money.userId)) return null;
  const { rows } = await money.query('cashHandovers', createdBy === undefined ? {} : { createdBy });
  return rows.filter((row) => !owner(row.createdBy));
}

/** What the owner says of cash handed to them: it came, or not yet. */
export const HANDOVER_ANSWERS = [
  'missing',
  'matched',
] as const satisfies readonly PaymentCheckOutcome[];

export const HANDOVER_ANSWER_KEY = {
  matched: 'money.handover.received',
  missing: 'money.handover.notYet',
} as const satisfies Record<PaymentCheckOutcome, string>;

/** The answers one can still take: "Belum" was said already of one that is missing. */
export function handoverAnswers(entry: MoneyEntryRow): readonly PaymentCheckOutcome[] {
  return entry.checkedOutcome === 'missing' ? ['matched'] : HANDOVER_ANSWERS;
}

/** One handover opened: what it is, where it stands, and whether it can be settled yet. */
export function handoverCopy(entry: MoneyEntryRow): {
  readonly title: string;
  readonly status: string;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  readonly settles: boolean;
} {
  const missing = entry.checkedOutcome === 'missing';
  const name = entry.createdByName ?? tm('money.moveKind.withdrawal');
  return {
    title: `${name} · ${formatMoney(entry.amount)}`,
    status: tm(missing ? 'money.handover.flagged' : 'money.handover.ask'),
    facts: [
      { label: tm('money.handover.on'), value: formatDayTime(entry.createdAt) },
      ...(entry.reason === null || entry.reason === ''
        ? []
        : [{ label: tm('money.handover.about'), value: entry.reason }]),
    ],
    settles: missing,
  };
}

const DONE_KEY = {
  matched: 'money.handover.doneReceived',
  missing: 'money.handover.doneNotYet',
} as const satisfies Record<PaymentCheckOutcome, string>;

/** Answering one, with Batalkan putting back the answer it had. */
export function useHandoverAnswer(runtime: Pick<MoneyPort, 'run'>, onDone: () => void) {
  const runner = useActionRunner();
  const { say } = useDoneNote();
  return {
    runner,
    answer: (entry: MoneyEntryRow, outcome: PaymentCheckOutcome): void => {
      const put = (to: PaymentCheckOutcome | null) =>
        runtime.run('checkPayment', { entryId: entry.id, outcome: to });
      void runner
        .run(async () => {
          await put(outcome);
          return true;
        })
        .then((done) => {
          if (done !== true) return;
          say(
            tm(DONE_KEY[outcome], { amount: formatMoney(entry.amount) }),
            async () => {
              await put(entry.checkedOutcome);
            },
            [entry.id],
            // Money that did not arrive is no good news: no success tick.
            outcome === 'missing' ? 'neutral' : 'success',
          );
          onDone();
        });
    },
  };
}
