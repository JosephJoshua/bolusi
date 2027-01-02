// Laporan (docs/product-scope.md, "Laporan and Pembukuan"): a fixed report as both apps draw it,
// each figure in words beside the period before, and each table as an Excel sheet. The periods a
// report offers, counted in store days. NODE-SAFE.
import { formatDayTime, formatMoney, formatNumber, t, type TranslationKey } from '@bolusi/i18n';
import { builtInCategoryName, entryKindName } from '@bolusi/modules/money';
import { builtInLabel } from '@bolusi/modules/repair';
import type { JournalBook } from '@bolusi/modules/screen-kit';
import {
  drillable,
  drillList,
  monthAfter,
  MONTH_CLOSE_DAY,
  paysFinal,
  storeDayOf,
} from '@bolusi/schemas';
import type {
  OverviewRecordsRes,
  TaxPayment,
  TaxSettings,
  JournalEntry,
  MonthAction,
  ReportJournal,
  ReportColumn,
  ReportColumnId,
  ReportId,
  ReportRes,
  ReportRow,
  ReportTableId,
  ReportUnit,
} from '@bolusi/schemas';

import { aiDayName, aiMonthName } from '../ai-limits/model.js';

/** The quick periods; a month of the last year is picked apart. */
const REPORT_PRESETS = [
  'today',
  'yesterday',
  'last7',
  'thisMonth',
  'lastMonth',
  'thisYear',
  'lastYear',
] as const;
export type ReportPreset = (typeof REPORT_PRESETS)[number];

/** Whether a report counts a year, its months apart: Pajak, and Untung per bulan. */
export function reportByYear(report: ReportId): boolean {
  return report === 'tax' || report === 'months';
}

/**
 * The quick periods a report offers. Neraca saldo closes books by month or year, never by a day or
 * week, and Pajak and Untung per bulan by year alone; they offer the whole of last year, which is
 * filed early in this one. `wholeMonths`: for someone shown pay as one total (`paysAsOneTotal`),
 * every report goes by month.
 */
export function reportPeriods(report: ReportId, wholeMonths = false): readonly ReportPreset[] {
  if (reportByYear(report)) return ['thisYear', 'lastYear'];
  if (report === 'accountant' || wholeMonths)
    return ['thisMonth', 'lastMonth', 'thisYear', 'lastYear'];
  return ['today', 'yesterday', 'last7', 'thisMonth', 'lastMonth', 'thisYear'];
}

/**
 * The period a report shows, given the one the person picked: that one, unless the report does not
 * offer it. A report by year shows the year the picked period ends in.
 */
export function reportPeriodFor(
  report: ReportId,
  period: string,
  today: string = storeDayOf(Date.now()),
  wholeMonths = false,
): string {
  const asked = reportPeriodOf(period);
  if (reportByYear(report)) {
    return reportRange(asked, today).to.slice(0, 4) === today.slice(0, 4) ? 'thisYear' : 'lastYear';
  }
  const offered =
    asked.kind === 'preset'
      ? reportPeriods(report, wholeMonths).includes(asked.preset)
      : asked.kind === 'month' || reportTakesDays(report, wholeMonths);
  return offered ? period : 'thisMonth';
}

/** Whether a report counts any days picked: the books close by month or year. */
export function reportTakesDays(report: ReportId, wholeMonths = false): boolean {
  return !wholeMonths && report !== 'accountant' && !reportByYear(report);
}

/** A period as asked: a quick choice, a whole calendar month (`YYYY-MM`), or any store days. */
export type ReportPeriod =
  | { readonly kind: 'preset'; readonly preset: ReportPreset }
  | { readonly kind: 'month'; readonly month: string }
  | { readonly kind: 'days'; readonly from: string; readonly to: string };

/** A period as one string, for a screen's state: `thisMonth`, `month:2026-10`, `days:<from>:<to>`. */
export function reportPeriodKey(period: ReportPeriod): string {
  switch (period.kind) {
    case 'preset':
      return period.preset;
    case 'month':
      return `month:${period.month}`;
    case 'days':
      return `days:${period.from}:${period.to}`;
  }
}

export function reportPeriodOf(key: string): ReportPeriod {
  if (key.startsWith('month:')) return { kind: 'month', month: key.slice('month:'.length) };
  const [, from, to] = /^days:([\d-]+):([\d-]+)$/.exec(key) ?? [];
  if (from !== undefined && to !== undefined) return { kind: 'days', from, to };
  const preset = REPORT_PRESETS.find((one) => one === key);
  return { kind: 'preset', preset: preset ?? 'thisMonth' };
}

