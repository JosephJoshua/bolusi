// Monthly costs ("Biaya rutin", owner decision 2026-12-16), the same on the phone and the PC: the
// owner's list and form, and what Perlu dicek reads and does with a month still to pay. Each app
// only draws them. Recording a month opens Kas's store-cost form filled in, because a store cost
// is saved with its receipt photo like any other.
import { formatMoney } from '@bolusi/i18n';
import { storeDayOf } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { categoryChoices, useMoneyCategories } from './category-settings.js';
import { MONEY_PERMISSION } from './constants.js';
import { tm } from './i18n.js';
import type { CostPrefill } from './kas.js';
import { lengthText, monthsText, monthText } from './cost-months-text.js';
import {
  addMonths,
  RECURRING_EVERY,
  recurringFallsIn,
  recurringNextMonth,
  type RecurringEveryMonths,
} from './recurring-machine.js';
import {
  MAX_RECURRING_NAME,
  RECURRING_DUE_DAY_MAX,
  type RecurringCost,
  type RecurringDue,
} from './recurring.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyPort } from './runtime.js';

export { MAX_RECURRING_NAME, RECURRING_DUE_DAY_MAX };
export type { RecurringCost, RecurringDue };

/** Whether this person lists the store's monthly costs and skips a month of one. */
export function keepsRecurringCosts(reader: {
  hasPermission(permissionId: string): boolean;
}): boolean {
  return reader.hasPermission(MONEY_PERMISSION.manageAccounts);
}

/** The store's monthly costs, as the owner's list shows them; null until read. */
export function useRecurringCosts(): readonly RecurringCost[] | null {
  const costs = useMoneyQuery(
    async (rt) => (await rt.query('recurringCosts', {})).rows as readonly RecurringCost[],
    'money.recurringCosts',
  );
  return costs.status === 'ready' ? costs.data : null;
}

/** Kept on one line where the text wraps. */
const unbroken = (text: string): string => text.replaceAll(' ', '\u00a0');

/**
 * "Rp 2.000.000 · tiap tanggal 5", "Rp 36.000.000 · tiap 1 tahun, berikutnya 5 Januari 2027": what
 * a cost comes to and when it falls due.
 */
export function recurringLine(cost: RecurringCost): string {
  if (cost.everyMonths !== 1) {
    const next = monthText(recurringNextMonth(cost, Date.now()));
    return tm('money.recurring.lineEvery', {
      amount: formatMoney(cost.amount),
      every: unbroken(lengthText(cost.everyMonths)),
      date: unbroken(`${String(cost.dueDay)} ${next}`),
    });
  }
  return tm('money.recurring.line', { amount: formatMoney(cost.amount), day: cost.dueDay });
}

/** A month still to pay as Perlu dicek names it: what, which month, how much, since when. */
export function recurringDueCopy(due: RecurringDue): {
  readonly title: string;
  readonly month: string;
  readonly amount: string;
  readonly since: string;
  readonly dueDate: string;
} {
  // "28 Juni 2026": the month in words reads more easily than 28/06/2026.
  const dueDate = `${String(due.cost.dueDay)} ${monthText(due.month)}`;
  return {
    title: due.cost.name,
    month: monthText(due.month),
    amount: formatMoney(due.cost.amount),
    since: tm('money.recurring.dueOn', { date: dueDate }),
    dueDate,
  };
}

/** The store-cost form's starting point for a month: the cost's name, amount and category. */
export function recurringPrefill(due: RecurringDue): CostPrefill {
  const { everyMonths } = due.cost;
  // Paid every 3, 6 or 12 months, it pays for the months until the next time.
  const months = everyMonths === 1 ? null : { from: due.month, count: everyMonths };
  return {
    amountRp: due.cost.amount,
    reason: tm('money.recurring.reason', {
      name: due.cost.name,
      month: months === null ? monthText(due.month) : monthsText(months),
    }),
    months,
    categoryId: due.cost.category,
    recurring: { id: due.cost.id, month: due.month },
  };
}

/** Whether its due day has passed, this month's too. */
export function isLate(due: Pick<RecurringDue, 'dueOn'>, now: number): boolean {
  return due.dueOn < storeDayOf(now);
}

/**
 * An owner skips a month that needs no record here (paid elsewhere, or waived). Perlu dicek runs it
 * through the money port it reads with, so it takes that port.
 */
export function useSkipRecurringMonth(
  runtime: Pick<MoneyPort, 'run'>,
  onDone: (due: RecurringDue) => void,
) {
  const runner = useActionRunner();
  return {
    runner,
    skip: (due: RecurringDue): void =>
      void runner
        .run(() => runtime.run('skipRecurringMonth', { id: due.cost.id, month: due.month }))
        .then((result) => {
          if (result !== undefined) onDone(due);
        }),
  };
}

/** Why the form cannot be saved yet, by key; null when it can. */
type RecurringProblem =
  | 'money.recurring.missingName'
  | 'money.recurring.missingAmount'
  | 'money.recurring.badDay'
  | 'money.recurring.missingMonth'
  | 'money.move.hintCategory'
  | null;

