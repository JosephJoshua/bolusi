// How a servisan's approval requests read (approvals' `ApprovalDescription`): the price line a
// discount adds, the fee a cancel charges, what is left to pay later, the right down payment, a
// payment asked to be cancelled from Kas, or money given back or taken off the bill beyond a
// manager's limit, in the counter's words. A cancelled servisan's fee reads as the fee typed.
import { formatMoney } from '@bolusi/i18n';

import type { ApprovalDescription } from '../approvals/copy.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { tn } from './i18n.js';
import {
  CASH_ACCOUNT,
  MONEY_APPROVAL_KIND,
  SYSTEM_ACCOUNT,
  type CashMoveKind,
} from '../money/constants.js';
import { CASH_MOVE_LABEL, categoryName } from '../money/kas.js';
import type { MoneyCategory } from '../money/categories.js';
import { tm } from '../money/i18n.js';
import { describePayApproval, isPayApproval } from '../pay/approval-copy.js';
import { describeSalesApproval, isSalesApproval } from '../sales/approval-copy.js';
import { bonTermsLine } from '../sales/bon-copy.js';
import { REPAIR_APPROVAL_KIND } from './constants.js';
import { downPaymentChangeLine } from './labels.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';

/**
 * A request with no servisan to open, answered where it is listed (Perlu dicek): a kasbon is about a
 * person, as a forgotten clock is, a cash-out about a drawer's money, a sale's discount about a cart at the counter,
 * a payment on a sale about that sale.
 */
export function answersInPlace(row: Pick<ApprovalRow, 'kind' | 'targetType'>): boolean {
  return (
    isPayApproval(row) ||
    row.kind === MONEY_APPROVAL_KIND.cashOut ||
    isSalesApproval(row) ||
    onOtherDocument(row)
  );
}

/** Money taken back on a record other than a servisan: a sale, a bon from the old book. */
function onOtherDocument(row: Pick<ApprovalRow, 'kind' | 'targetType'>): boolean {
  return (
    (row.kind === MONEY_APPROVAL_KIND.voidPayment ||
      row.kind === MONEY_APPROVAL_KIND.refund ||
      row.kind === MONEY_APPROVAL_KIND.reduceCharge) &&
    row.targetType !== REPAIR_DOCUMENT_KIND
  );
}

/** The record's number, for a request no servisan names. */
const documentNote = (row: ApprovalRow): string[] =>
  onOtherDocument(row) && row.subject !== null ? [row.subject.label] : [];

/** Where a cash-out's money comes from and goes, by the names the store gave them. */
export interface CashOutPlaces {
  /** The drawer it leaves, as a line ("Dari laci kas"); null when the device does not know it. */
  readonly from: string | null;
  /** The bank account a deposit goes into; null for any other kind. */
  readonly to: string | null;
  /** A store cost's category ('other' for Lainnya); null for any other kind, or unread. */
  readonly category?: MoneyCategory | 'other' | null;
  /**
   * What the asker already spent on store costs that day, out of any drawer, before this request;
   * null for a reader who does not decide it.
   */
  readonly spentBefore?: number | null;
  /** The cash in that drawer now, for a reader who sees it; null otherwise. */
  readonly holds?: number | null;
}

/** A cash-out's category as it reads ("Lainnya" for none); null when it has none to name. */
export function cashOutCategoryName(places: CashOutPlaces | null | undefined): string | null {
  const category = places?.category ?? null;
  if (category === null) return null;
  return category === 'other' ? tm('money.category.other') : categoryName('expense', category);
}