/** A report by year's periods by their year: this one so far, and the whole of last year. */
export function reportYears(
  today: string,
): readonly { readonly key: ReportPreset; readonly label: string }[] {
  return reportPeriods('tax').map((key) => ({
    key,
    label: reportRange({ kind: 'preset', preset: key }, today).to.slice(0, 4),
  }));
}

/** How many past months the month picker offers. */
export const REPORT_MONTHS_BACK = 12;

function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The last day of a `YYYY-MM` month. */
function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** `YYYY-MM` months back from the one `today` is in. */
function monthBack(today: string, back: number): string {
  const [y, m] = today.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7);
}

/** The store days a period covers, both ends included, never past today. */
export function reportRange(
  period: ReportPeriod,
  today: string,
): { readonly from: string; readonly to: string } {
  if (period.kind === 'month') {
    const end = monthEnd(period.month);
    return { from: `${period.month}-01`, to: end < today ? end : today };
  }
  if (period.kind === 'days') return { from: period.from, to: period.to };
  switch (period.preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const day = shiftDay(today, -1);
      return { from: day, to: day };
    }
    case 'thisMonth':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'lastMonth': {
      const month = monthBack(today, 1);
      return { from: `${month}-01`, to: monthEnd(month) };
    }
    case 'last7':
      return { from: shiftDay(today, -6), to: today };
    case 'thisYear':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'lastYear': {
      const year = String(Number(today.slice(0, 4)) - 1);
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
  }
}

/** The months the month picker offers, newest first: the twelve before this one ("Bulan ini"). */
export function reportMonths(today: string): { readonly month: string; readonly label: string }[] {
  return Array.from({ length: REPORT_MONTHS_BACK }, (_, back) => {
    const month = monthBack(today, back + 1);
    return { month, label: aiMonthName(month) };
  });
}

/** How a period's button reads: its quick choice, the month by name, or its days. */
export function reportPeriodLabel(key: string): string {
  const period = reportPeriodOf(key);
  switch (period.kind) {
    case 'preset':
      return t(`auth.reports.period.${period.preset}`);
    case 'month':
      return aiMonthName(period.month);
    case 'days':
      return reportRangeText(period.from, period.to);
  }
}

/** One figure as drawn: its text, and how it moved since the period before. */
export interface ReportCell {
  readonly value: number | null;
  /** "Rp 1.200.000", "12,5%", "3": "–" where it cannot be read. */
  readonly text: string;
  /** "naik 25%", "turun Rp 50.000", "Sebelumnya 0", or null when not compared or unchanged. */
  readonly change: string | null;
  /** The same for a narrow table column, its arrow saying the direction: "↑ 25%". */
  readonly changeShort: string | null;
  /** The change is a fall. */
  readonly fell: boolean;
}

export interface ReportRowModel {
  readonly key: string;
  readonly label: string;
  /** A record's where and who ("Toko Abepura · Maria"); null on a report's rows. */
  readonly detail: string | null;
  /** "Terlambat 3 hari": a servisan or bill past its day; null for anything else. */
  readonly late: string | null;
  /** Whether its figures open their records: not a row grouping others ("Barang lainnya"). */
  readonly opens: boolean;
  /** What a record's row opens, where this device's store keeps it; null for anything else. */
  readonly record: { readonly kind: string; readonly id: string; readonly at: number } | null;
  /** One per figure column. */
  readonly cells: readonly ReportCell[];
}

export interface ReportColumnModel {
  /** Names the column in its table: a month's own, else its id. */
  readonly key: string;
  readonly id: ReportColumnId;
  readonly header: string;
  readonly unit: ReportUnit;
  /** Whether its figures open the records they count (`REPORT_DRILLS`). */
  readonly opens: boolean;
}

export interface ReportTableModel {
  readonly id: ReportTableId;
  readonly title: string;
  /** "Posisi 30 November 2026" for what stood at the end; else null. */
  readonly asOf: string | null;
  /** The label column, then the figures. */
  readonly label: ReportColumnModel;
  readonly columns: readonly ReportColumnModel[];
  readonly rows: readonly ReportRowModel[];
  readonly total: ReportRowModel | null;
  /** Why figures are missing (a part or an outside repair with no price yet), or what they count. */
  readonly note: string | null;
  /**
   * No figure leads the others: each row (a person's discounts, voids, Rusak) is read figure by
   * figure, each with its name, never as one amount with the rest under it.
   */
  readonly apart: boolean;
  /**
   * The figure a row is read by, where one line holds the row (the phone): the tax to pay on
   * Pajak, else the first amount of money, else the first figure; -1 when the figures stand apart.
   */
  readonly lead: number;
  /** Whether that figure needs its name beside it: one count among several (Kartu stok's "Stok akhir"). */
  readonly leadNamed: boolean;
  /** Whether the note is read before the rows: what they count, or their answer (the busiest hour). */
  readonly noteFirst: boolean;
  /** For records: the heading of each one's where and who; null for a report's tables. */
  readonly detailHeader: string | null;
}

