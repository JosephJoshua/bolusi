// Paying a supplier, shared by the phone's pay step and the PC's pay dialog: what is typed, what
// is still missing, and how a bill's payments read. The command checks it all again.
import { wholeParts } from '../../shared/whole-parts.js';
import { formatDay, formatDayInText, formatMoney, keepNumbersWhole } from '@bolusi/i18n';

import { groupedRupiah, parseRupiah } from '../../shared/rupiah.js';
import { drawerSourceLabel } from '../../money/kas.js';
import { MAX_PAYMENT } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { billOverdue, type BillListFilter, type BillRow } from '../bills/queries.js';
import type { PaymentRow, PaymentSourceRow } from './queries.js';

/** The Tagihan list's views, in the order they are offered: what is owed first. */
export const BILL_LIST_FILTERS: readonly BillListFilter[] = ['unpaid', 'overdue', 'all'];

/** The bills' views in the phone's one row of Belanja views, where each names "tagihan" itself. */
export const BILL_VIEW_LABEL: Readonly<Record<BillListFilter, PurchasingKey>> = {
  unpaid: 'purchasing.bill.view.unpaid',
  overdue: 'purchasing.bill.view.overdue',
  all: 'purchasing.bill.view.all',
};

/** The same views where "Tagihan" already heads them: the PC's Tagihan tab, a sheet's title. */
export const BILL_VIEW_SHORT: Readonly<Record<BillListFilter, PurchasingKey>> = {
  unpaid: 'purchasing.bill.viewShort.unpaid',
  overdue: 'purchasing.bill.viewShort.overdue',
  all: 'purchasing.bill.viewShort.all',
};

/**
 * A view of the Belanja list on the phone: the orders' two, one of the bills', the returns or the
 * suppliers.
 */
export type BelanjaView = 'open' | 'done' | BillListFilter | 'returns' | 'suppliers';

export const BILL_FILTER_EMPTY: Readonly<Record<BillListFilter, PurchasingKey>> = {
  unpaid: 'purchasing.bill.listEmptyUnpaid',
  overdue: 'purchasing.bill.listEmptyOverdue',
  all: 'purchasing.bill.listEmpty',
};

/**
 * How much of a standing bill is owed, as its row reads: "Lunas", or "Sisa Rp 400.000" with when
 * it falls due, which turns into a warning once that day has passed.
 */
export function billStanding(
  bill: Pick<BillRow, 'balance' | 'dueOn' | 'status'>,
  today: number,
): { readonly settled: boolean; readonly owed: string | null; readonly late: string | null } {
  if (bill.status === 'void' || bill.balance === 0) {
    return { settled: bill.status === 'open', owed: null, late: null };
  }
  return {
    settled: false,
    owed: tp('purchasing.bill.balanceDue', { amount: formatMoney(bill.balance) }),
    late:
      billOverdue(bill, today) && bill.dueOn !== null
        ? tp('purchasing.bill.overdue', { date: formatDayInText(bill.dueOn) })
        : null,
  };
}

/** Where a bill stands, as the chip on its row and its page says it: every bill has one. */
export function billChip(
  bill: Pick<BillRow, 'balance' | 'dueOn' | 'status'>,
  today: number,
): {
  readonly key: PurchasingKey;
  readonly icon: 'pending' | 'check' | 'warning' | 'remove';
  readonly tone: 'neutral' | 'warning' | 'success';
} {
  if (bill.status === 'void') {
    return { key: 'purchasing.bill.statusVoid', icon: 'remove', tone: 'neutral' };
  }
  if (bill.balance === 0) return { key: 'purchasing.bill.settled', icon: 'check', tone: 'success' };
  return billOverdue(bill, today)
    ? { key: 'purchasing.bill.statusLate', icon: 'warning', tone: 'warning' }
    : { key: 'purchasing.bill.statusOpen', icon: 'pending', tone: 'neutral' };
}

/**
 * The chip on a bill's row in a view, or null where the view already says it: every bill under
 * "Lewat jatuh tempo" is late, and under "Tagihan belum lunas" only a late one is worth a chip.
 */
export function billChipIn(
  bill: Pick<BillRow, 'balance' | 'dueOn' | 'status'>,
  today: number,
  view: BillListFilter,
): ReturnType<typeof billChip> | null {
  const chip = billChip(bill, today);
  if (view === 'overdue') return null;
  if (view === 'unpaid' && chip.key !== 'purchasing.bill.statusLate') return null;
  return chip;
}

/**
 * A bill's row, as the PC's Sisa column reads it: the amount on the row is what is still owed
 * while any is (settled or void, the total, drawn quieter or struck). Under the chip, how it
 * stands (its total when part is paid, when it falls due while owed), then the line that finds it:
 * its number and the nota. Each part is kept whole, so a line breaks only between them.
 */
