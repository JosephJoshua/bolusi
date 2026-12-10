// Laporan (docs/product-scope.md, "Laporan and Pembukuan"): a fixed report as both apps draw it,
// each figure in words beside the period before, and each table as an Excel sheet. The periods a
// report offers, counted in store days. NODE-SAFE.
import { formatDateTime, formatMoney, formatNumber, t } from '@bolusi/i18n';
import { builtInLabel } from '@bolusi/modules/repair';
import { drillable, drillList } from '@bolusi/schemas';
import type {
  ReportColumn,
  ReportColumnId,
  ReportId,
  ReportRes,
  ReportRow,
  ReportTableId,
  ReportUnit,
} from '@bolusi/schemas';

import { aiDayName, aiMonthName } from '../ai-limits/model.js';

/** The quick periods every report offers; a month of the last year is picked apart. */
export const REPORT_PERIODS = ['thisMonth', 'lastMonth', 'last7', 'thisYear'] as const;
export type ReportPreset = (typeof REPORT_PERIODS)[number];

/** A period as asked: a quick choice, or a whole calendar month (`YYYY-MM`). */
export type ReportPeriod =
  | { readonly kind: 'preset'; readonly preset: ReportPreset }
  | { readonly kind: 'month'; readonly month: string };

/** A period as one string, for a screen's state: `thisMonth`, or `month:2026-10`. */
export function reportPeriodKey(period: ReportPeriod): string {
  return period.kind === 'preset' ? period.preset : `month:${period.month}`;
}

export function reportPeriodOf(key: string): ReportPeriod {
  if (key.startsWith('month:')) return { kind: 'month', month: key.slice('month:'.length) };
  const preset = REPORT_PERIODS.find((one) => one === key);
  return { kind: 'preset', preset: preset ?? 'thisMonth' };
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
  switch (period.preset) {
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
  }
}

/** The months the month picker offers, newest first: the twelve before this one ("Bulan ini"). */
export function reportMonths(today: string): { readonly month: string; readonly label: string }[] {
  return Array.from({ length: REPORT_MONTHS_BACK }, (_, back) => {
    const month = monthBack(today, back + 1);
    return { month, label: aiMonthName(month) };
  });
}

/** How a period's button reads: its quick choice, or the month by name. */
export function reportPeriodLabel(key: string): string {
  const period = reportPeriodOf(key);
  return period.kind === 'preset'
    ? t(`auth.reports.period.${period.preset}`)
    : aiMonthName(period.month);
}

/** One figure as drawn: its text, and how it moved since the period before. */
export interface ReportCell {
  readonly value: number | null;
  /** "Rp 1.200.000", "12,5%", "3": "–" where it cannot be read. */
  readonly text: string;
  /** "▲ 25%", "▼ Rp 50.000", "Baru", or null when not compared or unchanged. */
  readonly change: string | null;
}

export interface ReportRowModel {
  readonly key: string;
  readonly label: string;
  /** A record's where and who ("Toko Abepura · Maria"); null on a report's rows. */
  readonly detail: string | null;
  /** Whether its figures open their records: not a row grouping others ("Barang lainnya"). */
  readonly opens: boolean;
  /** One per figure column. */
  readonly cells: readonly ReportCell[];
}

export interface ReportColumnModel {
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
  /** Why the total has no cost: a part sold or used with no buy price yet. */
  readonly note: string | null;
  /**
   * No figure leads the others: each row (a person's discounts, voids, Rusak) is read figure by
   * figure, each with its name, never as one amount with the rest under it.
   */
  readonly apart: boolean;
  /** For records: the heading of each one's where and who; null for a report's tables. */
  readonly detailHeader: string | null;
}

/** Tables whose figures stand apart: none of them is the row's amount. */
const APART_TABLES: ReadonlySet<ReportTableId> = new Set(['staff', 'trial']);

export interface ReportModel {
  readonly report: ReportId;
  /** "1–30 November 2026" and what it is compared with. */
  readonly range: string;
  readonly compared: string;
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  readonly tables: readonly ReportTableModel[];
  /** Records asked: more there than listed, the oldest left out. */
  readonly cut: boolean;
}