/** Tables whose figures stand apart: none of them is the row's amount. */
const APART_TABLES: ReadonlySet<ReportTableId> = new Set(['staff', 'trial']);

/** Tables whose leading figure needs its name: one count or share among several. */
const LEAD_NAMED: ReadonlySet<ReportTableId> = new Set([
  'storeCash',
  'storeCredit',
  'stockCard',
  'returnTypes',
  'returnParts',
  'returnSuppliers',
  'returnTechnicians',
]);

/** Which figure leads a table's row: see {@link ReportTableModel.lead}. */
function leadOf(table: ReportTableId, figures: readonly ReportColumnModel[]): number {
  if (APART_TABLES.has(table)) return -1;
  const ids = figures.map((figure) => figure.id);
  if (table === 'tax' && ids.includes('pph')) return ids.indexOf('pph');
  // How many claims a reason had, not what their parts cost.
  if (table === 'returnReasons') return 0;
  if (table === 'storeCash') return ids.indexOf('cashLeft');
  if (table === 'storeCredit') return ids.indexOf('creditLeft');
  if (table === 'stockCard' && ids.includes('closing')) return ids.indexOf('closing');
  return Math.max(
    0,
    figures.findIndex((figure) => figure.unit === 'rupiah'),
  );
}

export interface ReportModel {
  readonly report: ReportId;
  /** "1–30 November 2026" and what it is compared with. */
  readonly range: string;
  readonly compared: string;
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  readonly tables: readonly ReportTableModel[];
  /** Records asked: more there than listed, the oldest left out. */
  readonly cut: boolean;
  /**
   * The one figure the report answers, drawn first and large: laba bersih, the money at the end,
   * what the owner holds net. Null for reports read table by table.
   */
  readonly headline: ReportHeadline | null;
  /** Tutup bulan, on a whole month of a report a close keeps; null otherwise. */
  readonly month: ReportMonthModel | null;
  /** Pajak: how the business is taxed (null settings while off); null on the other reports. */
  readonly tax: ReportTaxModel | null;
  /** Untuk akuntan: what the jurnal's Excel holds, for whoever may take it; null otherwise. */
  readonly journalHint: string | null;
  /** The jurnal, when it was asked (`reportLoader`'s 'journal'). */
  readonly journal: JournalBook | null;
}

export interface ReportTaxModel {
  readonly settings: TaxSettings | null;
  readonly canChange: boolean;
  /** "Perorangan · Bukan PKP"; null while off. */
  readonly summary: string | null;
  /** The finished months' PPh final and whether each is paid, the earliest first. */
  readonly payments: readonly TaxPayment[];
}

/** "Perorangan · Bukan PKP". */
export function taxSummary(settings: TaxSettings): string {
  return t('auth.reports.tax.summary', {
    form: t(`auth.reports.tax.forms.${settings.form}`),
    pkp: t(settings.pkp ? 'auth.reports.tax.isPkp' : 'auth.reports.tax.notPkp'),
  });
}

/** A month's books: closed or not, and what the person may do with them now. */
export interface ReportMonthModel {
  /** `2026-10`, as the server takes it. */
  readonly month: string;
  /** "Oktober 2026". */
  readonly name: string;
  /** "November 2026": where later records count once it is closed. */
  readonly nextName: string;
  readonly closed: boolean;
  /** "Ditutup 5 November 2026 oleh Joseph", or "Belum ditutup". */
  readonly status: string;
  /** What the person may do now, with its button's words; null when nothing. */
  readonly action: { readonly kind: MonthAction; readonly label: string } | null;
  /** Why it cannot be closed yet, when that is worth saying; else null. */
  readonly hint: string | null;
}

export interface ReportHeadline {
  readonly label: string;
  readonly cell: ReportCell;
}

/**
 * Tables that count customers' money their own way, each saying how: what was earned (Laba rugi),
 * what was paid in (Uang) and what stayed after refunds (Arus kas) differ, and an owner compares them.
 */
const EXPLAINED: Partial<Record<ReportTableId, TranslationKey>> = {
  profit: 'auth.reports.explain.profit',
  methods: 'auth.reports.explain.methods',
  storeCash: 'auth.reports.explain.storeCash',
  cashflow: 'auth.reports.explain.cashflow',
  months: 'auth.reports.explain.months',
  returnTypes: 'auth.reports.explain.returnTypes',
  returnParts: 'auth.reports.explain.returnParts',
  returnSuppliers: 'auth.reports.explain.returnSuppliers',
  returnTechnicians: 'auth.reports.explain.returnTechnicians',
  repairSupplies: 'auth.reports.explain.repairSupplies',
};

