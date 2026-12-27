// Laporan on both apps: which report and period are open, counted again on each change (as Beranda's
// cards are), and each table as its own "Unduh Excel". The report's figures and words come from the
// device model; this keeps what the screens share, so they only draw.
import { FuzzyIndex, needsApprovalPin } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { REPORT_MAX_DAYS, REPORT_MAX_RECORDS, storeDayOf } from '@bolusi/schemas';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useOverview, type Overview } from './charts.js';
import {
  listDownload,
  worksheet,
  writeBook,
  type ListDownload,
  type SheetColumn,
} from './sheet.js';
import { useShopSynonyms } from './shop-words.js';
import { useDoneNote, useToastScope } from './toast.js';

export interface Report<O, R extends string, F extends string> extends Overview<O, string, F> {
  readonly report: R;
  readonly setReport: (report: R) => void;
}

/**
 * A report, its period (a key the device model reads: a quick choice or a month) and its store,
 * counted on the server on each change; while counting, the last figures stay on the page.
 */
export function useReport<O, R extends string, F extends string>(
  load: (
    report: R,
    period: string,
    storeId: string | null,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
  initialReport: R,
  initialPeriod: string,
  /**
   * The period a report shows, given the one picked: a report that does not offer it shows another,
   * and the pick stands for the next report that does.
   */
  periodFor: (report: R, period: string) => string,
  initialStore: string | null = null,
): Report<O, R, F> {
  const [report, setReport] = useState<R>(initialReport);
  const loadReport = useCallback(
    (picked: string, storeId: string | null) => load(report, periodFor(report, picked), storeId),
    [load, periodFor, report],
  );
  const overview = useOverview<O, string, F>(loadReport, initialPeriod, null, initialStore);
  return { ...overview, period: periodFor(report, overview.period), report, setReport };
}

/** The records behind the figure open, as they load. */
export type RecordsState<O, F extends string> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'listed'; readonly records: O }
  | { readonly kind: F };

export interface ReportRecords<K, O, F extends string> {
  /** The figure whose records are open; null when none is. */
  readonly figure: K | null;
  readonly open: (figure: K) => void;
  readonly close: () => void;
  readonly state: RecordsState<O, F> | null;
  readonly reload: () => void;
}

/**
 * The records behind one figure of a report: asked of the server when a figure is opened, again
 * when another is picked or the report's period or store changes (a new `load`).
 */