/** A rupiah figure with the sign it carries: a Kas shortfall reads "−Rp 10.000". */
function money(value: number): string {
  return value < 0 ? `\u2212${formatMoney(-value)}` : formatMoney(value);
}

/** Tenths of a percent as "12,5%". */
function percent(permille: number): string {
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
      return formatDateTime(value);
    case 'count':
    case 'text':
      return formatNumber(value);
  }
}

/**
 * How a figure moved: a share by points, an amount or count by how much in percent. An amount that
 * is or was at most nothing (a Kas difference, a loss) moves by rupiah: a percent of it says nothing.
 */
function changeOf(column: ReportColumn, now: number | null, before: number | null): string | null {
  if (!column.compares || now === null || before === null || now === before) return null;
  if (column.unit === 'permille') {
    const points = Math.abs(now - before);
    // Points always carry their tenth, so "1,0 poin" sits beside "0,1 poin" alike.
    const text = (points / 10).toFixed(1).replace('.', ',');
    return `${now > before ? '▲' : '▼'}\u00a0${t('auth.reports.points', { points: text })}`;
  }
  const arrow = now > before ? '▲' : '▼';
  if (column.unit === 'rupiah' && (before <= 0 || now < 0)) {
    return `${arrow}\u00a0${formatMoney(Math.abs(now - before))}`;
  }
  if (before === 0) return t('auth.reports.new');
  const ratio = Math.round((Math.abs(now - before) * 100) / Math.abs(before));
  // A move too small to show as a whole percent reads as unchanged, never "▲ 0%".
  if (ratio === 0) return null;
  return `${arrow}\u00a0${formatNumber(ratio)}%`;
}

/** A row's name: a term the app words, a repair type built into the app, or the business's own. */
function rowLabel(table: ReportTableId, row: ReportRow): string {
  if (row.term !== undefined) return t(`auth.reports.row.${row.term}`);
  if (table === 'repairTypes' && row.label === '') {
    return builtInLabel('repairTypes', row.key) ?? row.key;
  }
  return row.label;
}

function rowModel(
  table: ReportTableId,
  row: ReportRow,
  columns: readonly ReportColumn[],
): ReportRowModel {
  const figures = columns.slice(1);
  return {
    key: row.key,
    label: rowLabel(table, row),
    detail: row.detail ?? null,
    opens: row.term !== 'others',
    cells: figures.map((column, index) => {
      const value = row.values[index] ?? null;
      return {
        value,
        text: reportValueText(column.unit, value),
        change: changeOf(column, value, row.before[index] ?? null),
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

export function reportModel(res: ReportRes): ReportModel {
  return {
    report: res.report,
    range: reportRangeText(res.from, res.to),
    compared: t('auth.reports.compared', {
      range: reportRangeText(res.beforeFrom, res.beforeTo),
    }),
    stores: res.stores,
    tables: res.tables.map((table) => {
      const [label, ...figures] = table.columns.map((column) => ({
        id: column.id,
        header: t(`auth.reports.column.${column.id}`),
        unit: column.unit,
        opens: drillable(table.id, column.id),
      }));
      return {
        id: table.id,
        title: t(`auth.reports.table.${table.id}`),
        asOf: table.snapshot ? t('auth.reports.asOf', { day: aiDayName(res.to) }) : null,
        label: label!,
        columns: figures,
        rows: table.rows.map((row) => rowModel(table.id, row, table.columns)),
        total: table.total === null ? null : rowModel(table.id, table.total, table.columns),
        note: unpricedTotal(table) ? t('auth.reports.unpriced') : null,
        apart: APART_TABLES.has(table.id),
        detailHeader: table.id === 'records' ? t('auth.reports.detail') : null,
      };
    }),
    cut: res.cut === true,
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

/** What the server is asked for a figure's records. */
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
  if (figure.table.id === 'profit') return figure.row.label;
  return figure.total ? figure.column.header : `${figure.column.header} · ${figure.row.label}`;
}