function explainedOf(table: ReportRes['tables'][number]): string | null {
  // Kartu stok over several stores counts each store; one store, each part.
  if (table.id === 'stockCard') {
    return t(
      table.columns[0]?.id === 'store'
        ? 'auth.reports.explain.stockCardStores'
        : 'auth.reports.explain.stockCard',
    );
  }
  if (table.id === 'storeCredit') {
    const other = table.columns.findIndex((column) => column.id === 'creditOther') - 1;
    return [
      t('auth.reports.explain.storeCredit'),
      // The phone leaves out figures of nothing, so they are not explained either.
      table.rows.some((row) => row.values[other] !== 0)
        ? t('auth.reports.explain.storeCreditOther')
        : null,
    ]
      .filter((part) => part !== null)
      .join(' ');
  }
  const key = EXPLAINED[table.id];
  return key === undefined ? null : t(key);
}

/** Rows with no records of their own to open. */
const NOT_OPENED: ReadonlySet<string> = new Set([
  'others',
  'otherCustomers',
  'flow.opening',
  'flow.correction',
]);

/** Reports of what stood at the end of the period, not of what happened in it. */
const POSITION_REPORTS: ReadonlySet<ReportId> = new Set(['balance']);

/**
 * The total each report leads with. A statement's total names itself (laba bersih); elsewhere the
 * figure is the column's, under the column's name (or `named`, where that name says too little).
 */
const HEADLINE: Partial<
  Record<
    ReportId,
    {
      readonly table: ReportTableId;
      readonly column?: ReportColumn['id'];
      readonly named?: ReportColumn['id'];
    }
  >
> = {
  profit: { table: 'profit' },
  cashflow: { table: 'cashflow' },
  balance: { table: 'equity' },
  stores: { table: 'stores', column: 'income' },
  money: { table: 'methods', column: 'amount', named: 'payments' },
  sales: { table: 'items', column: 'income' },
  repairs: { table: 'technicians', column: 'income' },
  returns: { table: 'returnReasons', column: 'claims' },
  stock: { table: 'stockStores', column: 'stockValue' },
};

/** A rupiah figure with the sign it carries: a Kas shortfall reads "−Rp 10.000". */
function money(value: number): string {
  return value < 0 ? `\u2212${formatMoney(-value)}` : formatMoney(value);
}

/** A drawer's difference: more cash than expected reads "+Rp 12.000", less "−Rp 12.000". */
function differenceText(value: number): string {
  return value > 0 ? `+${money(value)}` : money(value);
}

/** Tenths of a percent as "12,5%". */
function percent(permille: number): string {
  if (permille < 0) return `\u2212${percent(-permille)}`;
  const whole = permille / 10;
  return `${Number.isInteger(whole) ? formatNumber(whole) : whole.toFixed(1).replace('.', ',')}%`;
}

export function reportValueText(unit: ReportUnit, value: number | null): string {
  if (value === null) return '–';
  switch (unit) {
    case 'rupiah':
      return money(value);
    case 'permille':
      return percent(value);
    case 'days':
      return t('auth.reports.days', { count: value });
    case 'time':
      return formatDayTime(value);
    case 'count':
    case 'text':
      return value < 0 ? `\u2212${formatNumber(-value)}` : formatNumber(value);
  }
}

/** Columns and totals that are a result, better when higher whatever side of zero it is on. */
const RESULT_COLUMNS: ReadonlySet<ReportColumnId> = new Set(['profit', 'margin']);
const RESULT_TERMS: ReadonlySet<string> = new Set([
  'netProfit',
  'flow.closing',
  'equity.owner',
  'asset.money',
  'assetsTotal',
]);
/** How far a drawer was off: neither up nor down is better, whichever side of zero it is on. */
const OFF_COLUMNS: ReadonlySet<ReportColumnId> = new Set(['cashDifference']);
const OFF_TERMS: ReadonlySet<string> = new Set(['line.cash', 'flow.cash']);

/**
 * How a figure moved, in the owner's words: "naik 10%", "turun Rp 35.000". A figure moves by its
 * size, so a cost that grows "naik" though it is drawn below zero; a `result` (a profit, what the
 * owner holds) moves by its sign, so a loss that grows "turun", as does a figure that crossed zero.
 * A share moves by points; an amount that crossed or started from zero, or a result below it,
 * moves by rupiah, as a percent of it says nothing. A Selisih kas (`off`) has no up or down to read
 * as good or bad: it says what it was.
 */
