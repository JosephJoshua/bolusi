// "Pembayaran PPh final" on Laporan, Pajak: the finished months' tax as the server counts it, each
// with the payment recorded for it. A payment is an entry of the owners' book (books.ts, `tax_paid`),
// so one recorded or cancelled here shows at once, before the report is counted again. Both apps
// draw this list; the forms are the owners' book's own (book-forms.tsx).
import { formatDayInText, formatMoney } from '@bolusi/i18n';
import { storeDayOf, type TaxPayment } from '@bolusi/schemas';
import { useState } from 'react';

import { dayStart } from '../screen-kit/days.js';

import type { BookEntryRow } from './book-entries.js';
import type { Books } from './book-forms.js';
import { monthText } from './cost-months-text.js';
import { tm } from './i18n.js';

/** Each month's tax with what this store's book says of its payment now. */
export function taxPaymentsNow(
  payments: readonly TaxPayment[],
  entries: readonly BookEntryRow[],
): readonly { readonly payment: TaxPayment; readonly entry: BookEntryRow | null }[] {
  const recorded = entries.filter((entry) => entry.kind === 'tax_paid');
  return payments.map((payment) => {
    const entry =
      recorded.find((one) => one.taxMonth === payment.month && one.voidedAt === null) ?? null;
    if (entry !== null) {
      const on = storeDayOf(entry.createdAt);
      const paid = { id: entry.id, amount: entry.amount, on, store: null };
      return { payment: { ...payment, paid }, entry };
    }
    // The report still holds a payment cancelled here since it was counted.
    const cancelled = recorded.some((one) => one.id === payment.paid?.id);
    return { payment: cancelled ? { ...payment, paid: null } : payment, entry: null };
  });
}

export interface TaxPaymentRow {
  readonly payment: TaxPayment;
  /** "November 2026". */
  readonly month: string;
  /** What was paid, else what is to pay. */
  readonly amount: string;
  readonly state: 'due' | 'late' | 'paid';
  /** "Batas bayar 15 Desember", or the day it was paid and the store that recorded it. */
  readonly status: string;
  /** The payment to cancel; null while unpaid, or when another store recorded it. */
  readonly entry: BookEntryRow | null;
}

function rowOf(payment: TaxPayment, entry: BookEntryRow | null, now: number): TaxPaymentRow {
  const { paid, dueOn, amount } = payment;
  const late = dueOn < storeDayOf(now);
  const day = (of: string) => formatDayInText(dayStart(of), now);
  return {
    payment,
    month: monthText(payment.month),
    amount: formatMoney(paid?.amount ?? amount),
    state: paid !== null ? 'paid' : late ? 'late' : 'due',
    status:
      paid === null
        ? tm(late ? 'money.book.tax.late' : 'money.book.tax.due', { date: day(dueOn) })
        : [
            tm('money.book.tax.paid', { date: day(paid.on) }),
            ...(entry !== null || paid.store === null
              ? []
              : [tm('money.book.tax.recordedAt', { store: paid.store })]),
            // Paid something else than Bolusi counts: both are said.
            ...(paid.amount === amount
              ? []
              : [tm('money.book.tax.counted', { amount: formatMoney(amount) })]),
          ].join(' · '),
    entry,
  };
}

/** What is open over the list: a month being paid, or a payment being cancelled. */
export type TaxPaymentOpen =
  | { readonly kind: 'pay'; readonly payment: TaxPayment }
  | { readonly kind: 'cancel'; readonly entry: BookEntryRow };

/** The months shown at first, so the table under them stays in sight. */
const FIRST_ROWS = 3;

export interface TaxPayments {
  /** The newest month and those still to pay, at most `FIRST_ROWS`; all of them once asked. */
  readonly rows: readonly TaxPaymentRow[];
  /** Shows the months left out, with how many they are; null when none are. */
  readonly more: { readonly label: string; readonly show: () => void } | null;
}

/** The payments with the business's own records (`books`; null for whoever only reads them). */
export function useTaxPayments(
  payments: readonly TaxPayment[],
  now: number,
  books: Books | null,
): TaxPayments {
  const [all, setAll] = useState(false);
  const rows = taxPaymentsNow(payments, books?.entries ?? [])
    .map(({ payment, entry }) => rowOf(payment, entry, now))
    .reverse();
  const shown = all
    ? rows
    : rows.filter((row, index) => index === 0 || row.state !== 'paid').slice(0, FIRST_ROWS);
  const left = rows.length - shown.length;
  return {
    rows: shown,
    more:
      left === 0
        ? null
        : { label: tm('money.book.tax.more', { count: left }), show: () => setAll(true) },
  };
}