export function useReportRecords<K, O, F extends string>(
  load: (
    figure: K,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
  /** Open from the start: come back to from one of its records. */
  initial: K | null = null,
): ReportRecords<K, O, F> {
  const [figure, setFigure] = useState<K | null>(initial);
  const [asked, setAsked] = useState(0);
  const [state, setState] = useState<RecordsState<O, F> | null>(null);
  useEffect(() => {
    if (figure === null) {
      setState(null);
      return undefined;
    }
    let live = true;
    setState({ kind: 'loading' });
    void load(figure).then((outcome) => {
      if (!live) return;
      setState(
        'overview' in outcome
          ? { kind: 'listed', records: outcome.overview }
          : ({ kind: outcome.kind } as RecordsState<O, F>),
      );
    });
    return () => {
      live = false;
    };
  }, [figure, load, asked]);
  const close = useCallback(() => setFigure(null), []);
  const reload = useCallback(() => setAsked((n) => n + 1), []);
  return { figure, open: setFigure, close, state, reload };
}

/** Where Laporan opens (`useHandOver`): left by its own list as it opens a record, or by Beranda. */
export interface ReportsHandOver<K, S> {
  readonly report: string;
  readonly period: string;
  readonly storeId: string | null;
  readonly stores: S;
  readonly figure: K | null;
}

/** The key it is left under. */
export const REPORTS_HAND_OVER = 'reports.open';

/** What a report table's Excel sheet is written from, as the device model words it. */
export interface ReportSheetTable {
  readonly title: string;
  readonly label: { readonly header: string };
  readonly columns: readonly {
    readonly header: string;
    readonly unit: 'text' | 'count' | 'rupiah' | 'permille' | 'days' | 'time';
  }[];
  readonly rows: readonly ReportSheetRow[];
  readonly total: ReportSheetRow | null;
  /** The heading of the records' where and who, written after the name; null with none. */
  readonly detailHeader: string | null;
}

/** A report's tables with the one it was opened for before the others. */
export function tableFirst<T extends { readonly id: string }>(
  tables: readonly T[],
  lead: string | undefined,
): readonly T[] {
  return [...tables].sort((a, b) => Number(b.id === lead) - Number(a.id === lead));
}

interface ReportSheetRow {
  readonly label: string;
  readonly late?: string | null;
  readonly detail: string | null;
  readonly cells: readonly { readonly value: number | null }[];
}

/** What a report's file says of itself, beside its rows. */
export interface ReportFile {
  readonly title: string;
  /** The days it counts, and the store ("Semua toko" for every one). */
  readonly range: string;
  readonly store: string;
  /** Records listed only up to `REPORT_MAX_RECORDS`. */
  readonly cut?: boolean | undefined;
}

/** One report table as an Excel file named for the report, the table, the period and the store. */
export function reportDownload(table: ReportSheetTable, file: ReportFile): ListDownload {
  const columns: SheetColumn<ReportSheetRow>[] = [
    { kind: 'text', header: table.label.header, value: (row) => row.label },
    ...(table.detailHeader === null
      ? []
      : [
          {
            kind: 'text' as const,
            header: table.detailHeader,
            value: (row: ReportSheetRow) =>
              [row.late, row.detail].filter((part) => part != null).join(' · ') || null,
          },
        ]),
    ...table.columns.map((column, index): SheetColumn<ReportSheetRow> => {
      const value = (row: ReportSheetRow) => row.cells[index]?.value ?? null;
      switch (column.unit) {
        case 'rupiah':
          return { kind: 'rp', header: column.header, value };
        case 'permille':
          return {
            kind: 'percent',
            header: column.header,
            value: (row) => {
              const permille = value(row);
              return permille === null ? null : permille / 1000;
            },
          };
        case 'time':
          return { kind: 'time', header: column.header, value };
        case 'count':
        case 'days':
        case 'text':
          return { kind: 'count', header: column.header, value };
      }
    }),
  ];
  return listDownload(
    {
      title: file.title,
      about: [file.range, file.store],
      remark:
        file.cut === true ? t('auth.reports.recordsCut', { count: REPORT_MAX_RECORDS }) : undefined,
      columns,
      total: table.total,
    },
    () => Promise.resolve(table.rows),
  );
}

/** The jurnal behind Neraca saldo, in words, as the device model gives it. */
export interface JournalBook {
  /** What its entries add up ("Stok dijumlahkan per hari"). */
  readonly note: string;
  /** Each account with what it held before the days: a debit above zero, a credit below. */
  readonly accounts: readonly { readonly name: string; readonly opening: number }[];
  /** In the order of their days. */
  readonly entries: readonly {
    readonly day: string;
    readonly store: string;
    readonly what: string;
    /** Each account by its place in `accounts`, with its debit, or its credit below zero. */
    readonly lines: readonly (readonly [account: number, amount: number])[];
  }[];
}

interface JournalRow {
  readonly number: number | null;
  readonly day: string | null;
  readonly store: string | null;
  readonly what: string;
  readonly account: string;
  readonly debit: number | null;
  readonly credit: number | null;
  readonly balance: number | null;
}

const sides = (amount: number) => ({
  debit: amount > 0 ? amount : null,
  credit: amount < 0 ? -amount : null,
});

/**
 * The jurnal as one Excel file for the accountant, read when it is asked for: each account's
 * opening, moves and closing, every entry, and each account's entries with its balance after them.
 */
export function journalDownload(
  file: Omit<ReportFile, 'title'>,
  read: () => Promise<JournalBook>,
): ListDownload {
  const text = (header: string, value: (row: JournalRow) => string | null) =>
    ({ kind: 'text', header, value }) as const;
  const rp = (header: string, value: (row: JournalRow) => number | null) =>
    ({ kind: 'rp', header, value }) as const;
  const number = {
    kind: 'count',
    header: t('auth.reports.journal.column.number'),
    value: (row: JournalRow) => row.number,
  } as const;
  const day = {
    kind: 'day',
    header: t('auth.reports.journal.column.day'),
    value: (row: JournalRow) => row.day,
  } as const;
  const store = text(t('auth.reports.column.store'), (row) => row.store);
  const what = text(t('auth.reports.journal.column.about'), (row) => row.what);
  const account = text(t('auth.reports.column.account'), (row) => row.account);
  const debit = rp(t('auth.reports.column.debit'), (row) => row.debit);
  const credit = rp(t('auth.reports.column.credit'), (row) => row.credit);
  return {
    title: t('auth.reports.journal.file'),
    about: [file.range, file.store],
    write: async (said) => {
      const book = await read();
      const note = `${said} · ${book.note} · ${t('auth.reports.journal.sides')}`;
      const blank: JournalRow = {
        number: null,
        day: null,
        store: null,
        what: '',
        account: '',
        debit: null,
        credit: null,
        balance: null,
      };
      const journal: JournalRow[] = [];
      // One account after another, each opening with what it held.
      const ledger = book.accounts.map((one): JournalRow[] => [
        {
          ...blank,
          account: one.name,
          what: t('auth.reports.journal.openingRow'),
          balance: one.opening,
        },
      ]);
      const totals = book.accounts.map((one) => ({ ...one, debit: 0, credit: 0 }));
      book.entries.forEach((entry, at) => {
        for (const [index, amount] of entry.lines) {
          const row = {
            number: at + 1,
            day: entry.day,
            store: entry.store,
            what: entry.what,
            account: book.accounts[index]!.name,
            ...sides(amount),
          };
          const total = totals[index]!;
          total.debit += row.debit ?? 0;
          total.credit += row.credit ?? 0;
          const balance = total.opening + total.debit - total.credit;
          journal.push({ ...row, balance: null });
          ledger[index]!.push({ ...row, balance });
        }
      });
      const debits = totals.reduce((sum, one) => sum + one.debit, 0);
      const credits = totals.reduce((sum, one) => sum + one.credit, 0);
      const total = t('auth.reports.row.total');
      type Total = (typeof totals)[number];
      const figure = (header: string, value: (row: Total) => number) =>
        ({ kind: 'rp', header, value }) as const;
      return {
        bytes: writeBook([
          worksheet<Total>({
            sheet: {
              title: t('auth.reports.journal.sheet.accounts'),
              columns: [
                {
                  kind: 'text',
                  header: t('auth.reports.column.account'),
                  value: (row) => row.name,
                },
                figure(t('auth.reports.journal.column.opening'), (row) => row.opening),
                figure(t('auth.reports.column.debit'), (row) => row.debit),
                figure(t('auth.reports.column.credit'), (row) => row.credit),
                figure(
                  t('auth.reports.journal.column.closing'),
                  (row) => row.opening + row.debit - row.credit,
                ),
              ],
              total: { name: total, opening: 0, debit: debits, credit: credits },
            },
            rows: totals,
            note,
          }),
          worksheet<JournalRow>({
            sheet: {
              title: t('auth.reports.journal.sheet.journal'),
              columns: [number, day, store, what, account, debit, credit],
              total: { ...blank, what: total, debit: debits, credit: credits },
            },
            rows: journal,
            note,
          }),
          worksheet<JournalRow>({
            sheet: {
              title: t('auth.reports.journal.sheet.ledger'),
              columns: [
                account,
                day,
                number,
                store,
                what,
                debit,
                credit,
                rp(t('auth.reports.journal.column.balance'), (row) => row.balance),
              ],
            },
            rows: ledger.flat(),
            note,
          }),
        ]),
        rows: book.entries.length,
      };
    },
  };
}

/** Past this many rows a report table is searched and shown a part at a time. */
const LONG_ROWS = 50;
/** Rows of a long table shown at first, and added by each "Tampilkan lebih banyak". */
const FIRST_ROWS = 20;
const MORE_ROWS = 50;

export interface ReportRows<R> {
  /** The rows drawn now. */
  readonly shown: readonly R[];
  /** Whether the table is long enough to be searched and paged. */
  readonly long: boolean;
  /** Whether a search narrows it now, so its total no longer adds up what is drawn. */
  readonly searching: boolean;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  /** How many rows the search leaves (all of them with none typed). */
  readonly total: number;
  /** Shows more of them; null when all are drawn. */
  readonly more: (() => void) | null;
}

/**
 * A report table's rows as a screen draws them: a short table whole; a long one (every part of a
 * store) its first rows, more on asking, and searched by name with the app's typo-tolerant search.
 * The Excel file always holds every row.
 */
export function useReportRows<R extends { readonly key: string; readonly label: string }>(
  rows: readonly R[],
): ReportRows<R> {
  const [query, setQueryText] = useState('');
  const [count, setCount] = useState(FIRST_ROWS);
  const synonyms = useShopSynonyms();
  const long = rows.length > LONG_ROWS;
  const index = useMemo(
    () =>
      long
        ? new FuzzyIndex(rows.map((row, i) => ({ id: row.key, text: [row.label], rank: -i })))
        : null,
    [long, rows],
  );
  // A search typed over a long table never narrows, or hides the total of, a short one after it.
  const asked = long ? query.trim() : '';
  const found = useMemo(() => {
    if (index === null || asked === '') return rows;
    const byKey = new Map(rows.map((row) => [row.key, row] as const));
    return index.search(asked, rows.length, synonyms).map((hit) => byKey.get(hit.id)!);
  }, [index, asked, rows, synonyms]);
  const setQuery = useCallback((next: string) => {
    setQueryText(next);
    setCount(FIRST_ROWS);
  }, []);
  return {
    shown: long ? found.slice(0, count) : rows,
    long,
    searching: asked !== '',
    query,
    setQuery,
    total: found.length,
    more: long && found.length > count ? () => setCount((now) => now + MORE_ROWS) : null,
  };
}

const DAY_MS = 86_400_000;

export interface DaysForm {
  /** The days as the calendar holds them (each day's start), or null while not picked. */
  readonly from: number | null;
  readonly to: number | null;
  readonly setFrom: (day: number) => void;
  readonly setTo: (day: number) => void;
  /** Why these days cannot be shown, or null. */
  readonly error: string | null;
  /** The store days picked (`YYYY-MM-DD`, both included); null until both are and may be shown. */
  readonly days: { readonly from: string; readonly to: string } | null;
}

/** The days a report is asked for: a first and a last, at most as long as a report counts. */
export function useDaysForm(): DaysForm {
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const picked = from !== null && to !== null;
  const error =
    picked && Math.round((to - from) / DAY_MS) + 1 > REPORT_MAX_DAYS
      ? t('auth.reports.period.tooLong', { count: REPORT_MAX_DAYS })
      : null;
  return {
    from,
    to,
    // A first day after the last starts the span over from it.
    setFrom: useCallback((day: number) => {
      setFrom(day);
      setTo((last) => (last !== null && last < day ? null : last));
    }, []),
    setTo,
    error,
    days: picked && error === null ? { from: storeDayOf(from), to: storeDayOf(to) } : null,
  };
}

/** The month a report shows, as the device model words it (`ReportMonthModel`). */
export interface MonthOfReport {
  readonly month: string;
  readonly name: string;
  /** The month after, where later records count once this one is closed. */
  readonly nextName: string;
  readonly action: { readonly kind: 'close' | 'reopen'; readonly label: string } | null;
}

/** What closing or opening a month again came to, as the app's controls answer. */
export type MonthCallOutcome = 'done' | 'refused' | 'offline' | 'denied' | 'unavailable';

export interface MonthForm {
  /** The month being closed or opened again, while its confirm is open; else null. */
  readonly asking: MonthOfReport | null;
  readonly ask: (month: MonthOfReport) => void;
  readonly dismiss: () => void;
  readonly title: string;
  readonly body: string;
  readonly submitLabel: string;
  /** Opening a month again asks why; null when closing. */
  readonly reason: { readonly value: string; readonly set: (value: string) => void } | null;
  readonly canSubmit: boolean;
  readonly busy: boolean;
  /** Why the last try did not go through, shown in the confirm. */
  readonly error: string | null;
  /**
   * Why nothing could be done (`done` false), shown on the report once the confirm closes; or what
   * was done where the app shows no toast. Null when there is nothing to say.
   */
  readonly notice: { readonly text: string; readonly done: boolean } | null;
  readonly submit: () => void;
}

/**
 * Tutup bulan on both apps: confirm closing a month, or opening the last closed one again with a
 * reason, then count the report again. The approval PIN is the app's own prompt (port.ts
 * `askingDecision`): turning it down leaves the confirm open with nothing said.
 */
export function useMonthForm(
  call: (req: {
    readonly month: string;
    readonly action: 'close' | 'reopen';
    readonly reason?: string;
  }) => Promise<MonthCallOutcome>,
  reload: () => void,
): MonthForm {
  const [asking, setAsking] = useState<MonthOfReport | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState(false);
  const done = useDoneNote();
  // The question is a step of its own: opening it drops the toast the report showed.
  useToastScope(asking === null ? null : `month:${asking.month}`, { over: true });
  const kind = asking?.action?.kind ?? 'close';
  const ask = useCallback((month: MonthOfReport) => {
    setAsking(month);
    setReason('');
    setError(null);
    setRefused(false);
  }, []);
  const dismiss = useCallback(() => {
    setAsking(null);
    setError(null);
  }, []);
  const submit = useCallback(() => {
    if (asking === null || busy) return;
    const why = reason.trim();
    if (kind === 'reopen' && why === '') return;
    setBusy(true);
    setError(null);
    void call({ month: asking.month, action: kind, ...(kind === 'reopen' ? { reason: why } : {}) })
      .then(
        (outcome) => {
          if (outcome === 'done' || outcome === 'refused') {
            setAsking(null);
            if (outcome === 'refused') setRefused(true);
            else {
              done.say(
                t(
                  kind === 'close'
                    ? 'auth.reports.month.closedDone'
                    : 'auth.reports.month.reopenedDone',
                  { month: asking.name },
                ),
              );
            }
            reload();
            return;
          }
          setError(
            outcome === 'offline'
              ? t('auth.reports.month.offline')
              : outcome === 'denied'
                ? t('auth.reports.failure.denied')
                : t('auth.reports.month.unavailable'),
          );
        },
        (failure: unknown) => {
          // The approval PIN asked and turned down: they chose not to, so nothing to say.
          if (!needsApprovalPin(failure)) setError(t('auth.reports.month.unavailable'));
        },
      )
      .finally(() => setBusy(false));
  }, [asking, busy, call, done, kind, reason, reload]);
  return {
    asking,
    ask,
    dismiss,
    title: t(
      kind === 'close' ? 'auth.reports.month.closeTitle' : 'auth.reports.month.reopenTitle',
      {
        month: asking?.name ?? '',
      },
    ),
    body: t(kind === 'close' ? 'auth.reports.month.closeBody' : 'auth.reports.month.reopenBody', {
      month: asking?.name ?? '',
      next: asking?.nextName ?? '',
    }),
    submitLabel: t(`auth.reports.month.action.${kind}`),
    reason: kind === 'reopen' ? { value: reason, set: setReason } : null,
    canSubmit: !busy && (kind === 'close' || reason.trim() !== ''),
    busy,
    error,
    notice: refused
      ? { text: t('auth.reports.month.refused'), done: false }
      : done.note === null
        ? null
        : { text: done.note, done: true },
    submit,
  };
}

/** Business forms as Pajak offers them (`TAX_FORMS`). */
export type TaxFormKind = 'person' | 'personalPt' | 'cv' | 'pt' | 'cooperative';

/** How the business is taxed, as the server keeps it (`TaxSettings`). */
export interface TaxSettingsShape {
  readonly form: TaxFormKind;
  readonly pkp: boolean;
  readonly finalUntil?: number | undefined;
}

export interface TaxForm {
  /** The settings shown as a summary line, not being changed; false while changing or off. */
  readonly summarised: boolean;
  readonly edit: () => void;
  readonly cancel: () => void;
  readonly on: boolean;
  readonly setOn: (on: boolean) => void;
  readonly form: TaxFormKind;
  readonly setForm: (form: TaxFormKind) => void;
  readonly pkp: boolean;
  readonly setPkp: (pkp: boolean) => void;
  /** The last year of PPh final, digits only; asked of a CV, PT or koperasi alone. */
  readonly finalUntil: string;
  readonly setFinalUntil: (year: string) => void;
  readonly asksFinalUntil: boolean;
  /** Whether there is a change to save. */
  readonly canSave: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  /** What was saved, where the app shows no toast; else null. */
  readonly notice: string | null;
  readonly save: () => void;
}

const LIMITED_FORMS: ReadonlySet<TaxFormKind> = new Set(['cv', 'pt', 'cooperative']);

/**
 * Pajak's settings on both apps: off until an owner turns it on, then the business form, PKP and,
 * for a CV, PT or koperasi, the last year of PPh final; saved on the server with the approval PIN on
 * a shared device (the app's own prompt), then counted again.
 */
export function useTaxForm(
  call: (
    settings: TaxSettingsShape | null,
  ) => Promise<'saved' | 'offline' | 'denied' | 'unavailable'>,
  current: TaxSettingsShape | null,
  reload: () => void,
): TaxForm {
  const [editing, setEditing] = useState(false);
  const [on, setOn] = useState(current !== null);
  const [form, setForm] = useState<TaxFormKind>(current?.form ?? 'person');
  const [pkp, setPkp] = useState(current?.pkp ?? false);
  const [finalUntil, setFinalUntil] = useState(
    current?.finalUntil === undefined ? '' : String(current.finalUntil),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useDoneNote();
  // What the server holds now, again whenever the report comes back with it.
  const reset = useCallback(() => {
    setOn(current !== null);
    setForm(current?.form ?? 'person');
    setPkp(current?.pkp ?? false);
    setFinalUntil(current?.finalUntil === undefined ? '' : String(current.finalUntil));
    setError(null);
  }, [current]);
  useEffect(reset, [reset]);
  const asksFinalUntil = LIMITED_FORMS.has(form);
  const year = finalUntil === '' ? undefined : Number(finalUntil);
  const wanted: TaxSettingsShape | null = on
    ? { form, pkp, ...(asksFinalUntil && year !== undefined ? { finalUntil: year } : {}) }
    : null;
  const changed =
    (wanted === null) !== (current === null) ||
    (wanted !== null &&
      current !== null &&
      (wanted.form !== current.form ||
        wanted.pkp !== current.pkp ||
        wanted.finalUntil !== current.finalUntil));
  const validYear = !asksFinalUntil || finalUntil === '' || /^\d{4}$/.test(finalUntil);
  const save = useCallback(() => {
    if (busy || !changed || !validYear) return;
    setBusy(true);
    setError(null);
    void call(wanted)
      .then((outcome) => {
        if (outcome === 'saved') {
          setEditing(false);
          done.say(t(wanted === null ? 'auth.reports.tax.turnedOff' : 'auth.reports.tax.saved'));
          reload();
          return;
        }
        setError(t(outcome === 'offline' ? 'auth.reports.tax.offline' : 'auth.reports.tax.failed'));
      })
      .catch((failure: unknown) => {
        // The approval PIN asked and turned down: they chose not to, so nothing to say.
        if (!needsApprovalPin(failure)) setError(t('auth.reports.tax.failed'));
      })
      .finally(() => setBusy(false));
  }, [busy, call, changed, done, reload, validYear, wanted]);
  return {
    summarised: current !== null && !editing,
    edit: () => setEditing(true),
    cancel: () => {
      setEditing(false);
      reset();
    },
    on,
    setOn,
    form,
    setForm,
    pkp,
    setPkp,
    finalUntil,
    setFinalUntil: (value) => setFinalUntil(value.replace(/\D/g, '').slice(0, 4)),
    asksFinalUntil,
    canSave: changed && validYear && !busy,
    busy,
    error,
    notice: done.note,
    save,
  };
}