function changeOf(
  column: ReportColumn,
  now: number | null,
  before: number | null,
  { result, off }: { readonly result: boolean; readonly off: boolean },
): { readonly full: string; readonly short: string } | null {
  if (!column.compares || now === null || before === null || now === before) return null;
  const crossed = (now < 0 && before > 0) || (now > 0 && before < 0);
  const signed = crossed || (result && (now < 0 || before < 0));
  const up = signed ? now > before : Math.abs(now) > Math.abs(before);
  const said = (change: string) => ({
    full: t(up ? 'auth.reports.up' : 'auth.reports.down', { change }),
    short: `${up ? '↑' : '↓'}\u00a0${change}`,
  });
  const zero = column.unit === 'rupiah' ? formatMoney(0) : formatNumber(0);
  const started = () => ({
    full: t('auth.reports.new', { before: zero }),
    short: t('auth.reports.newShort'),
  });
  if (off) {
    if (before === 0) return started();
    const was = t('auth.reports.before', { before: differenceText(before) });
    return { full: was, short: was };
  }
  if (column.unit === 'permille') {
    // The share it was, as people read it ("turun dari 30%" under 25,6%), not a difference in points.
    return said(t('auth.reports.from', { before: percent(before) }));
  }
  if (column.unit === 'rupiah' && (signed || before === 0)) {
    return before === 0 && now > 0 ? started() : said(formatMoney(Math.abs(now - before)));
  }
  if (before === 0) return started();
  const ratio = Math.round((Math.abs(Math.abs(now) - Math.abs(before)) * 100) / Math.abs(before));
  // A move too small to show as a whole percent reads as unchanged, never "naik 0%".
  if (ratio === 0) return null;
  return said(`${formatNumber(ratio)}%`);
}

/** An hour of the day, "08" as "08.00–09.00". */
function hourLabel(hour: string): string {
  const next = String((Number(hour) + 1) % 24).padStart(2, '0');
  return `${hour}.00\u2060–\u2060${next}.00`;
}

/** An order's term is said of the name its detail opens with: "Dibuka kasir Maria". */
const saysWho = (row: ReportRow): boolean => row.term?.startsWith('order.') === true;

/**
 * A record that keeps its own name: a claim's number, whose term says why it came back, or an
 * order's goods, whose term says who else it went through.
 */
const saysWhy = (table: ReportTableId, row: ReportRow): boolean =>
  table === 'records' && (row.term?.startsWith('return.') === true || saysWho(row));

/** A row's name: a term the app words, a repair type built into the app, or the business's own. */
function rowLabel(table: ReportTableId, row: ReportRow): string {
  if (row.term !== undefined && !saysWhy(table, row)) {
    return t(`auth.reports.row.${row.term}`);
  }
  if (table === 'tax' && row.label === '') return aiMonthName(row.key);
  if (table === 'hours') return hourLabel(row.key);
  if (table === 'costs' && row.label === '') {
    return builtInCategoryName('expense', row.key) ?? row.key;
  }
  if (table === 'returnTechnicians') {
    const type = row.key.slice(row.key.indexOf('|') + 1);
    return `${row.label} · ${row.detail ?? builtInLabel('repairTypes', type) ?? type}`;
  }
  if ((table === 'repairTypes' || table === 'returnTypes') && row.label === '') {
    return builtInLabel('repairTypes', row.key) ?? row.key;
  }
  return row.label;
}

/** A record's line: why it came back or who else it went through, then where and who, or that Bolusi made it itself. */
function recordDetail(row: ReportRow): string | null {
  const why =
    row.term !== undefined && saysWhy('records', row) ? t(`auth.reports.row.${row.term}`) : null;
  const by = row.automatic === true ? t('auth.reports.row.automatic') : null;
  if (saysWho(row)) return `${why ?? ''} ${row.detail ?? ''}`;
  return [why, row.detail, by].filter(Boolean).join(' · ') || null;
}

function rowModel(
  table: ReportTableId,
  row: ReportRow,
  columns: readonly ReportColumn[],
  /** Whether the person may open records at all. */
  opens: boolean,
): ReportRowModel {
  const figures = columns.slice(1);
  return {
    key: row.key,
    label: rowLabel(table, row),
    detail: table === 'records' ? recordDetail(row) : null,
    late: row.lateDays === undefined ? null : t('auth.reports.late', { count: row.lateDays }),
    record: row.record === undefined ? null : { ...row.record, at: row.values[0] ?? 0 },
    opens: opens && (row.term === undefined || !NOT_OPENED.has(row.term)),
    cells: figures.map((column, index) => {
      const value = row.values[index] ?? null;
      const before = row.before[index] ?? null;
      // Where the period started, or the closed months' late change, is no move of its own:
      // comparing it with the period before tells nothing.
      const change =
        row.term === 'flow.opening' ||
        row.term === 'line.correction' ||
        row.term === 'flow.correction'
          ? null
          : changeOf(column, value, before, {
              result: RESULT_COLUMNS.has(column.id) || RESULT_TERMS.has(row.term ?? ''),
              off: OFF_COLUMNS.has(column.id) || OFF_TERMS.has(row.term ?? ''),
            });
      return {
        value,
        // An account sits on one side, and a month without a line has none of it: left blank.
        text:
          (table === 'trial' || table === 'months') && value === 0
            ? ''
            : table === 'months' && value !== null
              ? // Twelve columns fit without "Rp" in each: the note says it once.
                (value < 0 ? '\u2212' : '') + formatNumber(Math.abs(value))
              : OFF_COLUMNS.has(column.id) && value !== null
                ? differenceText(value)
                : // Not a moment of its own: what a drawer already held, a part to order.
                  column.unit === 'time' && value === null
                  ? ''
                  : reportValueText(column.unit, value),
        change: change?.full ?? null,
        changeShort: change?.short ?? null,
        fell: change !== null && (value ?? 0) < (before ?? 0),
      };
    }),
  };
}

