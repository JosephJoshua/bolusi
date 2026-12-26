// "Peralatan dan pinjaman": the owners' guided entries (books.ts) as the phone and the PC show them,
// the same lists and forms on both. Each app only draws them.
import { formatDay, formatDayInText, formatMoney } from '@bolusi/i18n';
import { storeDayOf, type TaxPayment } from '@bolusi/schemas';
import { useState } from 'react';

import { dayStart } from '../screen-kit/days.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import type { BookEntryRow } from './book-entries.js';
import { lateNote } from './kas.js';
import { BOOK_OPENING, BOOK_OWNER, MAX_LIFE_MONTHS, wornDown, type BookKind } from './books.js';
import { MAX_REASON, paymentAccountIdOf, paymentAccountRef } from './constants.js';
import { monthText } from './cost-months-text.js';
import { tm, type MoneyKey } from './i18n.js';
import { useLateDay, type LateDayField } from './late-day.js';
import { nextInstallment, type Installment, type LoanDue } from './loan-due.js';
import { rupiah } from './payment-entry.js';
import type { PaymentAccountRow } from './queries.js';
import { RECURRING_DUE_DAY_MAX } from './recurring.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';

/** A store's entries and its bank accounts. */
export interface Books {
  readonly entries: readonly BookEntryRow[];
  readonly banks: readonly PaymentAccountRow[];
}

/** This store's, kept live; null until both are read. */
export function useBooks(): Books | null {
  const state = useMoneyQuery(
    async (rt) => ({
      entries: (await rt.query('bookEntries', { includeVoided: true })).rows,
      banks: (await rt.query('paymentAccounts', { includeInactive: true })).rows.filter(
        (row) => row.kind === 'transfer',
      ),
    }),
    'books',
  );
  return state.status === 'ready' ? state.data : null;
}

/** How each list on the page is headed, and what its add button records. */
export const BOOK_SECTIONS = [
  { id: 'equipment', title: 'money.book.equipment', add: 'equipment_bought' },
  { id: 'loans', title: 'money.book.loans', add: 'loan_received' },
  { id: 'banks', title: 'money.book.banks', add: 'opening_balance' },
] as const satisfies readonly {
  id: string;
  title: MoneyKey;
  add: BookKind;
}[];
export type BookSectionId = (typeof BOOK_SECTIONS)[number]['id'];

const SECTION_OF: Readonly<Record<BookKind, BookSectionId | null>> = {
  equipment_bought: 'equipment',
  loan_received: 'loans',
  loan_paid: null,
  opening_balance: 'banks',
  // Listed with its month on Laporan, Pajak (tax-payments.tsx).
  tax_paid: null,
};

/** Where an entry's money came from, in words. */
export function sourceLabel(account: string, banks: readonly PaymentAccountRow[]): string {
  const source = paymentAccountIdOf(account);
  if (source !== null) return banks.find((bank) => bank.id === source)?.name ?? '';
  return account === 'owner_capital'
    ? tm('money.book.source.owner')
    : tm('money.book.source.opening');
}

/** One entry on the page: what it is, its figure now, and a line of facts. */
export interface BookRow {
  readonly entry: BookEntryRow;
  readonly title: string;
  /** Equipment's value now, a loan's balance, a bank's starting balance. */
  readonly figure: string;
  /** What the figure is ("Nilai sekarang", "Sisa"). */
  readonly figureLabel: string;
  readonly facts: string;
}

const dayAt = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** A loan's next instalment, late or to come. */
function nextOf(
  loan: BookEntryRow,
  entries: readonly BookEntryRow[],
  now: number,
): Installment | null {
  if (loan.due === null) return null;
  const today = storeDayOf(now);
  return nextInstallment(
    {
      due: loan.due,
      from: loan.dueFrom ?? today,
      owed: loan.owed ?? 0,
      payments: entries
        .filter((other) => other.loanId === loan.id && other.voidedAt === null)
        .map((other) => ({
          day: storeDayOf(other.createdAt),
          amount: other.amount + other.interest,
        })),
    },
    today,
  );
}