export function billRowLines(
  bill: Pick<BillRow, 'balance' | 'dueOn' | 'status' | 'billNumber' | 'total'>,
  nota: string,
  today: number,
): {
  readonly amount: number;
  /** Read aloud with the amount: "Sisa Rp 540.000" while owed. */
  readonly spoken: string;
  /** How it stands, or null when settled or void (the chip says so). */
  readonly details: string | null;
  readonly meta: string;
} {
  const { owed } = billStanding(bill, today);
  const due = owed === null || bill.dueOn === null ? null : dueTextOf(bill.dueOn, today);
  const total =
    owed === null || bill.balance === bill.total
      ? null
      : tp('purchasing.bill.totalLine', { amount: formatMoney(bill.total) });
  const standing = [total, due].filter((part): part is string => part !== null);
  return {
    amount: owed === null ? bill.total : bill.balance,
    spoken: owed ?? formatMoney(bill.total),
    details: standing.length === 0 ? null : wholeParts(standing),
    meta: wholeParts([bill.billNumber, nota]),
  };
}

function dueTextOf(dueOn: number, today: number): string {
  return tp('purchasing.bill.due', { date: formatDayInText(dueOn, today) });
}

/**
 * Where a payment came from, as a person reads it: the drawer's name, the bank's name, the owner.
 * A drawer reads as Kas names it (`drawerSourceLabel`): the same words in the picker and on the
 * payment afterwards.
 */
export function sourceLabel(
  source: Pick<PaymentSourceRow, 'kind' | 'name'>,
  severalDrawers = false,
): string {
  if (source.kind === 'owner') return tp('purchasing.pay.owner');
  if (source.kind === 'bank') return source.name ?? tp('purchasing.pay.source');
  return drawerSourceLabel({ name: source.name, main: true }, severalDrawers);
}

/** Whether the sources offered hold more than one drawer. */
export function severalDrawers(sources: readonly Pick<PaymentSourceRow, 'kind'>[]): boolean {
  return sources.filter((row) => row.kind === 'cash').length > 1;
}

/**
 * What cancelling a payment does, naming where its money goes back to. `billVoid`: its bill was
 * cancelled first, so its money is the supplier's credit now.
 */
export function voidPaymentHint(payment: PaymentRow, billVoid = false): string {
  const what = tp(
    payment.consignment
      ? 'purchasing.pay.voidConsignment'
      : billVoid
        ? 'purchasing.pay.voidCredit'
        : 'purchasing.pay.voidOwed',
  );
  const back =
    payment.sourceKind === 'owner'
      ? tp('purchasing.pay.voidBackOwner')
      : tp('purchasing.pay.voidBack', {
          source: sourceLabel(
            { kind: payment.sourceKind, name: payment.accountName },
            payment.severalDrawers,
          ),
        });
  return `${what} ${back}`;
}

/** "28/11/2026 · BCA Toko · TRF 0912": when a payment was made and from where, for the screen. */
export function paymentLine(
  payment: Pick<
    PaymentRow,
    'sourceKind' | 'accountName' | 'severalDrawers' | 'reference' | 'createdAt'
  >,
): string {
  const source = sourceLabel(
    { kind: payment.sourceKind, name: payment.accountName },
    payment.severalDrawers,
  );
  return [
    tp('purchasing.pay.line', { date: formatDay(payment.createdAt), source }),
    payment.reference === null ? null : keepNumbersWhole(payment.reference),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

export interface PayDraft {
  /** As typed ("400.000"). */
  readonly amount: string;
  readonly source: string;
  readonly reference: string;
}

/** A new payment for what is left on the bill, from the drawer. */
export function payDraftOf(bill: Pick<BillRow, 'balance'>): PayDraft {
  return {
    amount: bill.balance > 0 ? groupedRupiah(String(bill.balance)) : '',
    source: 'cash',
    reference: '',
  };
}

/**
 * Where a payment starts from before the payer picks: the first source that can cover the amount
 * (a drawer holding enough by its book, else a bank account or the owner's own money, whose
 * balance is not known here), so the form never opens already blocked. With none, the first.
 */
export function startingSource(
  sources: readonly PaymentSourceRow[],
  amount: number | null,
): string | null {
  const covers = sources.find(
    (row) => row.balance === null || amount === null || row.balance >= amount,
  );
  return (covers ?? sources[0])?.source ?? null;
}

export function payAmount(draft: PayDraft): number | null {
  const amount = parseRupiah(draft.amount, MAX_PAYMENT);
  return amount === null || amount === 0 ? null : amount;
}

/** What still keeps the payment from being saved, or null. */
export function payGap(draft: PayDraft): PurchasingKey | null {
  return payAmount(draft) === null ? 'purchasing.pay.amountFirst' : null;
}

/** Paying more than is left: allowed, and said, since the rest becomes credit. */
export function payAboveBalance(draft: PayDraft, bill: Pick<BillRow, 'balance'>): boolean {
  const amount = payAmount(draft);
  return amount !== null && amount > bill.balance;
}

/** Whether the draft pays by bank transfer, which takes a reference; a drawer is cash. */
export function paysByBank(draft: PayDraft, sources: readonly PaymentSourceRow[]): boolean {
  return sources.some((row) => row.source === draft.source && row.kind === 'bank');
}

/** The `paySupplier` input for a complete draft. A reference is kept only for a bank transfer. */
export function payInput(draft: PayDraft, bill: Pick<BillRow, 'id' | 'supplierId'>, bank: boolean) {
  const reference = draft.reference.trim();
  return {
    supplierId: bill.supplierId,
    billId: bill.id,
    amount: payAmount(draft) ?? 0,
    source: draft.source,
    reference: bank && reference !== '' ? reference : null,
    note: null,
  };
}