/** "1–30 November 2026", "1 Januari–9 Desember 2026", "9 Desember 2026". */
export function reportRangeText(from: string, to: string): string {
  if (from === to) return aiDayName(from);
  const [fy, fm, fd] = from.split('-');
  const [ty, tm] = to.split('-');
  const end = aiDayName(to);
  if (fy === ty && fm === tm) return `${String(Number(fd))}\u2060–\u2060${end}`;
  if (fy === ty) return `${aiDayName(from).replace(/ \d{4}$/, '')}\u2060–\u2060${end}`;
  return `${aiDayName(from)}\u2060–\u2060${end}`;
}

/** A table whose total cost is unknown while its money taken is: a part has no buy price yet. */
function unpricedTotal(table: ReportRes['tables'][number]): boolean {
  const cost = table.columns.findIndex((column) => column.id === 'cost') - 1;
  return cost >= 0 && table.total !== null && table.total.values[cost] === null;
}

/** Why a table's profit is incomplete, in one sentence: parts or outside repairs with no cost yet. */
function unpricedNote(table: ReportRes['tables'][number]): string | null {
  const count = table.outsideUnpriced;
  if (count === undefined) return unpricedTotal(table) ? t('auth.reports.unpriced') : null;
  return t(unpricedTotal(table) ? 'auth.reports.unpricedBoth' : 'auth.reports.outsideUnpriced', {
    count,
  });
}

/** The records behind a figure, of a report or a Beranda card: one table, newest first. */
export type RecordsModel = Pick<ReportModel, 'tables' | 'stores' | 'cut'>;

/** What a list of records adds up to, a figure per column after the time; one record is its own total. */
export const recordsTotal = (table: ReportTableModel): readonly ReportCell[] =>
  (table.total ?? (table.rows.length === 1 ? table.rows[0]! : null))?.cells.slice(1) ?? [];

/** The records behind a Beranda figure, drawn as Laporan draws a figure's. */
export function recordsModel(res: OverviewRecordsRes): RecordsModel {
  return {
    tables: [tableModel(res.table, { to: res.to, standing: false, opens: false })],
    stores: res.stores,
    cut: res.cut,
  };
}

/** One table in words. `standing` is a report of one day, whose header already names it. */
function tableModel(
  table: ReportRes['tables'][number],
  report: { readonly to: string; readonly standing: boolean; readonly opens: boolean },
  note: string | null = null,
): ReportTableModel {
  const [label, ...figures] = table.columns.map((column) => ({
    key: column.month ?? column.id,
    id: column.id,
    header:
      column.month === undefined
        ? t(`auth.reports.column.${column.id}`)
        : // One year: its months read by their names alone.
          aiMonthName(column.month).replace(/ \d{4}$/, ''),
    unit: column.unit,
    opens: drillable(table.id, column.id),
  }));
  return {
    id: table.id,
    title: t(`auth.reports.table.${table.id}`),
    asOf:
      table.snapshot && !report.standing
        ? t('auth.reports.asOf', { day: aiDayName(report.to) })
        : null,
    label: label!,
    columns: figures,
    rows: linesOf(table).map((row) => rowModel(table.id, row, table.columns, report.opens)),
    total:
      table.total === null ? null : rowModel(table.id, table.total, table.columns, report.opens),
    note,
    apart: APART_TABLES.has(table.id),
    lead: leadOf(table.id, figures),
    leadNamed: LEAD_NAMED.has(table.id),
    noteFirst: LEAD_NAMED.has(table.id) || table.id === 'hours',
    detailHeader: table.id === 'records' ? t('auth.reports.detail') : null,
  };
}