function rowOf(entry: BookEntryRow, { entries, banks }: Books, now: number): BookRow {
  const when = formatDayInText(entry.createdAt);
  switch (entry.kind) {
    case 'equipment_bought': {
      const worn = wornDown(
        { amount: entry.amount, lifeMonths: entry.lifeMonths ?? 1, at: entry.createdAt },
        now,
      );
      return {
        entry,
        title: entry.name ?? '',
        figure: formatMoney(entry.amount - worn),
        figureLabel: tm('money.book.valueNow'),
        facts: tm('money.book.equipmentFacts', {
          amount: formatMoney(entry.amount),
          months: entry.lifeMonths ?? 0,
          date: when,
        }),
      };
    }
    case 'loan_received': {
      const next = nextOf(entry, entries, now);
      return {
        entry,
        title: entry.name ?? '',
        figure: formatMoney(entry.owed ?? 0),
        figureLabel: tm(entry.owed === 0 ? 'money.book.paidOff' : 'money.book.owed'),
        facts:
          next === null
            ? tm('money.book.loanFacts', { amount: formatMoney(entry.amount), date: when })
            : tm(next.dueOn < storeDayOf(now) ? 'money.book.due.late' : 'money.book.due.next', {
                amount: formatMoney(next.amount),
                date: formatDayInText(dayAt(next.dueOn)),
              }),
      };
    }
    default:
      return {
        entry,
        title: sourceLabel(entry.account, banks),
        figure: formatMoney(entry.amount),
        figureLabel: tm('money.book.startedWith'),
        facts: tm('money.book.asOf', { date: when }),
      };
  }
}

export interface BookSection {
  readonly id: BookSectionId;
  readonly title: string;
  /** What its button records; null where there is nothing left to record. */
  readonly add: BookKind | null;
  readonly addLabel: string;
  readonly rows: readonly BookRow[];
  /** What an empty list says. */
  readonly empty: string;
}

/** The bank accounts in use that have no starting balance yet. */
function unstarted(
  entries: readonly BookEntryRow[],
  banks: readonly PaymentAccountRow[],
): readonly PaymentAccountRow[] {
  const started = new Set(
    entries
      .filter((entry) => entry.kind === 'opening_balance' && entry.voidedAt === null)
      .map((entry) => paymentAccountIdOf(entry.account)),
  );
  return banks.filter((bank) => bank.active && !started.has(bank.id));
}

/** The page's lists: live entries only; a cancelled one is gone from them. */
export function bookSections(
  entries: readonly BookEntryRow[],
  banks: readonly PaymentAccountRow[],
  now: number,
): BookSection[] {
  const noBank = !banks.some((bank) => bank.active);
  return BOOK_SECTIONS.map((section) => ({
    id: section.id,
    title: tm(section.title),
    add:
      section.add === 'opening_balance' && unstarted(entries, banks).length === 0
        ? null
        : section.add,
    addLabel: tm(`money.book.add.${section.id}`),
    empty: tm(
      section.id === 'banks' && noBank ? 'money.book.noBank' : `money.book.empty.${section.id}`,
    ),
    rows: entries
      .filter((entry) => entry.voidedAt === null && SECTION_OF[entry.kind] === section.id)
      .map((entry) => rowOf(entry, { entries, banks }, now)),
  }));
}

/** The day an entry counts from, and when it was written down if that was later. */
const dated = (entry: BookEntryRow): string =>
  entry.recordedAt === null
    ? formatDay(entry.createdAt)
    : `${formatDay(entry.createdAt)} · ${lateNote(entry.recordedAt)}`;

/** One payment on a loan's detail: when, what it paid in all, and how that splits. */
export interface LoanPayment {
  readonly entry: BookEntryRow;
  readonly date: string;
  readonly total: string;
  /** "Pokok … · Bunga …", or null when it paid no interest. */
  readonly split: string | null;
}

/** A loan's payments, newest first, as its detail lists them. */
export function loanPayments(
  entries: readonly BookEntryRow[],
  loanId: string,
): readonly LoanPayment[] {
  return entries
    .filter((entry) => entry.kind === 'loan_paid' && entry.loanId === loanId)
    .map((entry) => ({
      entry,
      date: dated(entry),
      total: formatMoney(entry.amount + entry.interest),
      split:
        entry.interest === 0
          ? null
          : tm('money.book.paymentSplit', {
              amount: formatMoney(entry.amount),
              interest: formatMoney(entry.interest),
            }),
    }));
}

/** What cancelling an entry does; a month's tax says which month and how much. */
export const bookVoidExplain = (entry: BookEntryRow): string =>
  entry.taxMonth === null
    ? tm('money.book.voidExplain')
    : tm('money.book.tax.voidExplain', {
        month: monthText(entry.taxMonth),
        amount: formatMoney(entry.amount),
      });

