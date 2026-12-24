// What the counter enters to settle a handover, the same on the phone and the PC: the payment
// lines for what is due, or "Bayar nanti" with a reason, which leaves a debt. Bayar nanti is an
// owner's decision (a manager's within their limit), unless the debt fits what is left of the
// customer's bon limit; anyone else asks for it, and an approval lets the counter use it at this
// handover. A QRIS line on a method connected to Xendit is paid by its
// QR (money/qris-hooks.tsx); the handover then waits for that payment to sync, since the ledger
// must show the phone paid in full.
import { formatMoney } from '@bolusi/i18n';
import { useRef, useState } from 'react';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import {
  lastLineNumber,
  newPaymentLine,
  paymentEntry,
  type PaymentDeposit,
  type PaymentEntry,
  type PaymentLine,
} from '../money/payment-entry.js';
import type { MoneyDocument } from '../money/documents.js';
import { useQrisCheckout, type QrisCheckout } from '../money/qris-hooks.js';
import type { QrisPort } from '../money/qris.js';
import type { PaymentAccountRow } from '../money/queries.js';
import type { ReturnDeviceInput } from './commands.js';
import { REPAIR_APPROVAL_KIND } from './constants.js';
import { payLaterAccess, type PayLaterAccess } from './flows.js';
import { readApprovals, useRepairCashDrawer, useRepairQuery, useRepairRuntime } from './runtime.js';
import { tsales } from '../sales/i18n.js';
import type { CustomerTermsRow } from '../sales/queries.js';
import { tn, type RepairKey } from './i18n.js';

export interface HandoverPayment {
  readonly lines: readonly PaymentLine[];
  readonly setLines: (lines: readonly PaymentLine[]) => void;
  readonly newKey: () => string;
  /** The customer's deposit ("Titipan"), offered as a method while something is left. */
  readonly deposit: PaymentDeposit | null;
  /** Against what is due less QR payments still on their way here. */
  readonly entry: PaymentEntry;
  readonly qris: QrisCheckout;
  /** "Bayar nanti" is on, with something still due. */
  readonly unpaid: boolean;
  /** Whether this person may leave it unpaid, or where asking stands. */
  readonly access: PayLaterAccess;
  /** The business's other store whose phone this is, which pays later; null for a customer's own. */
  readonly between: string | null;
  /** The customer's bon terms, without this servisan; null when they have no bon limit. */
  readonly bon: CustomerTermsRow | null;
  /** This person's Bayar nanti limit, null when they have none. */
  readonly limit: number | null;
  readonly togglePayLater: () => void;
  readonly unpaidReason: string;
  /** Whether the counter says why: bon within the limit needs no words. */
  readonly needsReason: boolean;
  readonly setUnpaidReason: (reason: string) => void;
  /** Paid in full, nothing due, or let go unpaid with a reason. */
  readonly settled: boolean;
  /** The counter has typed something worth asking about before leaving. */
  readonly touched: boolean;
  /** The money part of `returnDevice`. */
  readonly input: Pick<ReturnDeviceInput, 'payments' | 'unpaidReason'>;
  /** Asks an owner to let the phone go unpaid, with the reason typed. */
  readonly askPayLater: () => Promise<unknown>;
  /** What was entered, as a kept handover holds it (`HandoverDraft`). */
  readonly draft: HandoverPaymentDraft;
}

export interface HandoverPaymentDraft {
  /** The lines as typed; null while the counter has not touched them. */
  readonly lines: readonly PaymentLine[] | null;
  readonly payLater: boolean;
  readonly unpaidReason: string;
}

/** Whether this person may let the phone go unpaid, read live so an approval shows as it lands. */
function usePayLaterAccess(
  ticketId: string,
  due: number,
  limit: number | null,
  bon: CustomerTermsRow | null,
): PayLaterAccess {
  const runtime = useRepairRuntime();
  const requests = useRepairQuery(
    async (rt) =>
      (await readApprovals(rt, ticketId)).filter(
        (row) => row.kind === REPAIR_APPROVAL_KIND.payLater,
      ),
    `payLater:${ticketId}`,
  );
  return payLaterAccess({
    holds: runtime.hasPermission(MONEY_PERMISSION.extendCredit),
    limit,
    canAsk: runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
    due,
    requests: requests.status === 'ready' ? requests.data : [],
    bonRoom: bon === null || bon.bonOverdue > 0 ? null : bonRoomOf(bon),
  });
}