export function reportModel(res: ReportRes): ReportModel {
  // Neraca is what stood on one day: its header says the day, and its tables need not repeat it.
  const standing = POSITION_REPORTS.has(res.report);
  return {
    report: res.report,
    range: standing
      ? t('auth.reports.asOf', { day: aiDayName(res.to) })
      : // Pajak runs from January, whatever month was picked.
        res.report === 'tax'
        ? reportRangeText(`${res.to.slice(0, 4)}-01-01`, res.to)
        : reportRangeText(res.from, res.to),
    // Pajak sets each month beside nothing but the year so far; Neraca saldo has no earlier column.
    compared:
      reportByYear(res.report) || res.report === 'accountant'
        ? ''
        : t('auth.reports.compared', {
            range: standing
              ? aiDayName(res.beforeTo)
              : reportRangeText(res.beforeFrom, res.beforeTo),
          }),
    stores: res.stores,
    tables: res.tables.map((table) =>
      tableModel(
        table,
        { to: res.to, standing, opens: res.opens },
        [
          unpricedNote(table),
          table.id === 'tax' ? taxNote(res) : null,
          table.id === 'hours' ? busiestNote(table) : null,
          explainedOf(table),
        ]
          .filter((part) => part !== null)
          .join(' ') || null,
      ),
    ),
    cut: res.cut === true,
    headline: headlineOf(res),
    // A month before the business has nothing to close: no bar at all.
    month:
      res.month === undefined || res.month.cannot === 'beforeStart' ? null : monthModel(res.month),
    tax:
      res.tax === undefined
        ? null
        : {
            settings: res.tax.settings,
            canChange: res.tax.canChange,
            summary: res.tax.settings === null ? null : taxSummary(res.tax.settings),
            payments: res.tax.payments,
          },
    journalHint: res.readsJournal === true ? journalHint(res) : null,
    journal: res.journal === undefined ? null : journalBook(res, res.journal),
  };
}

/** What the jurnal's Excel holds, and what a closed month's leaves apart. */
function journalHint(res: ReportRes): string {
  const long = Date.parse(res.to) - Date.parse(res.from) > 30 * 86_400_000;
  return [
    t(long ? 'auth.reports.journal.hintDaily' : 'auth.reports.journal.hint'),
    ...(res.month?.closed === undefined ? [] : [t('auth.reports.journal.hintClosed')]),
  ].join(' ');
}

/** The jurnal in words: accounts, stores and records named as the screens name them. */
function journalBook(res: ReportRes, journal: ReportJournal): JournalBook {
  const stores = new Map(res.stores.map((store) => [store.id, store.name] as const));
  const what = (entry: JournalEntry): string => {
    const name =
      entry.term === undefined
        ? entryKindName(entry.kind ?? '', entry.subKind ?? null, entry.throughBank === true)
        : t(`auth.reports.row.${entry.term}`);
    const said =
      entry.reversed === true ? t('auth.reports.journal.reversed', { what: name }) : name;
    return entry.about === null ? said : `${said} · ${entry.about}`;
  };
  return {
    note: t(journal.daily ? 'auth.reports.journal.allDaily' : 'auth.reports.journal.stockDaily'),
    accounts: journal.accounts.map((account) => ({
      name: account.term === undefined ? account.label : t(`auth.reports.row.${account.term}`),
      opening: account.opening,
    })),
    entries: journal.entries.map((entry) => ({
      day: entry.day,
      store: stores.get(entry.storeId) ?? '',
      what: what(entry),
      lines: entry.lines,
    })),
  };
}

/** Its lines; of a year of months, only those that had anything in them. */
function linesOf(table: ReportRes['tables'][number]): ReportRes['tables'][number]['rows'] {
  return table.id === 'months'
    ? table.rows.filter((row) => row.values.some((value) => value !== null && value !== 0))
    : table.rows;
}

/** The hour with the most sales, so an owner sees when the counter needs another pair of hands. */
function busiestNote(table: ReportRes['tables'][number]): string | null {
  const at = table.columns.findIndex((column) => column.id === 'sales') - 1;
  const most = Math.max(0, ...table.rows.map((row) => row.values[at] ?? 0));
  if (most === 0 || table.rows.length < 2) return null;
  const busiest = table.rows.find((row) => row.values[at] === most)!;
  return t('auth.reports.busiest', { hour: hourLabel(busiest.key) });
}

/** What the Pajak table counts, and how the business pays. */
function taxNote(res: ReportRes): string | null {
  const settings = res.tax?.settings ?? null;
  if (settings === null) return null;
  const final = paysFinal(settings, Number(res.to.slice(0, 4)));
  return [
    t('auth.reports.tax.note.omzet'),
    ...(final
      ? [
          ...(settings.form === 'person' ? [t('auth.reports.tax.note.person')] : []),
          t('auth.reports.tax.note.final'),
        ]
      : [t('auth.reports.tax.note.general')]),
    ...(settings.pkp ? [t('auth.reports.tax.pkpHint')] : []),
  ].join(' ');
}