/** The owner's form for a monthly cost: its name, category, amount and due day; and stopping it. */
export function useRecurringForm(cost: RecurringCost | null, onDone: (notice: string) => void) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const lists = useMoneyCategories();
  const categories = categoryChoices('expense', lists);
  const [name, setName] = useState(cost?.name ?? '');
  // Undefined until one is picked for a new cost; null for "Lainnya".
  const [category, setCategory] = useState<string | null | undefined>(cost?.category);
  const [digits, setDigits] = useState(cost === null ? '' : String(cost.amount));
  const [dayText, setDayText] = useState(cost === null ? '1' : String(cost.dueDay));
  const amount = digits === '' ? null : Number(digits);
  const day = /^\s*\d{1,2}\s*$/.test(dayText) ? Number(dayText.trim()) : null;
  const dueDay = day !== null && day >= 1 && day <= RECURRING_DUE_DAY_MAX ? day : null;
  const [every, setEvery] = useState<RecurringEveryMonths>(cost?.everyMonths ?? 1);
  const [opened] = useState(() => ({
    now: Date.now(),
    month: cost === null || cost.everyMonths === 1 ? null : recurringNextMonth(cost, Date.now()),
  }));
  const [monthPicked, setMonth] = useState(opened.month);
  // The months it could next be paid in: one whole round from the next due day on.
  const soonest = recurringNextMonth(
    { everyMonths: 1, dueMonth: null, dueDay: dueDay ?? 1 },
    opened.now,
  );
  const months = Array.from({ length: every }, (_, index) => addMonths(soonest, index));
  // Another due day or length moves the round; the month picked keeps its place in it.
  const month =
    every === 1 || monthPicked === null
      ? null
      : (months.find((one) =>
          recurringFallsIn({ everyMonths: every, dueMonth: monthPicked }, one),
        ) ?? null);
  const problem: RecurringProblem =
    name.trim() === ''
      ? 'money.recurring.missingName'
      : amount === null || amount === 0
        ? 'money.recurring.missingAmount'
        : dueDay === null
          ? 'money.recurring.badDay'
          : every !== 1 && month === null
            ? 'money.recurring.missingMonth'
            : category === undefined
              ? 'money.move.hintCategory'
              : null;
  const typed =
    problem !== null || amount === null || dueDay === null || category === undefined
      ? null
      : { name: name.trim(), category, amount, dueDay, everyMonths: every, dueMonth: month };
  const save = (active: boolean): void => {
    // Stopping needs nothing filled in: with a mistake in the form, it stops as it was saved.
    const fields =
      typed ??
      (active || cost === null
        ? null
        : {
            name: cost.name,
            category: cost.category,
            amount: cost.amount,
            dueDay: cost.dueDay,
            everyMonths: cost.everyMonths,
            dueMonth: cost.dueMonth,
          });
    if (fields === null) return;
    void runner
      .run(() =>
        runtime.run('saveRecurringCost', {
          ...(cost === null ? {} : { id: cost.id }),
          ...fields,
          active,
        }),
      )
      .then((result) => {
        if (result === undefined) return;
        onDone(
          tm(
            !active
              ? 'money.recurring.stopped'
              : cost === null
                ? 'money.recurring.added'
                : 'money.recurring.saved',
            { name: fields.name },
          ),
        );
      });
  };
  return {
    runner,
    title: cost === null ? tm('money.recurring.new') : cost.name,
    name,
    setName,
    categories,
    category,
    setCategory,
    digits,
    setDigits,
    dayText,
    setDayText,
    dueDay: dueDay ?? 1,
    setDueDay: (next: number) =>
      setDayText(String(Math.min(RECURRING_DUE_DAY_MAX, Math.max(1, next)))),
    everyChoices: RECURRING_EVERY.map((value) => ({
      value: String(value),
      label: lengthText(value),
    })),
    every: String(every),
    setEvery: (value: string) =>
      setEvery(RECURRING_EVERY.find((one) => String(one) === value) ?? 1),
    /** The months it may next be paid in; none for one paid every month. */
    monthChoices: every === 1 ? [] : months.map((value) => ({ value, label: monthText(value) })),
    month,
    pickMonth: (value: string) => setMonth(value),
    problem,
    dirty:
      every !== (cost?.everyMonths ?? 1) ||
      monthPicked !== opened.month ||
      name !== (cost?.name ?? '') ||
      category !== cost?.category ||
      digits !== (cost === null ? '' : String(cost.amount)) ||
      dayText !== (cost === null ? '1' : String(cost.dueDay)),
    /** Saves it reminding every month (and starts a stopped one again). */
    submit: () => save(true),
    /** Stops a listed cost reminding; its past months stay as they were. */
    stop: cost === null || !cost.active ? null : () => save(false),
    stopped: cost !== null && !cost.active,
  };
}