/** What cancelling an entry is called; one that others rest on (a loan with payments) has none. */
export function bookVoidLabel(
  entry: BookEntryRow,
  entries: readonly BookEntryRow[],
): string | null {
  if (
    entry.kind === 'loan_received' &&
    entries.some(
      (other) => other.kind === 'loan_paid' && other.loanId === entry.id && other.voidedAt === null,
    )
  ) {
    return null;
  }
  return tm(VOID_LABEL[entry.kind]);
}

const VOID_LABEL: Readonly<Record<BookKind, MoneyKey>> = {
  equipment_bought: 'money.book.voidKind.equipment',
  loan_received: 'money.book.voidKind.loan',
  loan_paid: 'money.book.voidKind.payment',
  opening_balance: 'money.book.voidKind.bank',
  tax_paid: 'money.book.voidKind.tax',
};

/** Where money for an entry can come from: a bank account, the owner, or before Bolusi. */
type BookSourceKind = 'bank' | typeof BOOK_OWNER | typeof BOOK_OPENING;

const SOURCES: Readonly<Record<BookKind, readonly BookSourceKind[]>> = {
  equipment_bought: ['bank', BOOK_OWNER, BOOK_OPENING],
  loan_received: ['bank', BOOK_OPENING],
  loan_paid: ['bank', BOOK_OWNER],
  opening_balance: ['bank'],
  tax_paid: ['bank', BOOK_OWNER],
};

const SOURCE_LABEL: Readonly<Record<typeof BOOK_OWNER | typeof BOOK_OPENING, MoneyKey>> = {
  owner: 'money.book.source.owner',
  opening: 'money.book.source.opening',
};

export interface BookForm {
  readonly title: string;
  readonly runner: ActionRunner;
  /** Equipment and loans are named; a payment and a bank balance are not. */
  readonly named: boolean;
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly nameLabel: string;
  readonly nameError: string | null;
  readonly amountLabel: string;
  readonly amount: string;
  readonly setAmount: (digits: string) => void;
  readonly amountError: string | null;
  /** A loan payment's interest, beside what pays the loan down. */
  readonly interest: string | null;
  readonly setInterest: (digits: string) => void;
  /** A new loan's monthly instalment, which may be left empty. */
  readonly due: LoanDueFields | null;
  /** Equipment's months of use. */
  readonly months: string | null;
  readonly setMonths: (digits: string) => void;
  readonly monthsLabel: string;
  readonly monthsError: string | null;
  /**
   * Where the money came from or went, each bank account by name, then the owner's own money or
   * before Bolusi: none to choose when only one is possible.
   */
  readonly sources: readonly { readonly value: string; readonly label: string }[];
  readonly source: string | null;
  readonly setSource: (source: string) => void;
  readonly sourceLabel: string;
  readonly sourceError: string | null;
  /** The day it happened, which may be an earlier one; null for what was there before Bolusi. */
  readonly day: LateDayField | null;
  /**
   * Why no starting balance can be recorded: no bank account yet, or each has its own already. Null
   * when one can.
   */
  readonly noBank: string | null;
  /** What the typed figures come to (wear per month, a payment's total), over the save button. */
  readonly summary: string | undefined;
  readonly saveLabel: string;
  readonly dirty: boolean;
  readonly save: (onDone: (notice: string) => void) => void;
}

const SAVE: Readonly<Record<BookKind, MoneyKey>> = {
  equipment_bought: 'money.book.save.equipment',
  loan_received: 'money.book.save.loan',
  loan_paid: 'money.book.save.payment',
  opening_balance: 'money.book.save.bank',
  tax_paid: 'money.book.save.tax',
};

const SAVED: Readonly<Record<BookKind, MoneyKey>> = {
  equipment_bought: 'money.book.saved.equipment',
  loan_received: 'money.book.saved.loan',
  loan_paid: 'money.book.saved.payment',
  opening_balance: 'money.book.saved.bank',
  tax_paid: 'money.book.saved.tax',
};

const TITLE: Readonly<Record<BookKind, MoneyKey>> = {
  equipment_bought: 'money.book.form.equipment',
  loan_received: 'money.book.form.loan',
  loan_paid: 'money.book.form.payment',
  opening_balance: 'money.book.form.bank',
  tax_paid: 'money.book.form.tax',
};