function monthModel(month: NonNullable<ReportRes['month']>): ReportMonthModel {
  const name = aiMonthName(month.month);
  const closed = month.closed ?? null;
  return {
    month: month.month,
    name,
    nextName: aiMonthName(monthAfter(month.month)),
    closed: closed !== null,
    status:
      closed === null
        ? t('auth.reports.month.open')
        : closed.by === ''
          ? t('auth.reports.month.closedOn', { day: aiDayName(storeDayOf(closed.at)) })
          : t('auth.reports.month.closed', {
              day: aiDayName(storeDayOf(closed.at)),
              name: closed.by,
            }),
    action:
      month.can === undefined
        ? null
        : { kind: month.can, label: t(`auth.reports.month.action.${month.can}`) },
    // A later month closed, or not the person's to close: nothing for them to do about it.
    hint:
      month.cannot === 'tooEarly'
        ? t('auth.reports.month.tooEarly', {
            day: aiDayName(
              `${monthAfter(month.month)}-${String(MONTH_CLOSE_DAY).padStart(2, '0')}`,
            ),
          })
        : month.cannot === 'earlierOpen'
          ? t('auth.reports.month.earlierOpen')
          : null,
  };
}

function headlineOf(res: ReportRes): ReportHeadline | null {
  const lead = HEADLINE[res.report];
  const table = res.tables.find((one) => one.id === lead?.table);
  // One row alone (a business of one store) has no total: it is the total.
  const row = table?.total ?? (table?.rows.length === 1 ? table.rows[0] : undefined);
  if (lead === undefined || table === undefined || row === undefined) return null;
  const total = rowModel(table.id, row, table.columns, res.opens);
  const at =
    lead.column === undefined
      ? 0
      : table.columns.findIndex((column) => column.id === lead.column) - 1;
  const cell = total.cells[at];
  return cell === undefined
    ? null
    : {
        label:
          lead.column === undefined
            ? total.label
            : t(`auth.reports.column.${lead.named ?? lead.column}`),
        cell,
      };
}

/** A figure whose records can be opened: its table, its column, and the row it is in. */
export interface ReportFigure {
  readonly table: ReportTableModel;
  readonly column: ReportColumnModel;
  readonly row: ReportRowModel;
  /** Whether it is the total's: every row's records. */
  readonly total: boolean;
}

/** The figures of a row that open their records, those with something to list first. */
export function openableFigures(
  table: ReportTableModel,
  row: ReportRowModel,
): readonly ReportColumnModel[] {
  if (!row.opens) return [];
  const opening = table.columns
    .map((column, index) => ({ column, cell: row.cells[index]! }))
    .filter(({ column }) => column.opens);
  const ordered = [
    ...opening.filter(({ cell }) => cell.value !== 0 && cell.value !== null),
    ...opening.filter(({ cell }) => cell.value === 0),
  ].map(({ column }) => column);
  // Figures counted from the same records open one list, offered once.
  return ordered.filter(
    (column, index) =>
      ordered.findIndex(
        (other) => drillList(table.id, other.id) === drillList(table.id, column.id),
      ) === index,
  );
}

/** The store a report's file is of: the one it counts, or "Semua toko". */
export function reportStoreText(report: Pick<ReportModel, 'stores'>): string {
  const [only, another] = report.stores;
  return only !== undefined && another === undefined ? only.name : t('auth.overview.allStores');
}

/** What the server is asked for a figure's records. */
/** The figure as `openableFigures` offers it: one of two counted from the same records stands for both. */
export function offeredFigure(figure: ReportFigure): ReportFigure {
  const { table, row, column } = figure;
  const list = drillList(table.id, column.id);
  const offered = openableFigures(table, row).find((one) => drillList(table.id, one.id) === list);
  return offered === undefined ? figure : { ...figure, column: offered };
}

export function reportOpenOf(figure: ReportFigure): {
  readonly table: ReportTableId;
  readonly column: ReportColumnId;
  readonly row: string;
} {
  return {
    table: figure.table.id,
    column: figure.column.id,
    row: figure.total ? '' : figure.row.key,
  };
}

/** "Uang masuk · Toko Abepura"; the total's is the figure's name alone. */
export function reportFigureTitle(figure: ReportFigure): string {
  // Laba rugi's lines name their figure themselves ("Modal sparepart").
  if (figure.table.id === 'profit' || figure.table.id === 'cashflow') return figure.row.label;
  if (figure.table.id === 'costs') return figure.total ? figure.table.title : figure.row.label;
  return figure.total ? figure.column.header : `${figure.column.header} · ${figure.row.label}`;
}
