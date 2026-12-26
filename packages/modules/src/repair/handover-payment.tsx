// What the counter enters to settle a handover, the same on the phone and the PC: the payment
// lines for what is due, or "Bayar nanti" with a reason, which leaves a debt: all of it, or what is
// left after part of it is paid now. Bayar nanti is an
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
import { debtPayment } from '../money/kas.js';
import { useQrisCheckout, type QrisCheckout } from '../money/qris-hooks.js';
import type { QrisPort } from '../money/qris.js';
import type { PaymentAccountRow } from '../money/queries.js';
import type { ReturnDeviceInput } from './commands.js';
import { REPAIR_APPROVAL_KIND } from './constants.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { openPayLater, payLaterAccess, type PayLaterAccess } from './flows.js';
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
  /** What Bayar nanti leaves unpaid: what is due, less what is paid now. */
  readonly rest: number;
  /** Whether Bayar nanti can be picked here at all, for all of it or for part of it. */
  readonly canPayLater: boolean;
  /** With Bayar nanti: the payment lines show, since something is paid now (or by QR already). */
  readonly payingPart: boolean;
  /** Adds the first line of what is paid now beside Bayar nanti. */
  readonly payPart: () => void;
  /** Whether this person may leave the rest unpaid, or where asking stands. */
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

/**
 * Whether this person may let the phone go unpaid, read live so an approval shows as it lands, and
 * the request still open for it.
 */
function usePayLaterAccess(
  ticketId: string,
  limit: number | null,
  bon: CustomerTermsRow | null,
  total: number,
): {
  readonly accessFor: (amount: number) => PayLaterAccess;
  readonly open: ApprovalRow | null;
} {
  const runtime = useRepairRuntime();
  const requests = useRepairQuery(
    async (rt) =>
      (await readApprovals(rt, Date.now(), ticketId)).filter(
        (row) => row.kind === REPAIR_APPROVAL_KIND.payLater,
      ),
    `payLater:${ticketId}`,
  );
  const rows = requests.status === 'ready' ? requests.data : [];
  const accessFor = (amount: number): PayLaterAccess =>
    payLaterAccess({
      holds: runtime.hasPermission(MONEY_PERMISSION.extendCredit),
      limit,
      canAsk: runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
      due: amount,
      total,
      requests: rows,
      bonRoom: bon === null || bon.bonOverdue > 0 ? null : bonRoomOf(bon),
    });
  return { accessFor, open: openPayLater(rows) };
}

/** What the counter pays now under an open request for the rest, ready to pick its method. */
export function askedLines(due: number, asked: { readonly amount: number } | null): PaymentLine[] {
  const now = asked === null ? 0 : due - asked.amount;
  return now > 0 && now < due ? [{ ...newPaymentLine('line0', now), amountTyped: true }] : [];
}

/**
 * What is paid now beside Bayar nanti: nothing (no lines), or part of what is due. `rest` is what
 * stays unpaid, `ready` that every line is complete. The lines name no shortfall: the rest is the
 * debt, said under them.
 */
export function partPayment(...args: Parameters<typeof debtPayment>): {
  readonly entry: PaymentEntry;
  readonly rest: number;
  readonly ready: boolean;
} {
  const { entry, taken } = debtPayment(...args);
  return {
    entry: { ...entry, payments: taken?.payments ?? [], remaining: 0 },
    rest: entry.remaining,
    ready: args[1].length === 0 || taken?.complete === true,
  };
}

function bonRoomOf(bon: CustomerTermsRow): number {
  return Math.max(0, bon.bonLimit - bon.bonOwed);
}

/** Whose phone it is, as bon asks, and when what they owe is past due. */
export interface HandoverCustomer {
  readonly id: string;
  readonly now: () => number;
}

