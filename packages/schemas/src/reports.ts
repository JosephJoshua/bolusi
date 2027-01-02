// Laporan (docs/product-scope.md, "Laporan and Pembukuan"): fixed owner reports, counted on the
// server as the person for a period beside the one before, never kept on a device. Every report is
// tables of named columns, so one table draws them all on the phone and the PC, and one sheet
// writes each to Excel.
import { z } from 'zod';

import { OVERVIEW_CARDS, OVERVIEW_FIGURES, OverviewReq, zStoreDay } from './ai.js';

/** The reports, in the order Laporan lists them. */
export const REPORTS = [
  'stores',
  'profit',
  /** Laba rugi of a year, each month a column. */
  'months',
  'balance',
  'cashflow',
  'accountant',
  'sales',
  'repairs',
  'returns',
  'staff',
  'stock',
  'money',
  'tax',
] as const;
export type ReportId = (typeof REPORTS)[number];

/** The bookkeeping reports: what an accountant reads (`platform.read_books`). */
export const BOOK_REPORTS = [
  'profit',
  'months',
  'balance',
  'cashflow',
  'accountant',
  'tax',
] as const satisfies readonly ReportId[];
export const isBookReport = (report: ReportId): boolean =>
  (BOOK_REPORTS as readonly ReportId[]).includes(report);

/** Every column a report can have; each names its heading (`reports.column.<id>`). */
export const REPORT_COLUMNS = [
  'store',
  'payments',
  'income',
  'profit',
  'margin',
  'outside',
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
  /** Carts emptied before they were paid. */
  'emptiedCarts',
  /** Orders sent to the cashier that nobody paid, and those the cashier took something off. */
  'unpaidOrders',
  'takenOffOrders',
  /** How many discounts and price drops `discounts` adds up. */
  'discountCount',
  /** Sales cancelled, and goods brought back for money (a swap is neither). */
  'salesCancelled',
  'salesReturned',
  'refused',
  'pieces',
  'stockValue',
  'rusakPieces',
  'stockLoss',
  'lastMoved',
  'record',
  'when',
  'line',
  'account',
  'debit',
  'credit',
  'month',
  'omzet',
  'taxable',
  'pph',
  'customer',
  'hour',
  /** Sales made, a cancelled one left out. */
  'sales',
  /** Kartu stok: usable pieces before the days (or first counted in them), in, out, corrected by counts, and left after them. */
  'opening',
  'cameIn',
  'wentOut',
  'recounted',
  'closing',
  /** Kembali garansi: why, claims, those a part or poor work caused, and that against the work done. */
  'reason',
  'claims',
  'blamed',
  'returnRate',
  /** Phones back for the same repair within 30 days as an ordinary servisan. */
  'repeats',
  'used',
  'faulty',
  'faultRate',
  /** Pieces bad before they served: on the shelf, on the bench or brought back by a buyer. */
  'dead',
  'partsCost',
  /** One store's payments by payment method. */
  'methodCash',
  'methodQris',
  'methodEdc',
  'methodTransfer',
  /** A store's cash: held before, paid in, to the bank and the owner (below zero), the rest, left. */
  'cashOpening',
  'cashIn',
  'cashBanked',
  'cashToOwner',
  'cashOther',
  'cashLeft',
  /** Of `cashToOwner`, what no owner has said they received. */
  'cashUnconfirmed',
  /** A store's Bayar nanti: owed before, newly taken, paid back (below zero), the rest, still owed. */
  'creditOpening',
  'creditNew',
  'creditPaid',
  'creditOther',
  'creditLeft',
  /** Glue and tools taken from stock for work, and those bought with the store's cash. */
  'fromStock',
  'bought',
] as const;
export type ReportColumnId = (typeof REPORT_COLUMNS)[number];