export function describeRepairApproval(
  row: ApprovalRow,
  places?: CashOutPlaces | null,
): ApprovalDescription {
  // A kasbon asked of an owner waits in Perlu dicek beside the servisan's requests.
  if (isPayApproval(row)) return describePayApproval(row);
  if (isSalesApproval(row)) return describeSalesApproval(row);
  const input = row.input;
  if (row.kind === REPAIR_APPROVAL_KIND.discount) {
    const amount = Number(input['amount'] ?? 0);
    const total = row.status === 'waiting' ? row.subject?.total : undefined;
    return {
      title: String(input['description'] ?? ''),
      amount: formatMoney(amount),
      notes: [
        ...(total === undefined
          ? []
          : [
              tn('repair.approval.discountTotal', {
                total: formatMoney(total),
                after: formatMoney(total + amount),
              }),
            ]),
        // Asked with the customer's yes, it counts once approved.
        ...(input['customerAgreed'] === true ? [] : [tn('repair.approval.discountAfter')]),
      ],
    };
  }
  if (row.kind === REPAIR_APPROVAL_KIND.correctPrice) {
    const [was, amount] = [Number(input['was'] ?? 0), Number(input['amount'] ?? 0)];
    const total = row.status === 'waiting' ? row.subject?.total : undefined;
    return {
      title: row.subject?.line ?? tn('repair.price.correctTitle'),
      namedByTitle: true,
      amount: tn('repair.approval.fromTo', { from: formatMoney(was), to: formatMoney(amount) }),
      notes:
        total === undefined
          ? []
          : [
              tn('repair.approval.discountTotal', {
                total: formatMoney(total),
                after: formatMoney(total + amount - was),
              }),
            ],
    };
  }
  if (row.kind === REPAIR_APPROVAL_KIND.payLater) {
    return {
      title: tn('repair.approval.payLaterDebt'),
      amount: formatMoney(row.amount),
      notes: [
        // What the customer already owes, so the owner sees what this one adds to.
        ...(row.subject?.bon == null
          ? []
          : [
              bonTermsLine({
                ...row.subject.bon,
                room: Math.max(0, row.subject.bon.limit - row.subject.bon.owed),
              }),
            ]),
        // The amount above is what is left after it, and all the approval allows.
        ...(Number(input['paidNow'] ?? 0) > 0
          ? [tn('repair.approval.payLaterPaid', { amount: formatMoney(Number(input['paidNow'])) })]
          : []),
        tn('repair.approval.payLaterAfter'),
      ],
    };
  }
  if (row.kind === MONEY_APPROVAL_KIND.voidPayment) {
    return {
      title: tn('repair.approval.voidPayment'),
      amount: formatMoney(row.amount),
      notes: [...documentNote(row), ...takenOffWith(row)],
    };
  }
  if (row.kind === MONEY_APPROVAL_KIND.refund) {
    return {
      title: tn('repair.approval.refund'),
      amount: formatMoney(row.amount),
      notes: [
        ...documentNote(row),
        tn('repair.approval.refundThrough', {
          // Cash in the reader's own words; any other method by the name the store gave it.
          method:
            input['account'] === CASH_ACCOUNT
              ? tm('money.method.cash')
              : String(input['methodLabel'] ?? ''),
        }),
        ...takenOffWith(row),
      ],
    };
  }
  if (row.kind === MONEY_APPROVAL_KIND.reduceCharge) {
    return {
      title: tn('repair.approval.reduceCharge'),
      amount: formatMoney(row.amount),
      notes: [...documentNote(row), ...takenOffWith(row)],
    };
  }
  if (row.kind === MONEY_APPROVAL_KIND.cashOut) {
    const kind = String(input['kind'] ?? '');
    const category = cashOutCategoryName(places);
    return {
      title: kind in CASH_MOVE_LABEL ? tm(CASH_MOVE_LABEL[kind as CashMoveKind]) : '',
      amount: formatMoney(Number(input['amount'] ?? 0)),
      notes: [
        ...(category === null ? [] : [tm('money.cashOut.category', { category })]),
        ...(places?.from == null ? [] : [places.from]),
        ...(places?.spentBefore == null || row.requestedByName === null
          ? []
          : [
              places.spentBefore === 0
                ? tm('money.cashOut.spentNone', { name: row.requestedByName })
                : tm('money.cashOut.spentBefore', {
                    name: row.requestedByName,
                    amount: formatMoney(places.spentBefore),
                  }),
            ]),
        ...(places?.holds == null
          ? []
          : [
              tm(
                Number(input['amount'] ?? 0) > places.holds
                  ? 'money.cashOut.aboveDrawer'
                  : 'money.cashOut.drawerNow',
                { amount: formatMoney(places.holds) },
              ),
            ]),
        ...(places?.to == null ? [] : [tm('money.cashOut.toAccount', { account: places.to })]),
      ],
    };
  }
  if (row.kind === REPAIR_APPROVAL_KIND.downPayment) {
    const amount = Number(input['amount'] ?? 0);
    const before = row.subject?.downPayment;
    if (before === undefined) {
      return {
        title: tn('repair.approval.downPaymentNew'),
        amount: formatMoney(amount),
        notes: [],
      };
    }
    const change = downPaymentChangeLine({
      paid: before.paid,
      amount,
      method: before.method ?? tm('money.method.cash'),
      deposit: before.account === SYSTEM_ACCOUNT.customerDeposits,
      moved: before.moved,
    });
    return {
      title: tn('repair.price.downPayment'),
      amount: tn('repair.approval.fromTo', {
        from: formatMoney(before.paid),
        to: formatMoney(amount),
      }),
      notes: change === null ? [] : [change],
    };
  }
  if (row.kind === REPAIR_APPROVAL_KIND.freeHandover) {
    return {
      title: tn('repair.approval.freeHandover'),
      amount: formatMoney(row.amount),
      notes: [tn('repair.approval.freeHandoverAfter')],
    };
  }
  if (row.kind === REPAIR_APPROVAL_KIND.undoHandover) {
    return {
      title: tn('repair.approval.undoHandover'),
      amount: formatMoney(row.amount),
      notes: [tn('repair.approval.undoHandoverAfter')],
    };
  }
  const fee = input['fee'];
  if (row.kind === REPAIR_APPROVAL_KIND.cancelFeeCharged) {
    return {
      title: tn('repair.cancelFee.short'),
      amount: typeof fee === 'number' ? formatMoney(fee) : null,
      notes: [
        tn('repair.approval.cancelBillDown', { amount: formatMoney(row.amount) }),
        ...takenOffWith(row),
      ],
    };
  }
  // Asked at the store's own fee: that fee as it is now while it waits, the one charged once approved.
  const charged = typeof fee === 'number' ? fee : row.subject?.cancel?.fee;
  const refund = row.subject?.cancel?.refund ?? 0;
  return {
    // Changed afterwards, it may be a cancel's or a "Biaya cek": the servisan says which.
    title: tn(
      row.kind === REPAIR_APPROVAL_KIND.cancelFee ? 'repair.cancelFee.short' : 'repair.cancel.fee',
    ),
    amount: charged === undefined ? null : formatMoney(charged),
    notes: [
      typeof fee === 'number' && row.amount > 0
        ? tn('repair.approval.cancelBelow', { amount: formatMoney(row.amount) })
        : tn('repair.approval.cancelStoreFee'),
      ...(refund > 0 ? [tn('repair.cancel.refundsDp', { amount: formatMoney(refund) })] : []),
    ],
  };
}

/** What the approver's limit counts, when earlier changes on the servisan count with it. */
function takenOffWith(row: ApprovalRow): string[] {
  return row.counted > row.amount
    ? [tn('repair.approval.downPaymentTakenOff', { amount: formatMoney(row.counted) })]
    : [];
}