function bonRoomOf(bon: CustomerTermsRow): number {
  return Math.max(0, bon.bonLimit - bon.bonOwed);
}

/** Whose phone it is, as bon asks: a customer the store can call, and when they owe past due. */
export interface HandoverCustomer {
  readonly id: string;
  readonly phone: string | null;
  readonly now: () => number;
}

/** The customer's bon terms beside this servisan; null without a bon limit or a number. */
function useHandoverBon(
  ticketId: string,
  customer: HandoverCustomer | null,
): CustomerTermsRow | null {
  const read = useRepairQuery(
    async (rt): Promise<CustomerTermsRow | null> => {
      if (customer === null || customer.phone === null || rt.sales === undefined) return null;
      const { rows } = await rt.sales.query('handoverBon', {
        customerId: customer.id,
        ticketId,
        now: customer.now(),
      });
      return rows[0] ?? null;
    },
    `handoverBon:${ticketId}:${customer?.id ?? ''}:${customer?.phone ?? ''}`,
  );
  return read.status === 'ready' && read.data !== null && read.data.bonLimit > 0 ? read.data : null;
}

export interface HandoverQris {
  readonly port: QrisPort | undefined;
  readonly document: MoneyDocument | null;
  /** The payments this device's ledger holds for the servisan, by id; null while they load. */
  readonly recorded: ReadonlySet<string> | null;
  readonly newId: () => string;
}

export function useHandoverPayment(
  ticketId: string,
  due: number,
  accounts: readonly PaymentAccountRow[],
  qrisInput: HandoverQris,
  deposit: PaymentDeposit | null,
  /** A kept handover's payment, restored as it was entered. */
  restored?: HandoverPaymentDraft | null,
  /**
   * The name of the business's other store whose phone this is: it pays its bill later unless the
   * counter takes the money now, and no owner is asked.
   */
  between: string | null = null,
  customer: HandoverCustomer | null = null,
): HandoverPayment {
  const runtime = useRepairRuntime();
  // Someone who cannot do it at all has no limit to show (`limitOf` reads it as 0).
  const limit =
    between === null && runtime.hasPermission(MONEY_PERMISSION.extendCredit)
      ? runtime.limitOf(MONEY_PERMISSION.extendCredit)
      : null;
  const bon = useHandoverBon(ticketId, between === null ? customer : null);
  const asked = usePayLaterAccess(ticketId, due, limit, bon);
  const access: PayLaterAccess = between === null ? asked : { kind: 'own' };
  // Null until the counter touches the payment: the first line follows what is due as it loads.
  const [typedLines, setLines] = useState<readonly PaymentLine[] | null>(restored?.lines ?? null);
  // Null until touched: the servisan, and so whose phone it is, may still be loading.
  const [chosenLater, setPayLater] = useState<boolean | null>(restored?.payLater ?? null);
  const [typedReason, setUnpaidReason] = useState<string | null>(restored?.unpaidReason ?? null);
  const payLater = chosenLater ?? between !== null;
  const unpaidReason =
    access.kind === 'bon'
      ? tn('repair.handover.bonReason')
      : (typedReason ??
        (between === null ? '' : tn('repair.storeJob.paysLater', { name: between })));
  const keys = useRef(lastLineNumber(restored?.lines ?? []));
  const qris = useQrisCheckout({
    ...qrisInput,
    lines: typedLines ?? (due > 0 ? [newPaymentLine('line0', due)] : []),
    setLines,
    untouched: typedLines === null,
  });
  const { lines } = qris;
  const cash = useRepairCashDrawer();
  const entry = paymentEntry(
    due - qris.pending,
    lines,
    accounts,
    cash.ref,
    qris.qrAccounts,
    qris.blocking,
    deposit,
  );
  const unpaid = access.kind !== 'none' && payLater && due > 0;
  const allowed = access.kind === 'own' || access.kind === 'bon' || access.kind === 'permitted';
  const waiting = qris.pending > 0;
  return {
    lines,
    setLines,
    newKey: () => `line${String((keys.current += 1))}`,
    deposit,
    entry,
    qris,
    unpaid,
    access,
    limit,
    between,
    bon,
    togglePayLater: () => setPayLater(!unpaid),
    unpaidReason,
    needsReason: access.kind !== 'bon',
    setUnpaidReason,
    // One way at a time: a QR the customer can still pay settles first, even before Bayar nanti.
    settled:
      !waiting &&
      qris.blocking === 0 &&
      (due === 0 || (unpaid ? allowed && unpaidReason.trim() !== '' : entry.complete)),
    touched: typedLines !== null || (typedReason ?? '').trim() !== '',
    input: {
      payments: unpaid ? [] : [...entry.payments],
      unpaidReason: unpaid ? unpaidReason : null,
    },
    askPayLater: () =>
      runtime.approvals.run('requestApproval', {
        kind: REPAIR_APPROVAL_KIND.payLater,
        input: { ticketId },
        reason: unpaidReason.trim(),
      }),
    draft: { lines: typedLines, payLater, unpaidReason },
  };
}

