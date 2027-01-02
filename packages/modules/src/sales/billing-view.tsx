// "Perlu ditagih" (billing-due.ts), the same on the phone and the PC: the customers to bill today,
// sending a bill, and the day a customer promised to pay. Opening WhatsApp is the bill sent, so the
// tap is recorded once the app opened and the customer leaves the list. Each app only opens it its
// own way.
import { formatDay, formatDayInText, formatMoney } from '@bolusi/i18n';
import { useCallback, useState } from 'react';

import { dayClock, storeDay } from '../repair/reminders.js';
import { useStoreDisplayName } from '../repair/runtime.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { type SendOutcome, whatsAppUrl } from '../shared/whatsapp.js';
import type { BillingRow } from './billing.js';
import { lastPromiseDay, promiseDayOk } from './billing-due.js';
import { DAY_MS, SALES_PERMISSION } from './constants.js';
import { customerBill, owedTotal, useBillAccounts } from './customer-owed.js';
import { tsales, type SalesKey } from './i18n.js';
import { useSalesQuery, useSalesRuntime } from './runtime.js';

type Bill = { readonly number: string; readonly text: string };
type Link = (number: string, text: string) => string;

/** Whether this person bills customers and notes their promises: owners and Manajer. */
export function billsCustomers(hasPermission: (id: string) => boolean): boolean {
  return hasPermission(SALES_PERMISSION.bill);
}

export interface SendBill {
  readonly runner: ActionRunner;
  /**
   * Open WhatsApp with `open`, then record the bill as sent. Nothing is recorded when it did not open.
   */
  readonly send: (
    customerId: string,
    bill: Bill,
    open: (url: string) => Promise<unknown>,
    link?: Link,
  ) => Promise<SendOutcome>;
}

export function useSendBill(): SendBill {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  return {
    runner,
    send: async (customerId, bill, open, link = whatsAppUrl) => {
      let outcome: SendOutcome = 'unrecorded';
      // One at a time from the tap on, so a second tap while WhatsApp opens sends nothing twice.
      await runner.run(async () => {
        try {
          await open(link(bill.number, bill.text));
        } catch {
          outcome = 'unopened';
          return;
        }
        await runtime.run('recordBillSent', { customerId });
        outcome = 'sent';
      });
      return outcome;
    },
  };
}

export interface BillingsView extends SendBill {
  /** Whether this person bills customers; without it, no list at all. */
  readonly shown: boolean;
  readonly query: QueryState<readonly BillingRow[]>;
  /** Read the list again after it failed to load. */
  readonly retry: () => void;
  /** The bill to send; null without a WhatsApp number, or until the store's accounts are read. */
  readonly bill: (row: BillingRow) => Bill | null;
  /** Why they are to be billed today. */
  readonly reason: (row: BillingRow) => BillingReason;
}

const NONE: readonly BillingRow[] = [];

export function useBillings(now: () => number): BillingsView {
  const shown = billsCustomers(useSalesRuntime().hasPermission);
  const storeName = useStoreDisplayName();
  const accounts = useBillAccounts();
  const sending = useSendBill();
  const [reloads, setReloads] = useState(0);
  const retry = useCallback(() => setReloads((n) => n + 1), []);
  // Read again each store day, as well as whenever the records change.
  const day = dayClock(now()).today;
  const query = useSalesQuery(
    async (rt) => (shown ? (await rt.query('billings', { now: now() })).rows : NONE),
    `billings:${String(day)}:${String(shown)}:${String(reloads)}`,
  );
  return {
    ...sending,
    shown,
    query,
    retry,
    bill: (row) => (accounts === null ? null : customerBill(row, row.debts, storeName, accounts)),
    reason: (row) => billingReason(row, now()),
  };
}

export interface BillingReason {
  readonly label: string;
  readonly tone: 'danger' | 'warning' | 'neutral';
}

/**
 * "Janji bayar 28 Des lewat", "Jatuh tempo besok": what the row is listed for. When only part of
 * what they owe is late, the amount that is, beside the total the row shows.
 */
export function billingReason(row: BillingRow, now: number): BillingReason {
  const { today, offsetMs } = dayClock(now);
  if (row.promisedOn !== null) {
    if (row.broken) {
      return {
        label: tsales('sales.billing.promiseBroken', { date: formatDayInText(row.promisedOn) }),
        tone: 'danger',
      };
    }
    if (storeDay(row.promisedOn, offsetMs) === today) {
      return { label: tsales('sales.billing.promiseToday'), tone: 'warning' };
    }
  }
  const { dueOn, since } = row.oldest;
  if (dueOn === null) {
    return {
      label: tsales('sales.billing.unpaidFor', { count: today - storeDay(since, offsetMs) }),
      tone: 'warning',
    };
  }
  const left = storeDay(dueOn, offsetMs) - today;
  if (left < 0) {
    const late = owedTotal(
      row.debts.filter((debt) => debt.dueOn !== null && storeDay(debt.dueOn, offsetMs) < today),
    );
    return {
      label:
        late < row.owed
          ? tsales('sales.billing.lateOf', { amount: formatMoney(late), count: -left })
          : tsales('sales.billing.late', { count: -left }),
      tone: 'danger',
    };
  }
  if (left === 0) return { label: tsales('sales.billing.dueToday'), tone: 'warning' };
  if (left === 1) return { label: tsales('sales.billing.dueTomorrow'), tone: 'warning' };
  return { label: tsales('sales.billing.dueIn', { count: left }), tone: 'warning' };
}

