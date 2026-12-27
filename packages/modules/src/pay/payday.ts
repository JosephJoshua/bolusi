// Payday ("Tanggal gajian"): one day a month for the whole business, set by an owner. Pay slips a few
// days in some months, and comes a few days early in others, so a payday is paid by whichever payout
// is for its month, on whatever day that was handed over.

import { storeDayOf, zStoreDay, type StaffAway } from '@bolusi/schemas';
import { z } from 'zod';

/** The last day of any month: 31 in the setting is "akhir bulan". */
export const PAYDAY_MONTH_END = 31;
/** A payday longer ago than this with nothing paid was paid outside Bolusi. */
export const PAYDAY_SLIP_DAYS = 10;
/** From this day on, pay handed over is the running month's, come early; before it, last month's. */
const EARLY_FROM = 21;

const DAY_MS = 86_400_000;

/** The payday of a month (0 for January, and past December into the next year). */
function paydayIn(year: number, month: number, payday: number): string {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(payday, last))).toISOString().slice(0, 10);
}

/** The month pay handed over on `day` is for. The same day of any month, so no month is passed over. */
export function monthPaidOn(day: string): string {
  const running = day.slice(0, 7);
  return Number(day.slice(8)) >= EARLY_FROM ? running : addMonths(running, -1);
}

/**
 * The paydays someone is still to be paid on, up to `until`: a past one within the slip that
 * nothing was paid for yet, then those to come. `paidMonths` are the months of their payouts, and
 * `since` the day their pay was first set: a payday before that, or for a month before that one,
 * owes them nothing.
 */
export function paydaysToCome(input: {
  readonly payday: number;
  readonly today: string;
  readonly until: string;
  readonly paidMonths: readonly string[];
  readonly since: string;
  /** When they did not work at the store: a month spent away owes them nothing. */
  readonly away?: readonly StaffAway[] | undefined;
}): readonly string[] {
  const { today, until, paidMonths, since } = input;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7)) - 1;
  const from = (day: string, by: number) =>
    new Date(Date.parse(day) + by * DAY_MS).toISOString().slice(0, 10);
  const days: string[] = [];
  for (let ahead = -1; ; ahead += 1) {
    const day = paydayIn(year, month + ahead, input.payday);
    if (day > until) return days;
    // Longer ago than pay slips, it was paid outside Bolusi.
    if (from(day, PAYDAY_SLIP_DAYS) < today || day < since) continue;
    const paidFor = monthPaidOn(day);
    if (paidFor < since.slice(0, 7) || paidMonths.includes(paidFor)) continue;
    if (awayAllMonth(input.away, paidFor)) continue;
    days.push(day);
  }
}

/** How many months back a payout may still be made for (`payableMonth`, rules.ts). */
export const PAYABLE_MONTHS_BACK = 2;

/** How long after leaving a store someone may still be paid the months they worked there. */
export const LEAVER_PAYABLE_MONTHS = 12;

/** The month `by` months from `month` (`2026-12`). */
export function addMonths(month: string, by: number): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

/** The moment `month` ends at the store (WIT, UTC+9): the first of the next one. */
export function monthEnd(month: string): number {
  return Date.parse(`${addMonths(month, 1)}-01T00:00:00+09:00`);
}

/** One person's payouts that stand, as the month to pay is worked out from them. */
export interface PaidMonth {
  readonly month: string;
  /** The store day it was paid. */
  readonly paidOn: string;
}

/** What the month to pay is worked out from. */
export interface PayHistory {
  /** The store day their pay was first set; null while it never was. */
  readonly since: string | null;
  readonly paid: readonly PaidMonth[];
  /** When they did not work at this store. */
  readonly away?: readonly StaffAway[] | undefined;
  /** Commission or a bonus still waits for them, though their last month here is paid. */
  readonly owed?: boolean;
}

/** Whether someone was away from the store from before `month` began until after it ended. */
export function awayAllMonth(away: readonly StaffAway[] | undefined, month: string): boolean {
  return (away ?? []).some(
    ({ from, to }) =>
      storeDayOf(from) < `${month}-01` && (to === null || storeDayOf(to).slice(0, 7) > month),
  );
}

/** Whether someone left the store in `month` or before it, and has not come back. */
export function leftBy(away: readonly StaffAway[] | undefined, month: string): boolean {
  const left = leftAt(away);
  return left !== null && storeDayOf(left).slice(0, 7) <= month;
}

/**
 * Someone who no longer works at a store: their last day, whether another store has them now, and
 * whether one did after this one (`later`), also when they have left that one since.
 */
export const zDeparted = z
  .object({ lastDay: zStoreDay, elsewhere: z.boolean(), later: z.boolean() })
  .strict();
export type Departed = z.output<typeof zDeparted>;

/** How someone left the store by `at` (their whereabouts as the server tells them), if they did. */
export function departedBy(
  who: { readonly away?: readonly StaffAway[] | undefined } & {
    readonly excused?: readonly StaffAway[] | undefined;
  },
  at: number,
): Departed | null {
  const left = leftAt(who.away);
  if (left === null || left > at) return null;
  return {
    lastDay: storeDayOf(left),
    elsewhere: (who.excused ?? []).some(({ to }) => to === null),
    later: (who.excused ?? []).some(({ to }) => to === null || to > left),
  };
}

/** When someone who works at the store no longer left it; null while they work there. */
function leftAt(away: readonly StaffAway[] | undefined): number | null {
  return (away ?? []).find(({ to }) => to === null)?.from ?? null;
}