/**
 * What Bayar nanti opens with for a customer with a bon limit: that it goes on their bon, or why it
 * does not fit, before anyone is asked for a reason. Null without a limit, or once an owner said yes.
 */
export function bonNotice(
  { access, bon }: Pick<HandoverPayment, 'access' | 'bon'>,
  due: number,
): { readonly tone: 'info' | 'warning'; readonly text: string } | null {
  if (bon === null || access.kind === 'permitted') return null;
  const amount = formatMoney(due);
  const room = bonRoomOf(bon);
  if (bon.bonOverdue > 0) {
    return {
      tone: 'warning',
      text: tsales('sales.bon.overdue', { amount: formatMoney(bon.bonOverdue) }),
    };
  }
  return due > room
    ? { tone: 'warning', text: tn('repair.handover.bonOver', { amount, room: formatMoney(room) }) }
    : {
        tone: 'info',
        text: tn('repair.handover.bonNote', { amount, room: formatMoney(room - due) }),
      };
}

/** What the Bayar nanti part says under the reason, line by line, the same on the phone and PC. */
export function payLaterLines(
  payment: Pick<HandoverPayment, 'access' | 'limit' | 'between'>,
  due: number,
): readonly { readonly id: string; readonly text: string }[] {
  const { access, limit, between } = payment;
  const debt = {
    id: 'debt',
    text:
      between === null
        ? tn('repair.handover.payLaterNote', { amount: formatMoney(due) })
        : tn('repair.storeJob.debt', { amount: formatMoney(due), name: between }),
  };
  // A limited person sees their limit before they find it out from a refusal.
  const limitLine =
    limit === null
      ? []
      : [
          {
            id: 'limit',
            text: tn('repair.handover.payLaterLimit', { amount: formatMoney(limit) }),
          },
        ];
  switch (access.kind) {
    // Said whole by the notice over it (`bonNotice`).
    case 'bon':
      return [];
    case 'own':
      return [debt, ...limitLine];
    case 'permitted':
      return [
        {
          id: 'permitted',
          text: tn('repair.handover.payLaterPermitted', { name: access.by ?? '' }),
        },
        debt,
      ];
    case 'waiting':
      return [{ id: 'waiting', text: tn('repair.handover.payLaterWaiting') }];
    case 'ask': {
      const { rejected } = access;
      const name = rejected?.decidedByName ?? '';
      return [
        ...(rejected === null
          ? []
          : [
              {
                id: 'rejected',
                text:
                  rejected.note === null
                    ? tn('repair.handover.payLaterRejected', { name })
                    : tn('repair.handover.payLaterRejectedNote', { name, note: rejected.note }),
              },
            ]),
        {
          id: 'asks',
          // Not theirs to decide at all: what to do next. Past their own limit, that says why.
          text: tn(
            access.because === 'repair.approval.needsApproval'
              ? 'repair.handover.askFirst'
              : access.because,
          ),
        },
        ...limitLine,
      ];
    }
    case 'none':
      return [];
  }
}

/** What the handover still waits on when the payment is not settled. */
export function payLaterHintKey(
  payment: Pick<HandoverPayment, 'access' | 'unpaid' | 'qris' | 'entry'>,
): RepairKey {
  // A QR the customer can still pay: it is paid, or cancelled, before anything else.
  if (payment.qris.blocking > 0) return 'repair.hint.handoverQrOpen';
  if (!payment.unpaid) {
    return Object.values(payment.entry.problems).includes('pick')
      ? 'repair.hint.handoverPick'
      : 'repair.hint.handoverPayment';
  }
  if (payment.access.kind === 'waiting') return 'repair.hint.payLaterWaiting';
  if (payment.access.kind === 'ask') return 'repair.hint.payLaterAsk';
  // Theirs to do, or approved: only the reason is missing.
  return 'repair.hint.reason';
}
