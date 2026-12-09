// Laporan (docs/product-scope.md, "Laporan and Pembukuan"): fixed owner reports, counted on the
// server as the person for a period beside the one before, never kept on a device. Every report is
// tables of named columns, so one table draws them all on the phone and the PC, and one sheet
// writes each to Excel.
import { z } from 'zod';

import { zStoreDay } from './ai.js';

/** The reports, in the order Laporan lists them. */
export const REPORTS = ['stores', 'sales', 'repairs', 'staff', 'stock', 'money'] as const;
export type ReportId = (typeof REPORTS)[number];

/** Every column a report can have; each names its heading (`reports.column.<id>`). */
export const REPORT_COLUMNS = [
  'store',
  'payments',
  'income',
  'profit',
  'margin',
  'returned',
  'cashDifference',
  'method',
  'amount',
  'share',
  'age',
  'owed',
  'unpaid',
  'records',
  'supplier',
  'notDue',
  'late30',
  'late60',
  'lateMore',
  'item',
  'category',
  'sold',
  'cost',
  'technician',
  'repairType',
  'cancelled',
  'person',
  'discounts',
  'voided',
  'damaged',
  'countedShort',
  'refused',
  'pieces',
  'stockValue',
  'rusakPieces',
  'stockLoss',
  'lastMoved',
] as const;
export type ReportColumnId = (typeof REPORT_COLUMNS)[number];

/** Every table a report can show; each names its title (`reports.table.<id>`). */
export const REPORT_TABLES = [
  'stores',
  'methods',
  'owed',
  'suppliers',
  'items',
  'categories',
  'technicians',
  'repairTypes',
  'staff',
  'stockStores',
  'stockLosses',
  'slowItems',
] as const;
export type ReportTableId = (typeof REPORT_TABLES)[number];

/** Rows the app names itself (`reports.row.<term>`): the total, payment methods, ages. */
export const REPORT_TERMS = [
  'total',
  'method.cash',
  'method.qris',
  'method.edc',
  'method.transfer',
  'age.upTo30',
  'age.upTo60',
  'age.upTo90',
  'age.over90',
  'others',
  'noTechnician',
  'noCategory',
] as const;
export type ReportTerm = (typeof REPORT_TERMS)[number];

/** The longest period one report covers, so a report stays cheap to count. */
export const REPORT_MAX_DAYS = 400;

/** A `YYYY-MM-DD` day's last day of its month. */
function lastOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The period a report is compared with. One starting on the 1st of a month is set beside the same
 * days as many months back: 1-9 Desember beside 1-9 November, Oktober beside all of September,
 * this year so far beside last year up to the same day. Any other period is set beside as many
 * days just before it.
 */
export function comparedPeriod(from: string, to: string): { from: string; to: string } {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number];
  const day = (y: number, m: number, d: number) =>
    new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
  if (fd !== 1) {
    const length = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
    return { from: day(fy, fm, fd - length - 1), to: day(fy, fm, fd - 1) };
  }
  const months = (ty - fy) * 12 + (tm - fm) + 1;
  const back = (y: number, m: number) => {
    const at = new Date(Date.UTC(y, m - 1 - months, 1));
    return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1 };
  };
  const start = back(fy, fm);
  const end = back(ty, tm);
  const endLast = lastOfMonth(end.y, end.m);
  // A month's last day stands beside the last day of the month it is compared with.
  const endDay = td === lastOfMonth(ty, tm) ? endLast : Math.min(td, endLast);
  return { from: day(start.y, start.m, 1), to: day(end.y, end.m, endDay) };
}

/**
 * What a column holds: text, a count of things, whole rupiah, a share in tenths of a percent
 * (`125` is 12,5%), or whole days.
 */
export const REPORT_UNITS = ['text', 'count', 'rupiah', 'permille', 'days'] as const;
export type ReportUnit = (typeof REPORT_UNITS)[number];

export const ReportReq = z
  .object({
    report: z.enum(REPORTS),
    /** Store days (WIT), both ends included. */
    from: zStoreDay,
    to: zStoreDay,
    /** Only this store; absent, every store the person may read. */
    storeId: z.string().uuid().optional(),
  })
  .strict();
export type ReportReq = z.infer<typeof ReportReq>;

const zCell = z.number().int().nullable();

export const ReportColumn = z.object({
  id: z.enum(REPORT_COLUMNS),
  unit: z.enum(REPORT_UNITS),
  /** Whether the period before is counted beside it. */
  compares: z.boolean(),
});
export type ReportColumn = z.infer<typeof ReportColumn>;

export const ReportRow = z.object({
  key: z.string(),
  /** The row's name as the business keeps it: a store, a supplier. */
  label: z.string(),
  /** A row the app names itself (`reports.row.<term>`: a payment method, an age), else absent. */
  term: z.enum(REPORT_TERMS).optional(),
  /** One per column after the first (the label's); null where it cannot be read or has no value. */
  values: z.array(zCell),
  /** The period before, one per column; null where the column does not compare. */
  before: z.array(zCell),
});
export type ReportRow = z.infer<typeof ReportRow>;

export const ReportTable = z.object({
  id: z.enum(REPORT_TABLES),
  /** The label column first, then the figures. */
  columns: z.array(ReportColumn),
  rows: z.array(ReportRow),
  /** The table's total row, or null when adding its rows up means nothing. */
  total: ReportRow.nullable(),
  /** What stood at the end of the period (money still owed), not what happened over it. */
  snapshot: z.boolean(),
});
export type ReportTable = z.infer<typeof ReportTable>;

export const ReportRes = z.object({
  report: z.enum(REPORTS),
  from: zStoreDay,
  to: zStoreDay,
  /** The period before, as long as this one and ending the day before it starts. */
  beforeFrom: zStoreDay,
  beforeTo: zStoreDay,
  /** The stores the report covers. */
  stores: z.array(z.object({ id: z.string().uuid(), name: z.string() })),
  /** Today as a store day, so a period still running says "sampai hari ini". */
  today: zStoreDay,
  tables: z.array(ReportTable),
});
export type ReportRes = z.infer<typeof ReportRes>;