/**
 * The months a payout may be for on `today`, oldest first: the running one and the two before. For
 * someone who left the store within the year, also the last three they worked there: their pay is
 * owed until it is handed over.
 */
function payableMonths(today: string, away: readonly StaffAway[] | undefined): readonly string[] {
  const running = today.slice(0, 7);
  const usual = addMonths(running, -PAYABLE_MONTHS_BACK);
  const left = leftAt(away);
  const last = left === null ? running : storeDayOf(left).slice(0, 7);
  const first =
    last < addMonths(running, -LEAVER_PAYABLE_MONTHS)
      ? usual
      : [usual, addMonths(last, -PAYABLE_MONTHS_BACK)].sort()[0]!;
  const months: string[] = [];
  for (let month = first; month <= running; month = addMonths(month, 1)) months.push(month);
  return months;
}

export const NO_PAY_HISTORY: PayHistory = { since: null, paid: [] };

/**
 * The month someone is paid for on `today`. Stores pay on the last day or the first days after, so
 * until pay for the running month could come early (`EARLY_FROM`), last month
 * is the one to pay while it is unpaid, and stays the one shown once paid this month. A month
 * before their pay was first set owes them nothing, nor does one they spent away from the store:
 * then it is the running one, or for whoever has not come back the first of their last months here
 * still unpaid. Commission
 * or a bonus that falls to someone gone after that month was paid is settled in the first month due
 * since they left, with no salary (`monthPays`).
 */
export function dueMonth(today: string, history: PayHistory): string {
  const worked = workedMonthDue(today, history);
  const isPaid = (month: string): boolean => history.paid.some((one) => one.month === month);
  if (history.owed !== true || !isPaid(worked)) return worked;
  const running = today.slice(0, 7);
  return (
    [dueByDay(today, history), addMonths(running, -1), running].find(
      (month) => awayAllMonth(history.away, month) && !isPaid(month),
    ) ?? worked
  );
}

function workedMonthDue(today: string, history: PayHistory): string {
  const due = dueByDay(today, history);
  if (!awayAllMonth(history.away, due)) return due;
  const months = payableMonths(today, history.away);
  const worked = months.filter((month) => !awayAllMonth(history.away, month));
  const last = worked.at(-1) ?? due;
  // Never paid here though they worked here before all of these: only their last pay is certain.
  if (history.paid.length === 0 && (history.since ?? '') < months[0]!) return last;
  return monthsLeftUnpaid(today, history, false)[0] ?? last;
}

function dueByDay(today: string, { since, paid }: PayHistory): string {
  const running = today.slice(0, 7);
  const last = addMonths(running, -1);
  if (since === null || since.slice(0, 7) > last) return running;
  if (monthPaidOn(today) === running) return running;
  const before = paid.filter((one) => one.month === last);
  return before.length === 0 || before.some((one) => one.paidOn >= `${running}-01`)
    ? last
    : running;
}

export interface PayMonthDue {
  /** The month Gaji opens on. */
  readonly month: string;
  /** Each person's own month: `month`, but for whoever has no pay in it. */
  readonly people: readonly { readonly userId: string; readonly month: string }[];
}

/**
 * The month Gaji opens on: last month while any of the store's people (`active`) is still to be
 * paid for it, or was these days; else the running one. So whoever was already paid before the
 * month ended stands beside those who were not, for the same month. Someone who left has a month
 * of their own, but does not open Gaji on last month.
 */
export function payMonthDue(
  today: string,
  active: readonly string[],
  histories: ReadonlyMap<string, PayHistory>,
): PayMonthDue {
  const due = (id: string): string => dueMonth(today, histories.get(id) ?? NO_PAY_HISTORY);
  const month = active.map(due).reduce((a, b) => (b < a ? b : a), today.slice(0, 7));
  const people = [...histories].map(([userId, { paid, owed }]) => ({
    userId,
    // Someone gone who is still owed is not settled by the month they were paid with the rest.
    month: owed !== true && paid.some((one) => one.month === month) ? month : due(userId),
  }));
  return { month, people };
}

/** Each person's own month by id, as `payPeople` takes them. */
export function monthsById(due: PayMonthDue): Record<string, string> {
  return Object.fromEntries(due.people.map((one) => [one.userId, one.month]));
}

/**
 * The months still open for a payout on `today`, oldest first: none that is paid, none they
 * spent away from the store, and none before
 * the month ahead of the one their pay was first set in (a store starting on Bolusi may owe that
 * one). With PPh 21 on, a month of a year December already settled is closed: its tax would be
 * left out of the settlement.
 */
export function unpaidMonths(
  today: string,
  { since, paid, away }: PayHistory,
  taxOn: boolean,
): readonly string[] {
  if (since === null) return [];
  const first = addMonths(since.slice(0, 7), -1);
  const isPaid = (month: string): boolean => paid.some((one) => one.month === month);
  return payableMonths(today, away)
    .filter((month) => month >= first && !isPaid(month) && !awayAllMonth(away, month))
    .filter((month) => !taxOn || !isPaid(`${month.slice(0, 4)}-12`));
}

/**
 * The months someone who left worked here and is still owed (`unpaidMonths`): after the last one
 * they were paid for, since pay for a later month settles those before it, and none before their
 * pay was first set.
 */
export function monthsLeftUnpaid(
  today: string,
  history: PayHistory,
  taxOn: boolean,
): readonly string[] {
  const since = history.since?.slice(0, 7);
  if (since === undefined || leftAt(history.away) === null) return [];
  const last =
    history.paid
      .map((one) => one.month)
      .sort()
      .at(-1) ?? '';
  return unpaidMonths(today, history, taxOn).filter((month) => month >= since && month > last);
}