/** "Ditagih kemarin, Rina", or that they were not billed yet for what they owe. */
export function billedLine(row: Pick<BillingRow, 'sentAt' | 'sentByName'>): string {
  if (row.sentAt === null) return tsales('sales.billing.never');
  const date = formatDayInText(row.sentAt);
  return row.sentByName === null
    ? tsales('sales.billing.sent', { date })
    : tsales('sales.billing.sentBy', { date, name: row.sentByName });
}

/** The promised day on a customer's page and who noted it: "28 Des, dicatat Rina", or none. */
export function promiseText(row: Pick<BillingRow, 'promisedOn' | 'promisedByName'>): string {
  if (row.promisedOn === null) return tsales('sales.billing.promiseNone');
  const date = formatDay(row.promisedOn);
  return row.promisedByName === null
    ? date
    : tsales('sales.billing.promiseBy', { date, name: row.promisedByName });
}

/** When they were last billed, or never. */
export function lastBilledDay(row: Pick<BillingRow, 'sentAt'>): string {
  return row.sentAt === null ? tsales('sales.billing.lastNever') : formatDay(row.sentAt);
}

/** Their last bill on their page: "28 Des, Rina", or never. */
export function lastBilledText(row: Pick<BillingRow, 'sentAt' | 'sentByName'>): string {
  const date = lastBilledDay(row);
  return row.sentByName === null
    ? date
    : tsales('sales.billing.lastBy', { date, name: row.sentByName });
}

/** How a customer who owes stands, for their page; null while read, or for who does not bill. */
export function useCustomerBilling(customerId: string, now: () => number): BillingRow | null {
  const shown = billsCustomers(useSalesRuntime().hasPermission);
  const day = dayClock(now()).today;
  const query = useSalesQuery(
    async (rt) =>
      shown ? ((await rt.query('billings', { now: now(), customerId })).rows[0] ?? null) : null,
    `billing:${customerId}:${String(day)}:${String(shown)}`,
  );
  return query.status === 'ready' ? query.data : null;
}

/** The days a customer most often names, by how many days off they are. */
const QUICK_DAYS = [
  { value: 'tomorrow', days: 1, label: 'sales.billing.promiseTomorrow' },
  { value: 'threeDays', days: 3, label: 'sales.billing.promiseThreeDays' },
  { value: 'nextWeek', days: 7, label: 'sales.billing.promiseNextWeek' },
] as const satisfies readonly { value: string; days: number; label: SalesKey }[];
export type QuickDay = (typeof QUICK_DAYS)[number]['value'];

/** "Janji bayar": the day a customer said they will pay. */
export interface PromiseForm {
  readonly runner: ActionRunner;
  readonly day: number | null;
  readonly setDay: (day: number) => void;
  /** "Besok", "3 hari lagi", "Minggu depan": one press instead of the calendar. */
  readonly quick: {
    readonly options: readonly { readonly value: QuickDay; readonly label: string }[];
    readonly value: QuickDay | null;
    readonly pick: (value: QuickDay) => void;
  };
  /** The promise that went by unpaid, which a new one replaces; null when there is none. */
  readonly before: string | null;
  readonly now: number;
  /** The last day that can be picked; today is the first. */
  readonly max: number;
  readonly changed: boolean;
  readonly save: () => void;
  /** Takes the promise off; null while there is none. */
  readonly remove: (() => void) | null;
}

export function usePromiseForm(
  customerId: string,
  /** The day they promised before; null when they named none. */
  was: number | null,
  now: () => number,
  onDone: (said: string) => void,
): PromiseForm {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const [picked, setPicked] = useState<number | null>(null);
  const at = now();
  // A day gone by cannot be promised again, so the field asks for a new one.
  const day = picked ?? (was !== null && promiseDayOk(was, at) ? was : null);
  const changed = picked !== null && picked !== was;
  const keep = (promisedOn: number | null, said: string): void => {
    void runner
      .run(() => runtime.run('recordPaymentPromise', { customerId, promisedOn }))
      .then((result) => {
        if (result !== undefined) onDone(said);
      });
  };
  const { today, offsetMs } = dayClock(at);
  const ahead = day === null ? null : storeDay(day, offsetMs) - today;
  return {
    runner,
    day,
    setDay: setPicked,
    quick: {
      options: QUICK_DAYS.map(({ value, label }) => ({ value, label: tsales(label) })),
      value: QUICK_DAYS.find((one) => one.days === ahead)?.value ?? null,
      pick: (value) => {
        const chosen = QUICK_DAYS.find((one) => one.value === value);
        if (chosen !== undefined) setPicked(at + chosen.days * DAY_MS);
      },
    },
    before:
      was === null || promiseDayOk(was, at)
        ? null
        : tsales('sales.billing.promiseBefore', { date: formatDayInText(was) }),
    now: at,
    max: lastPromiseDay(at),
    changed,
    save: () => {
      if (changed) keep(picked, tsales('sales.billing.promiseSaved'));
    },
    remove: was === null ? null : () => keep(null, tsales('sales.billing.promiseRemoved')),
  };
}