/**
 * The form for one new entry of `kind`. A payment names its loan; a bank's starting balance is
 * offered only for banks that have none yet.
 */
export function useBookForm(
  kind: BookKind,
  books: Books,
  /** What it is for: the loan a payment is on, or a month's PPh final. */
  about: { readonly loan?: BookEntryRow | undefined; readonly tax?: TaxPayment | undefined } = {},
): BookForm {
  const { loan, tax } = about;
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const banks =
    kind === 'opening_balance'
      ? unstarted(books.entries, books.banks)
      : books.banks.filter((bank) => bank.active);
  const sources = SOURCES[kind].flatMap((source) =>
    source === 'bank'
      ? banks.map((bank) => ({ value: paymentAccountRef(bank.id), label: bank.name }))
      : [{ value: source, label: tm(SOURCE_LABEL[source]) }],
  );
  const [name, setName] = useState('');
  // What Bolusi counts for the month, which the owner may correct to what they paid.
  const counted = tax === undefined || tax.amount === 0 ? '' : String(tax.amount);
  const [amount, setAmount] = useState(counted);
  const [interest, setInterest] = useState('');
  const [months, setMonths] = useState('');
  // One choice is no choice; with several, the owner picks.
  const [source, setSource] = useState<string | null>(
    sources.length === 1 ? sources[0]!.value : null,
  );
  const [tried, setTried] = useState(false);
  const due = useLoanDueFields(null, false);
  const late = useLateDay();
  const named = kind === 'equipment_bought' || kind === 'loan_received';
  const before = source === BOOK_OPENING;
  const dated = kind !== 'opening_balance' && !before;
  const typedAmount = rupiah(amount) ?? 0;
  const typedInterest = rupiah(interest) ?? 0;
  const typedMonths = rupiah(months) ?? 0;
  const owed = loan?.owed ?? 0;

  const nameProblem = named && name.trim() === '' ? tm('money.book.problem.name') : null;
  const amountProblem =
    kind === 'loan_paid'
      ? typedAmount + typedInterest === 0
        ? tm('money.book.problem.payment')
        : typedAmount > owed
          ? tm('money.book.problem.aboveOwed', { owed: formatMoney(owed) })
          : null
      : typedAmount === 0
        ? tm('money.book.problem.amount')
        : null;
  const monthsProblem =
    kind !== 'equipment_bought'
      ? null
      : typedMonths < 1 || typedMonths > MAX_LIFE_MONTHS
        ? tm('money.book.problem.months', { max: MAX_LIFE_MONTHS })
        : null;
  const sourceProblem =
    source === null
      ? tm(kind === 'loan_received' ? 'money.book.problem.into' : 'money.book.problem.source')
      : null;
  const problems = [
    nameProblem,
    amountProblem,
    monthsProblem,
    sourceProblem,
    ...(kind === 'loan_received' ? [due.amountProblem, due.dayProblem] : []),
  ];

  const amountLabel = ((): string => {
    switch (kind) {
      case 'equipment_bought':
        return tm(before ? 'money.book.amount.equipmentNow' : 'money.book.amount.equipment');
      case 'loan_received':
        return tm(before ? 'money.book.amount.loanOwed' : 'money.book.amount.loan');
      case 'loan_paid':
        return tm('money.book.amount.principal');
      case 'tax_paid':
        return tm('money.book.amount.tax');
      default:
        return tm('money.book.amount.bank');
    }
  })();
  const summary = ((): string | undefined => {
    switch (kind) {
      case 'equipment_bought':
        return typedAmount > 0 && monthsProblem === null
          ? tm('money.book.wear', {
              amount: formatMoney(Math.round(typedAmount / typedMonths)),
            })
          : undefined;
      case 'loan_paid':
        return typedAmount + typedInterest > 0 && amountProblem === null
          ? tm('money.book.paymentTotal', { owed: formatMoney(owed - typedAmount) })
          : tm('money.book.owedNow', { owed: formatMoney(owed) });
      default:
        return undefined;
    }
  })();

  const save = (onDone: (notice: string) => void): void => {
    setTried(true);
    if (problems.some((problem) => problem !== null)) return;
    const entry = {
      kind,
      ...(named ? { name: name.trim() } : {}),
      amount: typedAmount,
      source: source!,
      ...(kind === 'equipment_bought' ? { lifeMonths: typedMonths } : {}),
      ...(kind === 'loan_paid' ? { loanId: loan!.id, interest: typedInterest } : {}),
      ...(kind === 'tax_paid' ? { taxMonth: tax!.month } : {}),
      ...(dated ? { on: late.on } : {}),
    };
    void runner
      .run(() =>
        runtime.run('recordBookEntry', {
          entry,
          ...(kind === 'loan_received' && due.typed !== null ? { due: due.typed } : {}),
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone(tm(SAVED[kind]));
      });
  };

  return {
    title: tm(TITLE[kind], {
      name: loan?.name ?? '',
      month: tax === undefined ? '' : monthText(tax.month),
    }),
    runner,
    named,
    name,
    setName,
    nameLabel: tm(kind === 'loan_received' ? 'money.book.name.loan' : 'money.book.name.equipment'),
    nameError: tried ? nameProblem : null,
    amountLabel,
    amount,
    setAmount,
    amountError: tried ? amountProblem : null,
    interest: kind === 'loan_paid' ? interest : null,
    setInterest,
    due: kind === 'loan_received' ? due.fields(tried) : null,
    months: kind === 'equipment_bought' ? months : null,
    setMonths,
    monthsLabel: tm(before ? 'money.book.months.left' : 'money.book.months.life'),
    monthsError: tried ? monthsProblem : null,
    sources: sources.length < 2 && kind !== 'opening_balance' ? [] : sources,
    noBank:
      sources.length > 0
        ? null
        : tm(books.banks.some((bank) => bank.active) ? 'money.book.allBanks' : 'money.book.noBank'),
    source,
    setSource,
    sourceLabel: tm(kind === 'loan_received' ? 'money.book.source.into' : 'money.book.source.from'),
    sourceError: tried ? sourceProblem : null,
    // Nothing is paid on a loan before it was taken.
    day: !dated
      ? null
      : loan === undefined
        ? late.field
        : { ...late.field, min: Math.max(late.field.min, dayStart(storeDayOf(loan.createdAt))) },
    // A missing answer may be scrolled out of sight, so it is said beside the save too.
    summary: (tried ? problems.find((problem) => problem !== null) : null) ?? summary,
    saveLabel: tm(SAVE[kind]),
    dirty:
      name !== '' ||
      amount !== counted ||
      interest !== '' ||
      due.dirty ||
      months !== '' ||
      (dated && late.on !== null) ||
      (sources.length > 1 && source !== null),
    save,
  };
}

/** The two fields a loan's instalment is typed in. */
export interface LoanDueFields {
  readonly amount: string;
  readonly setAmount: (digits: string) => void;
  readonly amountError: string | null;
  readonly day: string;
  readonly setDay: (digits: string) => void;
  readonly dayError: string | null;
}

/** Both fields filled, or, unless `required`, neither. */
function useLoanDueFields(saved: LoanDue | null, required: boolean) {
  const [amount, setAmount] = useState(saved === null ? '' : String(saved.installment));
  const [day, setDay] = useState(saved === null ? '' : String(saved.day));
  const typedAmount = rupiah(amount) ?? 0;
  const typedDay = rupiah(day) ?? 0;
  const wanted = required || typedAmount > 0 || day !== '';
  const amountProblem = wanted && typedAmount === 0 ? tm('money.book.problem.amount') : null;
  const dayProblem =
    wanted && (typedDay < 1 || typedDay > RECURRING_DUE_DAY_MAX)
      ? tm('money.recurring.badDay')
      : null;
  return {
    amountProblem,
    dayProblem,
    typed:
      wanted && amountProblem === null && dayProblem === null
        ? { day: typedDay, installment: typedAmount }
        : null,
    dirty:
      amount !== (saved === null ? '' : String(saved.installment)) ||
      day !== (saved === null ? '' : String(saved.day)),
    fields: (tried: boolean): LoanDueFields => ({
      amount,
      setAmount,
      amountError: tried ? amountProblem : null,
      day,
      setDay: (text) => setDay(text.replace(/\D/g, '').slice(0, 2)),
      dayError: tried ? dayProblem : null,
    }),
  };
}

export interface LoanDueForm {
  readonly title: string;
  readonly runner: ActionRunner;
  readonly due: LoanDueFields;
  readonly dirty: boolean;
  readonly save: (onDone: (notice: string) => void) => void;
  /** Takes the instalment off; null while none is set. */
  readonly remove: ((onDone: (notice: string) => void) => void) | null;
}

/** Sets a loan's monthly instalment, changes it, or takes it off. */
export function useLoanDueForm(loan: BookEntryRow): LoanDueForm {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const [tried, setTried] = useState(false);
  const due = useLoanDueFields(loan.due, true);
  const send = (next: LoanDue | null, onDone: (notice: string) => void): void => {
    void runner
      .run(() => runtime.run('setLoanDue', { loanId: loan.id, due: next }))
      .then((result) => {
        if (result !== undefined) {
          onDone(tm(next === null ? 'money.book.due.removed' : 'money.book.due.saved'));
        }
      });
  };
  return {
    title: tm('money.book.due.title', { name: loan.name ?? '' }),
    runner,
    due: due.fields(tried),
    dirty: due.dirty,
    save: (onDone) => {
      setTried(true);
      if (due.typed !== null) send(due.typed, onDone);
    },
    remove: loan.due === null ? null : (onDone) => send(null, onDone),
  };
}

export interface BookVoid {
  readonly runner: ActionRunner;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  readonly reasonError: string | null;
  readonly maxReason: number;
  readonly save: (onDone: (notice: string) => void) => void;
}

/** Cancelling an entry recorded by mistake, with why. */
export function useBookVoid(entry: BookEntryRow): BookVoid {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const problem = reason.trim() === '' ? tm('money.book.problem.reason') : null;
  return {
    runner,
    reason,
    setReason,
    reasonError: tried ? problem : null,
    maxReason: MAX_REASON,
    save: (onDone) => {
      setTried(true);
      if (problem !== null) return;
      void runner
        .run(() => runtime.run('voidBookEntry', { entryId: entry.id, reason: reason.trim() }))
        .then((result) => {
          if (result !== undefined) onDone(tm('money.book.voided'));
        });
    },
  };
}

/** The one figure an entry's detail leads with: equipment's value now, what a loan still owes. */
export function bookHeadline(
  entry: BookEntryRow,
  now: number,
): { readonly label: string; readonly value: string } {
  switch (entry.kind) {
    case 'equipment_bought':
      return {
        label: tm('money.book.valueNow'),
        value: formatMoney(
          entry.amount -
            wornDown(
              { amount: entry.amount, lifeMonths: entry.lifeMonths ?? 1, at: entry.createdAt },
              now,
            ),
        ),
      };
    case 'loan_received':
      return entry.owed === 0
        ? { label: tm('money.book.fact.owed'), value: tm('money.book.paidOff') }
        : { label: tm('money.book.fact.owed'), value: formatMoney(entry.owed ?? 0) };
    default:
      return { label: tm('money.book.startedWith'), value: formatMoney(entry.amount) };
  }
}

/** An entry's other details, label beside value, under its headline. */
export function bookFacts(
  entry: BookEntryRow,
  { entries, banks }: Books,
  now: number,
): readonly { readonly label: string; readonly value: string }[] {
  const fact = (label: MoneyKey, value: string) => ({ label: tm(label), value });
  const source = fact(
    entry.kind === 'loan_received' ? 'money.book.source.into' : 'money.book.source.from',
    sourceLabel(entry.account, banks),
  );
  const date = fact('money.book.fact.date', dated(entry));
  switch (entry.kind) {
    case 'equipment_bought': {
      const worn = wornDown(
        { amount: entry.amount, lifeMonths: entry.lifeMonths ?? 1, at: entry.createdAt },
        now,
      );
      return [
        fact('money.book.fact.cost', formatMoney(entry.amount)),
        fact(
          'money.book.fact.months',
          tm('money.book.fact.monthsValue', { months: entry.lifeMonths ?? 0 }),
        ),
        fact('money.book.fact.worn', formatMoney(worn)),
        source,
        date,
      ];
    }
    case 'loan_received': {
      const next = nextOf(entry, entries, now);
      return [
        ...(entry.due === null
          ? []
          : [fact('money.book.due.fact', formatMoney(entry.due.installment))]),
        ...(next === null
          ? []
          : [
              fact(
                next.dueOn < storeDayOf(now)
                  ? 'money.book.due.lateFact'
                  : 'money.book.due.nextFact',
                formatDay(dayAt(next.dueOn)),
              ),
            ]),
        fact('money.book.fact.loan', formatMoney(entry.amount)),
        source,
        fact('money.book.fact.borrowed', dated(entry)),
      ];
    }
    default:
      return [date];
  }
}