/** Every table a report can show; each names its title (`reports.table.<id>`). */
export const REPORT_TABLES = [
  'stores',
  'methods',
  /** Each store's payments, a method to a column. */
  'methodStores',
  /** Where each store's cash went, and what is still in its drawers. */
  'storeCash',
  /** What each store's customers took unpaid, paid back and still owe. */
  'storeCredit',
  'owed',
  'suppliers',
  'items',
  'categories',
  'customers',
  'cashiers',
  'hours',
  'technicians',
  'repairTypes',
  /** Glue and tools each technician took from stock or bought. */
  'repairSupplies',
  'returnReasons',
  'returnTypes',
  'returnParts',
  'returnSuppliers',
  /** A technician and one repair type to a row, keyed `<technician>|<repair type>`. */
  'returnTechnicians',
  'staff',
  'stockStores',
  'stockLosses',
  'stockCard',
  'slowItems',
  'profit',
  /** Biaya toko by category, keyed by the category's id. */
  'costs',
  'months',
  'unpriced',
  'assets',
  'debts',
  'equity',
  'cashflow',
  'trial',
  'tax',
  'records',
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
  'otherCustomers',
  /** Whoever else an order went through: the cashier who opened it, or whoever sent it. */
  'order.openedBy',
  'order.sentBy',
  /** Done by Bolusi itself, by nobody of the business. */
  'automatic',
  /** Sales with no customer named. */
  'noCustomer',
  'noTechnician',
  'noCategory',
  /** Pieces that could be from more than one supplier, or from none on record. */
  'supplierUnsure',
  'return.part',
  'return.work',
  'return.damage',
  'return.none',
  /** Still being worked on. */
  'return.open',
  /** Finished with no reason given, or given back unrepaired, which asks none. */
  'return.unsaid',
  'record.payment',
  'record.cashCount',
  'record.banked',
  'record.toOwner',
  'record.kas',
  /** What a drawer already held as the days began. */
  'record.before',
  /** Cash moves of drawers the person does not open, added up without saying what they were. */
  'record.keptDrawer',
  /** Money a store paid its Gudang for Kiriman. */
  'record.gudangPaid',
  'record.count',
  'record.repriced',
  'record.lost',
  'record.found',
  'record.credit',
  'record.sold',
  'record.unsold',
  'record.warranty',
  'record.used',
  'record.putBack',
  'record.received',
  'record.receiptVoided',
  'record.transferIn',
  'record.transferOut',
  'record.transferBack',
  'record.supplierReturn',
  'record.returnBack',
  'record.consignmentOut',
  'record.toRusak',
  'record.fromRusak',
  /** What a payout paid a person, or a kasbon installment held back from it. */
  'record.salary',
  'record.commission',
  'record.salaryCommission',
  'record.salaryBonus',
  'record.salaryCommissionBonus',
  'record.bonus',
  'record.thr',
  'record.payKasbon',
  /** What a closed month's records come to now beyond what it closed with, with no record of its own. */
  'record.sinceClose',
  /** Pay counted in the figure, for someone who may not read how much. */
  'record.pay',
  'line.revenue',
  'line.sales',
  'line.otherIncome',
  'line.shipped',
  'line.parts',
  'line.supplies',
  'line.goods',
  'line.costs',
  'line.bankFees',
  'line.salaries',
  'line.stock',
  'line.cash',
  'line.depreciation',
  'line.interest',
  'line.tax',
  /** What changed in closed months after they were closed (Tutup bulan), in the first open one. */
  'line.correction',
  'netProfit',
  /** Store costs filed under no category, or not a cost someone recorded (a kasbon written off). */
  'cost.other',
  /** The same with pay in it, for someone who does not see pay apart. */
  'cost.otherAndPay',
  'asset.money',
  'asset.receivable',
  'asset.advances',
  /** Store costs paid for months still to come (rent a year ahead). */
  'asset.prepaid',
  /** More paid over for BPJS and PPh 21 than was held back of pay. */
  'asset.staffDues',
  /** The same for someone who does not see pay. */
  'asset.other',
  'asset.stock',
  /** Damaged parts set aside as Rusak: still worth their cost until written off or returned. */
  'asset.rusak',
  /** Parts sent back to a supplier whose return is not settled yet: still the store's, at cost. */
  'asset.returns',
  /** Paid to suppliers ahead of their bills, and their credit notes not used yet. */
  'asset.suppliers',
  /** On a supplier's nota already, not counted in yet. */
  'asset.awaited',
  'asset.equipment',
  /** Parts sent to another store that are not counted in there yet: the sender's, at its cost. */
  'asset.transit',
  'asset.gudang',
  'debt.suppliers',
  /** Parts counted in from an order whose bill is not recorded yet. */
  'debt.unbilled',
  /** BPJS and PPh 21 held back of pay, with the store's own share, not paid over yet. */
  'debt.staffDues',
  /** The same for someone who does not see pay. */
  'debt.other',
  'debt.loans',
  'debt.deposits',
  /** Money customers left with the stores to buy from later (Titipan). */
  'debt.customerDeposits',
  'debt.gudang',
  'equity.owner',
  'assetsTotal',
  'debtsTotal',
  'flow.opening',
  'flow.customers',
  'flow.otherIncome',
  'flow.ownerIn',
  'flow.ownerOut',
  'flow.costs',
  'flow.salaries',
  'flow.advances',
  'flow.suppliers',
  'flow.gudang',
  'flow.equipment',
  'flow.loans',
  'flow.tax',
  'flow.cash',
  'flow.started',
  'flow.other',
  /** The same for money: what closed months hold now beyond what they closed with. */
  'flow.correction',
  'flow.closing',
  'acct.cash',
  'acct.capital',
  'acct.draw',
  'acct.opening',
  /** Parts sent to or from stores that owe each other nothing for them. */
  'acct.transfers',
  /** Notas for parts bought without an order, which no delivery stands against. */
  'acct.noOrder',
  /** What keeps the two sides apart, when something does. */
  'acct.unexplained',
  'acct.receivable',
  'acct.advances',
  'acct.prepaid',
  'acct.stock',
  'acct.rusak',
  'acct.returns',
  'acct.transit',
  'acct.supplierCredit',
  'acct.awaited',
  'acct.equipment',
  'acct.gudangOwed',
  'acct.suppliers',
  'acct.unbilled',
  'acct.staffDues',
  /** The same for someone who does not see pay. */
  'acct.other',
  'acct.loans',
  'acct.deposits',
  'acct.customerDeposits',
  'acct.gudang',
  // The jurnal's own, one account for what goes both ways with someone (ReportJournal).
  /** What customers owe, less what they paid ahead on a servisan or sale. */
  'acct.customerNet',
  /** What suppliers are owed, less what they were paid ahead or owe back. */
  'acct.supplierNet',
  /** What stores and their Gudang owe each other. */
  'acct.gudangNet',
  /** Stock and Rusak together. */
  'acct.shelf',
  'record.nota',
  /** What a store paid its Gudang, which keeps no drawer: it went to the owner. */
  'record.gudangToOwner',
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
 * (`125` is 12,5%), whole days, or a moment (epoch ms).
 */
export const REPORT_UNITS = ['text', 'count', 'rupiah', 'permille', 'days', 'time'] as const;
export type ReportUnit = (typeof REPORT_UNITS)[number];

/**
 * The figures that open their records, by table: a row's cell lists what it counts, the total's
 * lists every row's. Rows the app names itself as a group of others ("Barang lainnya") do not open.
 */
export const REPORT_DRILLS: Readonly<Partial<Record<ReportTableId, readonly ReportColumnId[]>>> = {
  stores: ['payments', 'income', 'profit', 'returned', 'cashDifference'],
  methods: ['amount'],
  methodStores: ['payments', 'methodCash', 'methodQris', 'methodEdc', 'methodTransfer'],
  storeCash: ['cashIn', 'cashBanked', 'cashToOwner', 'cashUnconfirmed'],
  storeCredit: ['creditLeft', 'creditNew', 'creditPaid'],
  items: ['sold', 'income'],
  categories: ['sold', 'income'],
  customers: ['income'],
  cashiers: ['income'],
  hours: ['income'],
  technicians: ['returned', 'income', 'cancelled'],
  repairTypes: ['returned'],
  repairSupplies: ['fromStock', 'bought'],
  returnReasons: ['claims'],
  returnTypes: ['blamed', 'claims', 'repeats'],
  returnParts: ['faulty'],
  returnSuppliers: ['faulty'],
  returnTechnicians: ['blamed'],
  staff: [
    'cashDifference',
    'discounts',
    'discountCount',
    'voided',
    'emptiedCarts',
    'unpaidOrders',
    'takenOffOrders',
    'salesCancelled',
    'salesReturned',
    'cancelled',
    'damaged',
    'countedShort',
  ],
  owed: ['unpaid', 'records'],
  suppliers: ['owed', 'notDue', 'late30', 'late60', 'lateMore'],
  stockLosses: ['stockLoss'],
  stockCard: ['cameIn', 'wentOut', 'recounted'],
  profit: ['amount'],
  costs: ['amount'],
  cashflow: ['amount'],
};

/** Whether a table's figure opens its records. */
export function drillable(table: ReportTableId, column: ReportColumnId): boolean {
  return REPORT_DRILLS[table]?.includes(column) === true;
}

/** The tables counted from the same sale lines (Laporan › Penjualan). */
const SALES_TABLES: ReadonlySet<ReportTableId> = new Set([
  'items',
  'categories',
  'customers',
  'cashiers',
  'hours',
]);

/**
 * The list a figure opens: figures counted from the same records (a part's pieces sold and money
 * taken) open the same list.
 */
export function drillList(table: ReportTableId, column: ReportColumnId): string {
  if (SALES_TABLES.has(table)) return 'sales';
  if (column === 'discountCount') return 'discounts';
  return column === 'records' ? 'unpaid' : column;
}

/** The most records one figure lists, newest first. */
export const REPORT_MAX_RECORDS = 200;

/** A calendar month, "2026-11". */
export const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const MONTH_ACTIONS = ['close', 'reopen'] as const;
export type MonthAction = (typeof MONTH_ACTIONS)[number];

/**
 * Why a month cannot be closed or opened now: before the business's first month, before the 5th of
 * the month after, an earlier month still open, a later month already closed, or not every store's
 * books the person's to close.
 */
export const MONTH_REFUSALS = [
  'beforeStart',
  'tooEarly',
  'earlierOpen',
  'laterClosed',
  'notOwner',
] as const;
export type MonthRefusal = (typeof MONTH_REFUSALS)[number];

/** The day of the month after from which a month may be closed. */
export const MONTH_CLOSE_DAY = 5;

/** "2026-11" → "2026-11-01". */
export function monthStart(month: string): string {
  return `${month}-01`;
}

/** "2026-11" → "2026-11-30". */
export function monthEnd(month: string): string {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year!, number!, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, '0')}`;
}

/** The month before, "2027-01" → "2026-12". */
export function monthBefore(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return number === 1
    ? `${String(year! - 1)}-12`
    : `${String(year)}-${String(number! - 1).padStart(2, '0')}`;
}

/** The month after, "2026-12" → "2027-01". */
export function monthAfter(month: string): string {
  const [year, number] = month.split('-').map(Number);
  return number === 12
    ? `${String(year! + 1)}-01`
    : `${String(year)}-${String(number! + 1).padStart(2, '0')}`;
}

/** The month a period is, when it is one whole calendar month; else null. */
export function wholeMonth(from: string, to: string): string | null {
  const month = from.slice(0, 7);
  return from === monthStart(month) && to === monthEnd(month) ? month : null;
}

/**
 * Whether the month can be closed or opened now, as the rules stand, leaving out who asks: closed
 * from the 5th of the month after, in order, and only the last closed opened again.
 */
export function monthRule(
  month: string,
  /** The months closed now, oldest first. */
  closed: readonly string[],
  firstOpen: string,
  today: string,
): { readonly can: 'close' | 'reopen' } | { readonly cannot: MonthRefusal } {
  if (closed.includes(month)) {
    return closed.at(-1) === month ? { can: 'reopen' } : { cannot: 'laterClosed' };
  }
  // Months are closed in order from the first, so an open month before it is before the business.
  if (month < firstOpen) return { cannot: 'beforeStart' };
  if (today < `${monthAfter(month)}-${String(MONTH_CLOSE_DAY).padStart(2, '0')}`) {
    return { cannot: 'tooEarly' };
  }
  return month === firstOpen ? { can: 'close' } : { cannot: 'earlierOpen' };
}

export const ReportReq = z
  .object({
    report: z.enum(REPORTS),
    /** Store days (WIT), both ends included. */
    from: zStoreDay,
    to: zStoreDay,
    /** Only this store; absent, every store the person may read. */
    storeId: z.string().uuid().optional(),
    /**
     * The records behind one figure (`REPORT_DRILLS`) instead of the report: its table, its
     * column, and its row's key, '' for the total. The answer is one table, `records`.
     */
    open: z
      .object({
        table: z.enum(REPORT_TABLES),
        column: z.enum(REPORT_COLUMNS),
        row: z.string().max(160),
      })
      .strict()
      .optional(),
    /** With `accountant`: its jurnal beside the table (`ReportJournal`), for the Excel file. */
    journal: z.literal(true).optional(),
  })
  .strict();
export type ReportReq = z.infer<typeof ReportReq>;
/** The figure whose records are asked: its table, column and row (`''` the total). */
export type ReportOpen = NonNullable<ReportReq['open']>;

const zCell = z.number().int().nullable();

export const ReportColumn = z.object({
  id: z.enum(REPORT_COLUMNS),
  unit: z.enum(REPORT_UNITS),
  /** Whether the period before is counted beside it. */
  compares: z.boolean(),
  /** The month a column counts, where each month is a column (`months`): it names the heading. */
  month: zMonth.optional(),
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
  /**
   * A record's where and who ("Toko Abepura · Maria"), or the second half of a report row's name:
   * the repair type of a technician's row. Absent on other rows.
   */
  detail: z.string().optional(),
  /** A record Bolusi made itself: the app says so where another names its person. */
  automatic: z.boolean().optional(),
  /** A servisan or bill past its day: by how many days. */
  lateDays: z.number().int().positive().optional(),
  /**
   * What a record's row opens, under the kind the app's places know (modules record-kinds.tsx).
   * Only on a record kept in the asking device's store: its lists hold no other.
   */
  record: z.object({ kind: z.string(), id: z.string() }).optional(),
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
  /**
   * Repairs by outside technicians whose price nobody filled in yet: why their cost, and the profit
   * it comes off, show no figure. Absent when every price is known.
   */
  outsideUnpriced: z.number().int().positive().optional(),
});
export type ReportTable = z.infer<typeof ReportTable>;

/**
 * How the business is taxed (optional, off by default): its form, whether it is PKP, and for a
 * CV, PT or koperasi the last year it may still pay PPh final 0.5% (PP 20/2026 keeps it only for
 * those that had it, until their time runs out). Individuals and PT perorangan keep it.
 */
export const TAX_FORMS = ['person', 'personalPt', 'cv', 'pt', 'cooperative'] as const;
export type TaxForm = (typeof TAX_FORMS)[number];

export const TaxSettings = z
  .object({
    form: z.enum(TAX_FORMS),
    pkp: z.boolean(),
    finalUntil: z.number().int().min(2018).max(2100).optional(),
  })
  .strict();
export type TaxSettings = z.infer<typeof TaxSettings>;

/** Turning tax on with its settings, changing them, or turning it off (null). */
export const TaxSettingsReq = z.object({ settings: TaxSettings.nullable() }).strict();
export type TaxSettingsReq = z.infer<typeof TaxSettingsReq>;

/** PPh final: 0.5% of the month's omzet; an individual's first Rp 500 juta of a year is free. */
export const PPH_FINAL_PERMILLE = 5;
export const PPH_FREE_OMZET = 500_000_000;

/** Whether the form pays PPh final in `year`. */
export function paysFinal(settings: TaxSettings, year: number): boolean {
  if (settings.form === 'person' || settings.form === 'personalPt') return true;
  return settings.finalUntil !== undefined && year <= settings.finalUntil;
}

/** The day of the next month PPh final is due by. */
const PPH_DUE_DAY = 15;

/** The last day a month's PPh final can be paid on time. */
export const pphDueOn = (month: string): string => `${monthAfter(month)}-${String(PPH_DUE_DAY)}`;

/** A month's PPh final: what Bolusi counts, by when, and the payment recorded for it. */
export const TaxPayment = z.object({
  month: zMonth,
  amount: z.number().int().min(0),
  dueOn: zStoreDay,
  paid: z
    .object({
      id: z.string().uuid(),
      amount: z.number().int(),
      on: zStoreDay,
      /** The store that recorded it, where it is cancelled; null in a business of one store. */
      store: z.string().nullable().default(null),
    })
    .nullable(),
});
export type TaxPayment = z.infer<typeof TaxPayment>;

/** One entry of the jurnal: its lines' debits and credits are equal. */
export const JournalEntry = z.object({
  day: zStoreDay,
  storeId: z.string().uuid(),
  /** What Kas's record it is, as Kas keeps it (`money_entries.kind`, `sub_kind`); or a `term`. */
  kind: z.string().optional(),
  subKind: z.string().optional(),
  term: z.enum(REPORT_TERMS).optional(),
  /** The move went through a bank account, not a drawer. */
  throughBank: z.boolean().optional(),
  /** The record was cancelled later, and this puts its money back. */
  reversed: z.boolean().optional(),
  /** Its document, name, category and reason; null for a day's entries added up. */
  about: z.string().nullable(),
  /** Each account by its place in `accounts`, with the amount: a debit above zero, a credit below. */
  lines: z.array(z.tuple([z.number().int().min(0), z.number().int()])),
});
export type JournalEntry = z.infer<typeof JournalEntry>;

/**
 * The jurnal behind Neraca saldo, in the order of its days: each account's opening and entries come
 * to what Neraca saldo shows of it.
 */
export const ReportJournal = z.object({
  /** Whether charges and payments are added up by day, as a period over a month has them. */
  daily: z.boolean(),
  accounts: z.array(
    z.object({
      /** A drawer's or bank account's name; empty where the app names it (`term`). */
      label: z.string(),
      term: z.enum(REPORT_TERMS).optional(),
      /** What it held before the period: a debit above zero, a credit below. */
      opening: z.number().int(),
    }),
  ),
  entries: z.array(JournalEntry),
});
export type ReportJournal = z.infer<typeof ReportJournal>;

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
  /** Whether the figures open their records: not for someone who reads only the books. */
  opens: z.boolean(),
  /** Records asked (`open`): more than `REPORT_MAX_RECORDS`, the oldest left out. */
  cut: z.boolean().optional(),
  /** Untuk akuntan: whether the person may take the jurnal, and the jurnal when it was asked. */
  readsJournal: z.boolean().optional(),
  journal: ReportJournal.optional(),
  /** Pajak: the business's tax settings (null while off), and whether the person may change them. */
  tax: z
    .object({
      settings: TaxSettings.nullable(),
      canChange: z.boolean(),
      /** The finished months' PPh final, for whoever keeps every store's books. */
      payments: z.array(TaxPayment).default([]),
    })
    .optional(),
  /** A calendar month's books (Tutup bulan), for a period that is one whole month. */
  month: z
    .object({
      month: zMonth,
      /** When and by whom it was closed; absent while open. */
      closed: z.object({ at: z.number().int(), by: z.string() }).optional(),
      /** What the person may do with it now, or why not. */
      can: z.enum(MONTH_ACTIONS).optional(),
      cannot: z.enum(MONTH_REFUSALS).optional(),
    })
    .optional(),
});
export type ReportRes = z.infer<typeof ReportRes>;

/**
 * Closing a month (its figures stay as they are), or opening it again; on a shared device both
 * need the approval PIN (a decision session), as money through an account does.
 */
export const MonthCloseReq = z
  .object({
    month: zMonth,
    action: z.enum(MONTH_ACTIONS),
    /** Why it is opened again: kept with the record of it. */
    reason: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .refine((req) => req.action === 'close' || req.reason !== undefined, { path: ['reason'] });
export type MonthCloseReq = z.infer<typeof MonthCloseReq>;

/** POST /v1/ai/overview/records: the records behind one figure of a Beranda card. */
export const OverviewRecordsReq = OverviewReq.extend({
  card: z.enum(OVERVIEW_CARDS),
  figure: z.enum(OVERVIEW_FIGURES),
  /** The key of the card's row they are kept to (a store, a day, a category); absent, every one. */
  row: z.string().max(160).optional(),
}).strict();
export type OverviewRecordsReq = z.infer<typeof OverviewRecordsReq>;

export const OverviewRecordsRes = z.object({
  from: zStoreDay,
  to: zStoreDay,
  /** The stores counted. */
  stores: z.array(z.object({ id: z.string(), name: z.string() })),
  /** One table, `records`, as Laporan lists a figure's. */
  table: ReportTable,
  /** More than `REPORT_MAX_RECORDS`: the oldest are left out. */
  cut: z.boolean(),
});
export type OverviewRecordsRes = z.infer<typeof OverviewRecordsRes>;