/** The customer's bon terms beside this servisan; null without a bon limit or a number. */
export function useHandoverBon(
  ticketId: string,
  customer: HandoverCustomer | null,
): CustomerTermsRow | null {
  const read = useRepairQuery(
    async (rt): Promise<CustomerTermsRow | null> => {
      if (customer === null || rt.sales === undefined) return null;
      const { rows } = await rt.sales.query('handoverBon', {
        customerId: customer.id,
        ticketId,
        now: customer.now(),
      });
      return rows[0] ?? null;
    },
    `handoverBon:${ticketId}:${customer?.id ?? ''}`,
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
  const judged = usePayLaterAccess(ticketId, limit, bon, due);
  const accessFor = (amount: number): PayLaterAccess =>
    between === null ? judged.accessFor(amount) : { kind: 'own' };
  // Opened again after asking: what was asked for comes back, for whoever needs the answer.
  const forAll = accessFor(due).kind;
  const asked = forAll === 'own' || forAll === 'bon' ? null : judged.open;
  // Paying part of it now may bring the rest within what is left of the customer's bon limit.
  const canPayLater =
    accessFor(due).kind !== 'none' || (bon !== null && bon.bonOverdue === 0 && bonRoomOf(bon) > 0);
  // Null until the counter touches the payment: the first line follows what is due as it loads.
  const [typedLines, setLines] = useState<readonly PaymentLine[] | null>(restored?.lines ?? null);
  // Null until touched: the servisan, and so whose phone it is, may still be loading.
  const [chosenLater, setPayLater] = useState<boolean | null>(restored?.payLater ?? null);
  const [typedReason, setUnpaidReason] = useState<string | null>(
    restored == null || restored.unpaidReason === '' ? null : restored.unpaidReason,
  );
  const payLater = chosenLater ?? between !== null;
  const unpaid = canPayLater && payLater && due > 0;
  const keys = useRef(lastLineNumber(restored?.lines ?? []));
  const qris = useQrisCheckout({
    ...qrisInput,
    lines:
      typedLines ??
      (unpaid ? askedLines(due, asked) : due > 0 ? [newPaymentLine('line0', due)] : []),
    setLines,
  });
  const { lines } = qris;
  const cash = useRepairCashDrawer();
  const paying = [
    due - qris.pending,
    lines,
    accounts,
    cash.ref,
    qris.qrAccounts,
    qris.blocking,
    deposit,
  ] as const;
  const part = partPayment(...paying);
  const entry = unpaid ? part.entry : paymentEntry(...paying);
  const rest = unpaid ? part.rest : due;
  // Typed up to all of it, nothing is left for anyone to allow.
  const access: PayLaterAccess = rest === 0 ? { kind: 'own' } : accessFor(rest);
  const unpaidReason =
    access.kind === 'bon'
      ? tn('repair.handover.bonReason')
      : (typedReason ??
        (between === null
          ? (asked?.reason ?? '')
          : tn('repair.storeJob.paysLater', { name: between })));
  const allowed = access.kind === 'own' || access.kind === 'bon' || access.kind === 'permitted';
  const waiting = qris.pending > 0;
  /** The lines for all of it, back as they were when Bayar nanti is taken back. */
  const paidInFull = useRef<readonly PaymentLine[] | null>(null);
  const newKey = (): string => `line${String((keys.current += 1))}`;
  return {
    lines,
    setLines,
    newKey,
    deposit,
    entry,
    qris,
    unpaid,
    rest,
    canPayLater,
    payingPart: unpaid && (lines.length > 0 || qris.received > 0 || qris.unresolved.length > 0),
    payPart: () => setLines([newPaymentLine(newKey(), 0)]),
    access,
    limit,
    between,
    bon,
    togglePayLater: () => {
      setPayLater(!unpaid);
      if (unpaid) {
        if (typedLines === null || typedLines.length === 0) setLines(paidInFull.current);
        return;
      }
      // Part of it typed already (or its QR shown) stays as what is paid now; the untouched line for
      // all of it goes, since nothing is.
      const partTyped = entry.paid > 0 && entry.remaining > 0;
      if (partTyped || lines.some((line) => line.qr !== undefined)) return;
      paidInFull.current = typedLines;
      setLines(null);
    },
    unpaidReason,
    needsReason: rest > 0 && access.kind !== 'bon' && access.kind !== 'none',
    setUnpaidReason,
    // One way at a time: a QR the customer can still pay settles first, even before Bayar nanti.
    settled:
      !waiting &&
      qris.blocking === 0 &&
      (due === 0 ||
        (unpaid
          ? part.ready && (rest === 0 || (allowed && unpaidReason.trim() !== ''))
          : entry.complete)),
    touched: typedLines !== null || (typedReason ?? '').trim() !== '',
    input: {
      payments: [...entry.payments],
      unpaidReason: unpaid ? unpaidReason : null,
    },
    askPayLater: async () => {
      // One question at a time: their own open one, which covers less, gives way to this one.
      if (access.kind === 'ask' && access.asked !== null) {
        await runtime.approvals.run('withdrawRequest', { requestId: access.asked.id });
      }
      return runtime.approvals.run('requestApproval', {
        kind: REPAIR_APPROVAL_KIND.payLater,
        // The request is for what stays unpaid: the handover then has to take the part paid now.
        input: { ticketId, paidNow: due - rest },
        reason: unpaidReason.trim(),
      });
    },
    draft: { lines: typedLines, payLater, unpaidReason },
  };
}

/**
 * What Bayar nanti opens with for a customer with a bon limit: that it goes on their bon, or why it
 * does not fit, before anyone is asked for a reason. Null without a limit, with nothing left to pay
 * later, or once an owner said yes.
 */
export function bonNotice({
  access,
  bon,
  rest,
}: Pick<HandoverPayment, 'access' | 'bon' | 'rest'>): {
  readonly tone: 'info' | 'warning';
  readonly text: string;
} | null {
  if (bon === null || rest === 0 || access.kind === 'permitted') return null;
  const amount = formatMoney(rest);
  const room = bonRoomOf(bon);
  if (bon.bonOverdue > 0) {
    return {
      tone: 'warning',
      text: tsales('sales.bon.overdue', { amount: formatMoney(bon.bonOverdue) }),
    };
  }
  return rest > room
    ? { tone: 'warning', text: tn('repair.handover.bonOver', { amount, room: formatMoney(room) }) }
    : {
        tone: 'info',
        text: tn('repair.handover.bonNote', { amount, room: formatMoney(room - rest) }),
      };
}

/** What the Bayar nanti part says under the reason, line by line, the same on the phone and PC. */
export function payLaterLines(
  payment: Pick<HandoverPayment, 'access' | 'limit' | 'between' | 'rest'>,
): readonly { readonly id: string; readonly text: string }[] {
  const { access, limit, between, rest } = payment;
  if (rest === 0) return [];
  const debt = {
    id: 'debt',
    text:
      between === null
        ? tn('repair.handover.payLaterNote', { amount: formatMoney(rest) })
        : tn('repair.storeJob.debt', { amount: formatMoney(rest), name: between }),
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
  // What was asked for, or approved, holds only with its part paid now.
  const holds =
    'payNow' in access && access.payNow > 0
      ? [
          {
            id: 'holds',
            text: tn('repair.handover.payLaterHolds', { amount: formatMoney(access.payNow) }),
          },
        ]
      : [];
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
        ...holds,
        debt,
      ];
    case 'waiting':
      return access.short
        ? [
            {
              id: 'waiting',
              text: tn('repair.handover.payLaterOthers', { amount: formatMoney(access.payNow) }),
            },
          ]
        : [{ id: 'waiting', text: tn('repair.handover.payLaterWaiting') }, ...holds];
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
          // Less paid now than an open request says: that one no longer covers the rest.
          text:
            access.payNow > 0
              ? tn('repair.handover.payLaterAskAgain', { amount: formatMoney(access.payNow) })
              : tn(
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
  const { kind } = payment.access;
  // With Bayar nanti, what is paid now is finished first; so is a rest that must get smaller.
  if (
    !payment.unpaid ||
    payment.entry.overpaid > 0 ||
    Object.keys(payment.entry.problems).length > 0 ||
    kind === 'none'
  ) {
    return Object.values(payment.entry.problems).includes('pick')
      ? 'repair.hint.handoverPick'
      : 'repair.hint.handoverPayment';
  }
  if (kind === 'waiting') return 'repair.hint.payLaterWaiting';
  if (kind === 'ask') return 'repair.hint.payLaterAsk';
  // Theirs to do, or approved: only the reason is missing.
  return 'repair.hint.reason';
}
