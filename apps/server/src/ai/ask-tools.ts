// What Tanya AI can do for a question (docs/ai.md, "Answering a question"): count a figure of the
// catalog, read a report, look up records, work out a sum, fill in work, or ask back. The model only
// names a tool and what to pass; each runs here as the person asking. One they may not use says
// "not allowed" to the model, so an answer never shows Rp 0 for what the person cannot read.
import {
  ASK_RECORDS_MAX,
  AI_BREAKDOWNS,
  AI_CHOICE_LABEL_MAX,
  AI_CHOICES_MAX,
  AI_CHOICES_MIN,
  AI_FILTERS,
  AI_MEASURES,
  AI_MEMORY_TEXT_MAX,
  AI_MESSAGE_NOTE_MAX,
  AI_ORDER_DRAFT_MAX_LINES,
  MeasureReq,
  REPORTS,
  storeDayOf,
  type AiDraft,
  type AiFilter,
  type AskChoice,
  type AskLook,
  type AskRecordKind,
  type AskSource,
  type ReportTable,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { z } from 'zod';

import { ApiError } from '../errors.js';
import { runReport } from '../reports/reports.js';
import {
  dayStart,
  measureBreakdowns,
  measureFilters,
  measurePermission,
  runMeasure,
} from './catalog.js';
import { draftedCost } from './cost-draft.js';
import { draftedMessage } from './message-draft.js';
import { keeps, type Memory } from './memories.js';
import type { NameBook } from './names.js';
import type { NoteBook } from './notes.js';
import { draftedOrder } from './order-draft.js';
import type { AiTool, AiToolCall } from './providers.js';
import {
  findBills,
  findCashMoves,
  findItems,
  findOwing,
  findRepairPrices,
  findRepairs,
  findSales,
  REPAIR_STATES,
  type FoundOver,
} from './records.js';
import { workOut } from './sum.js';

const DAY_MS = 86_400_000;
/** Rows of a report table the model reads; a longer one is cut and says so. */
const REPORT_ROWS_READ = 15;

/** Who is asking, and what they may read and do. */
export interface AskPerson {
  readonly tenantId: string;
  readonly userId: string;
  /** The store the asking device belongs to: work is filled in for it. */
  readonly storeId: string;
  /** The stores they may ask about, by name. */
  readonly stores: readonly { readonly id: string; readonly name: string }[];
  /** Of those, the stores where they hold a permission. */
  readonly readable: (permission: string) => Promise<readonly string[]>;
  /** The stores whose Laporan they may read. */
  readonly reportStoreIds: readonly string[];
  /** The store-cost categories, or null when they may not take money out of this store's drawer. */
  readonly costCategories: readonly { readonly id: string; readonly name: string }[] | null;
  /** The suppliers, or null when they may not order parts in this store. */
  readonly suppliers: readonly { readonly id: string; readonly name: string }[] | null;
  /** Whether they may message this store's servisan customers. */
  readonly messagesCustomers: boolean;
  /** Whether they hold an owner's powers: what everyone should know is theirs to say. */
  readonly owner: boolean;
  /** Whether what they ask is learned from without being told to. */
  readonly learns: boolean;
  /** What is remembered for them and for the business, oldest first. */
  readonly memories: readonly Memory[];
}

/** The remembered things they may change: their own, and an owner the business's. */
const changeable = (person: AskPerson): Memory[] =>
  person.memories.filter((one) => keeps(person, one) && !one.proposed);

/** A permission an answer was read with, in the stores it covered. */
export interface AskRead {
  readonly permission: string;
  readonly storeIds: readonly string[];
}

type SourceOf<T> = T extends unknown ? Omit<T, 'ref'> : never;

/** What came of a tool: what the model reads, and what the answer keeps of it. */
export interface ToolOutcome {
  readonly result: unknown;
  readonly source?: SourceOf<AskSource>;
  readonly reads?: readonly AskRead[];
  /** Work filled in: the answer is this, for the person to check. */
  readonly draft?: AiDraft;
  /** The work filled in changes what was filled in earlier here, rather than adding to it. */
  readonly corrects?: boolean;
  /** The model gave no amount at all, rather than one that cannot be used. */
  readonly amountLeftOut?: boolean;
  /** The parts of the list the one part of an order may be, when it is not clear which. */
  readonly readings?: readonly string[];
  /** The question reads two ways: this is asked back, with choices to tap. */
  readonly ask?: { readonly question: string; readonly choices: readonly AskChoice[] };
}

export interface ToolRun {
  readonly db: TenantDb;
  readonly person: AskPerson;
  readonly names: NameBook;
  readonly notes: NoteBook;
  readonly now: number;
}

interface Tool<A> {
  readonly description: string;
  readonly args: z.ZodType<A>;
  /** What the person sees it is doing. */
  readonly look: (args: A) => AskLook | null;
  readonly run: (args: A, on: ToolRun) => Promise<ToolOutcome>;
}

/** A tool said no: the model is told why, and can try another way or say so. */
class ToolRefusal extends Error {}

/** What the model reads when its question back was put to the person. */
export const ASKED = 'asked';

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .describe('YYYY-MM-DD');
const CORRECTS = z
  .boolean()
  .describe(
    'true only when this changes the one you filled in earlier in this conversation ("jadi 400 ribu"); false for a new one',
  );

const storeIds = z
  .array(z.string())
  .optional()
  .describe('ids of only these stores; leave out for every store');
const tool = <A>(one: Tool<A>): Tool<A> => one;

/** `from` less one field: what the model has no use for, or may not read. */
const without = <T extends object, K extends keyof T>(from: T, field: K): Omit<T, K> => {
  const rest = { ...from };
  delete (rest as Partial<T>)[field];
  return rest;
};

/** The stores asked where the person holds `permission`; refused when there are none. */
async function storesFor(
  { person }: ToolRun,
  permission: string,
  asked: readonly string[] | undefined,
): Promise<readonly string[]> {
  const allowed = await person.readable(permission);
  if (allowed.length === 0) throw new ToolRefusal('This person is not allowed to read this.');
  if (asked === undefined || asked.length === 0) return allowed;
  const outside = asked.filter((id) => !allowed.includes(id));
  if (outside.length > 0) {
    const names = person.stores.filter((one) => outside.includes(one.id)).map((one) => one.name);
    throw new ToolRefusal(
      `This person is not allowed to read this for ${names.length === 0 ? 'that store' : names.join(', ')}.`,
    );
  }
  return asked;
}

function over(
  from: string | undefined,
  to: string | undefined,
  now: number,
): FoundOver | undefined {
  if (from === undefined && to === undefined) return undefined;
  const start = from ?? '2000-01-01';
  const fromMs = dayStart(start);
  const beforeMs = dayStart(to ?? storeDayOf(now)) + DAY_MS;
  if (!(fromMs < beforeMs)) throw new ToolRefusal('"from" is after "to".');
  return { fromMs, beforeMs };
}

const found = (on: ToolRun, ids: readonly string[]) => ({
  storeIds: ids,
  storeNames: new Map(on.person.stores.map((store) => [store.id, store.name])),
  now: on.now,
});

/** A record list as the model reads it: its rows, and that there are more when it was cut. */
function listed(rows: readonly unknown[], count: number, more: object = {}): object {
  return {
    found: count,
    ...(count > rows.length ? { listed: rows.length } : {}),
    ...more,
    rows,
  };
}

const at = (ms: number | null): string | null => (ms === null ? null : storeDayOf(ms));
const looks = (kind: AskRecordKind, words?: string): AskLook => ({
  kind,
  ...(words === undefined || words.trim() === '' ? {} : { words: words.trim().slice(0, 80) }),
});

/** A report's table as the model reads it: a heading row, then the rows, each figure beside the one before. */
function tableRead(table: ReportTable): object {
  const [, ...columns] = table.columns;
  const row = (one: ReportTable['rows'][number]) => ({
    name: one.term ?? one.label,
    ...Object.fromEntries(
      columns.flatMap((column, i) => {
        const now = one.values[i] ?? null;
        const before = one.before[i] ?? null;
        const shown = (value: number | null) =>
          value === null
            ? null
            : column.unit === 'permille'
              ? `${String(value / 10)}%`
              : column.unit === 'time'
                ? storeDayOf(value)
                : value;
        return [
          [column.id, shown(now)],
          ...(column.compares ? [[`${column.id}_before`, shown(before)]] : []),
        ];
      }),
    ),
  });
  return {
    table: table.id,
    rows: table.rows.slice(0, REPORT_ROWS_READ).map(row),
    ...(table.rows.length > REPORT_ROWS_READ
      ? { rowsNotListed: table.rows.length - REPORT_ROWS_READ }
      : {}),
    ...(table.total === null ? {} : { total: row(table.total) }),
  };
}

export const ASK_TOOLS = {
  count: tool({
    description:
      'Count one figure of the catalog in the system prompt over store days. Call it several times at once to compare periods or stores.',
    args: z.object({
      measure: z.enum(AI_MEASURES),
      from: day,
      to: day.describe('YYYY-MM-DD, included'),
      by: z.enum(AI_BREAKDOWNS).describe('only a breakdown the measure lists'),
      storeIds,
      filter: z
        .object(
          Object.fromEntries(AI_FILTERS.map((name) => [name, z.string().optional()])) as Record<
            AiFilter,
            z.ZodOptional<z.ZodString>
          >,
        )
        .optional()
        .describe('only the filters the measure lists'),
    }),
    look: (args) => ({ kind: 'figure', measure: args.measure }),
    async run(args, on) {
      const filter = Object.fromEntries(
        Object.entries(args.filter ?? {}).filter(([, words]) => words?.trim()),
      );
      const query = MeasureReq.safeParse({
        measure: args.measure,
        from: args.from,
        to: args.to,
        by: args.by,
        ...(args.storeIds === undefined || args.storeIds.length === 0
          ? {}
          : { storeIds: args.storeIds }),
        ...(Object.keys(filter).length === 0 ? {} : { filter }),
      });
      if (!query.success) throw new ToolRefusal(issueOf(query.error));
      const breakdowns = measureBreakdowns(args.measure);
      if (!breakdowns.includes(args.by)) {
        throw new ToolRefusal(`${args.measure} is only counted by ${breakdowns.join(', ')}.`);
      }
      const unfit = Object.keys(filter).filter(
        (name) => !measureFilters(args.measure).includes(name as AiFilter),
      );
      if (unfit.length > 0) {
        throw new ToolRefusal(`${args.measure} cannot be filtered by ${unfit.join(', ')}.`);
      }
      const permission = measurePermission(args.measure);
      await storesFor(on, permission, args.storeIds);
      const figure = await runMeasure(on.db, query.data, on.person.readable, on.now);
      const { stores, rows, ...rest } = without(figure, 'scoped');
      return {
        result: {
          ...rest,
          stores: stores.map((store) => store.name),
          ...(args.by === 'total' ? {} : { rows: rows.map(({ label, value }) => [label, value]) }),
          ...(figure.total === 0 && Object.keys(filter).length > 0
            ? {
                hint: 'Nothing matches these words: try other or fewer words, or a find tool, before saying there are none.',
              }
            : {}),
        },
        source: { kind: 'figure', figure },
        reads: [{ permission, storeIds: stores.map((store) => store.id) }],
      };
    },
  }),

  report: tool({
    description: `Read one report of Laporan for store days, each figure beside the period before. stores: payments, profit and servisan per store. profit: laba rugi line by line. balance: assets and debts. cashflow: money in and out. sales: goods sold (POS), pieces and rupiah per item and per category, best sellers. repairs: servisan and income per technician and per repair type. staff: discounts, cancellations, damage and cash differences per person. stock: stock value, losses, slow items. money: how customers paid, what customers owe by age, supplier debts by age.`,
    args: z.object({
      report: z.enum(
        REPORTS.filter((one) => one !== 'accountant' && one !== 'tax') as [
          (typeof REPORTS)[number],
          ...(typeof REPORTS)[number][],
        ],
      ),
      from: day,
      to: day.describe('YYYY-MM-DD, included'),
      storeId: z.string().optional().describe('only this store; leave out for every store'),
    }),
    look: (args) => ({ kind: 'report', report: args.report }),
    async run(args, on) {
      const { person } = on;
      if (person.reportStoreIds.length === 0) {
        throw new ToolRefusal('This person is not allowed to read reports.');
      }
      if (args.storeId !== undefined && !person.reportStoreIds.includes(args.storeId)) {
        throw new ToolRefusal('This person is not allowed to read reports of that store.');
      }
      const used = new Set<string>();
      const report = await runReport(
        on.db,
        args,
        person.reportStoreIds,
        async (permission) => {
          used.add(permission);
          return (await person.readable(permission)).filter((id) =>
            person.reportStoreIds.includes(id),
          );
        },
        on.now,
        storeDayOf(on.now),
      );
      if (report.tables.length === 0) {
        throw new ToolRefusal('This person is not allowed to read what this report shows.');
      }
      const ids = report.stores.map((store) => store.id);
      const reads: AskRead[] = [];
      for (const permission of used) {
        const allowed = (await person.readable(permission)).filter((id) => ids.includes(id));
        if (allowed.length > 0) reads.push({ permission, storeIds: allowed });
      }
      return {
        result: {
          report: args.report,
          from: report.from,
          to: report.to,
          before: `${report.beforeFrom} to ${report.beforeTo}`,
          stores: report.stores.map((store) => store.name),
          tables: report.tables.map(tableRead),
        },
        source: {
          kind: 'report',
          report: args.report,
          from: report.from,
          to: report.to,
          beforeFrom: report.beforeFrom,
          beforeTo: report.beforeTo,
          stores: report.stores,
          ...(args.storeId === undefined ? {} : { storeId: args.storeId }),
          tables: report.tables,
        },
        reads,
      };
    },
  }),

  find_repairs: tool({
    description: `List servisan one by one: number, customer, phone, repair, status, technician, days and what is owed. Use it for one servisan ("S1A-0100", "punya Yakobus"), and for which ones are late, waiting, ready or unpaid. At most ${String(ASK_RECORDS_MAX)} are listed; "found" is how many there are.`,
    args: z.object({
      words: z
        .string()
        .optional()
        .describe('servisan number, customer name or phone model; every word must match'),
      state: z.enum(REPAIR_STATES).optional(),
      technician: z.string().optional().describe("technician's name"),
      from: day.optional().describe('taken in from this day (returned or cancelled: that day)'),
      to: day.optional(),
      storeIds,
    }),
    look: (args) => looks('repairs', args.words),
    async run(args, on) {
      const ids = await storesFor(on, REPAIR_PERMISSION.read, args.storeIds);
      const money = (await on.person.readable(MONEY_PERMISSION.read)).filter((id) =>
        ids.includes(id),
      );
      if (args.state === 'unpaid' && money.length === 0) {
        throw new ToolRefusal('This person is not allowed to read what customers owe.');
      }
      const during = over(args.from, args.to, on.now);
      const { rows, found: count } = await findRepairs(on.db, {
        ...found(on, ids),
        moneyIds: money,
        ...(args.words === undefined ? {} : { words: args.words }),
        ...(args.state === undefined ? {} : { state: args.state }),
        ...(args.technician === undefined ? {} : { technician: args.technician }),
        ...(during === undefined ? {} : { over: during }),
      });
      return {
        result: listed(
          rows.map((row) => ({
            number: row.ticketNumber,
            store: row.storeName,
            customer: on.names.mark(row.customerName),
            phone: row.device,
            repair: row.work,
            status: row.status,
            late: row.late,
            technician: row.technicianName,
            takenIn: at(row.receivedAt),
            daysInShop:
              row.returnedAt === null && row.status !== 'released' && row.status !== 'lost'
                ? Math.floor((on.now - row.receivedAt) / DAY_MS)
                : undefined,
            handedBack: at(row.returnedAt),
            price: row.total ?? 'not allowed',
            owed: row.owed ?? 'not allowed',
          })),
          count,
          count === 0 && args.words !== undefined
            ? { hint: 'Try fewer or other words, or another store.' }
            : {},
        ),
        source: { kind: 'repairs', rows, found: count },
        reads: [
          { permission: REPAIR_PERMISSION.read, storeIds: ids },
          ...(money.length === 0 ? [] : [{ permission: MONEY_PERMISSION.read, storeIds: money }]),
        ],
      };
    },
  }),

  find_sales: tool({
    description:
      'List sales of goods at the counter (POS, Jual: accessories, parts sold) one by one with their goods, and what all that match came to together. For best sellers use the sales report.',
    args: z.object({
      words: z.string().optional().describe('sale number, customer name or goods'),
      from: day.optional(),
      to: day.optional(),
      unpaid: z.boolean().optional().describe('only those with something still owed'),
      storeIds,
    }),
    look: (args) => looks('sales', args.words),
    async run(args, on) {
      const ids = await storesFor(on, MONEY_PERMISSION.read, args.storeIds);
      const during = over(args.from, args.to, on.now);
      const {
        rows,
        found: count,
        totalRp,
      } = await findSales(on.db, {
        ...found(on, ids),
        ...(args.words === undefined ? {} : { words: args.words }),
        ...(during === undefined ? {} : { over: during }),
        ...(args.unpaid === undefined ? {} : { unpaid: args.unpaid }),
      });
      return {
        result: listed(
          rows.map((row) => ({
            number: row.saleNumber,
            store: row.storeName,
            customer: on.names.mark(row.customerName),
            goods: row.goods,
            day: at(row.soldAt),
            total: row.total,
            owed: row.owed,
          })),
          count,
          { totalRp },
        ),
        source: { kind: 'sales', rows, found: count },
        reads: [{ permission: MONEY_PERMISSION.read, storeIds: ids }],
      };
    },
  }),

  who_owes: tool({
    description:
      'List the customers who still owe (belum lunas, Bayar nanti, bon), the largest first, with the servisan and sales they owe on.',
    args: z.object({
      words: z.string().optional().describe('customer name'),
      storeIds,
    }),
    look: (args) => looks('owing', args.words),
    async run(args, on) {
      const ids = await storesFor(on, MONEY_PERMISSION.read, args.storeIds);
      const {
        rows,
        found: count,
        totalRp,
      } = await findOwing(on.db, {
        ...found(on, ids),
        ...(args.words === undefined ? {} : { words: args.words }),
      });
      return {
        result: listed(
          rows.map((row) => ({
            customer: on.names.mark(row.customerName) ?? 'no name written',
            owed: row.owed,
            records: row.records.map((one) => ({
              kind: one.kind,
              number: one.number,
              store: one.storeName,
              owed: one.owed,
              since: at(one.since),
            })),
          })),
          count,
          { totalRp },
        ),
        source: { kind: 'owing', rows, found: count },
        reads: [{ permission: MONEY_PERMISSION.read, storeIds: ids }],
      };
    },
  }),

  find_items: tool({
    description:
      'Find spare parts and goods by name, phone or barcode, typos and shop words understood ("batre ipone 11"), with the stock in each store and the selling price. Use it for stock and selling price of something named.',
    args: z.object({ words: z.string().min(1), storeIds }),
    look: (args) => looks('items', args.words),
    async run(args, on) {
      const ids = await storesFor(on, INVENTORY_PERMISSION.read, args.storeIds);
      const prices = (await on.person.readable(SALES_PERMISSION.read)).length > 0;
      const { rows, found: count } = await findItems(on.db, {
        ...found(on, ids),
        words: args.words,
        prices,
      });
      return {
        result: listed(
          rows.map((row) => ({
            name: row.name,
            stock: Object.fromEntries(row.stock.map((one) => [one.storeName, one.onHand])),
            ...(prices
              ? {
                  sellingPrice: Object.fromEntries(
                    row.prices.map((one) => [one.category, one.price]),
                  ),
                }
              : {}),
          })),
          count,
          { note: 'Best match first; leave out matches that are clearly another item.' },
        ),
        source: { kind: 'items', rows, found: count },
        reads: [{ permission: INVENTORY_PERMISSION.read, storeIds: ids }],
      };
    },
  }),

  repair_prices: tool({
    description:
      'What repairs of a phone cost the customer, from the price list (Daftar harga). Use it for "ganti LCD A15 berapa?".',
    args: z.object({
      phone: z.string().min(1).describe('phone model, e.g. "Samsung A15"'),
      repair: z.string().optional().describe('e.g. "layar", "baterai"'),
      storeIds,
    }),
    look: (args) => looks('repairPrices', args.phone),
    async run(args, on) {
      const ids = await storesFor(on, REPAIR_PERMISSION.read, args.storeIds);
      const { rows, found: count } = await findRepairPrices(on.db, {
        ...found(on, ids),
        phone: args.phone,
        ...(args.repair === undefined ? {} : { work: args.repair }),
      });
      return {
        result: listed(
          rows.map((row) => ({
            phones: row.phones,
            repair: row.work,
            price: row.price,
            ...(row.stores.length === 0
              ? {}
              : { otherPrice: row.stores.map((one) => [one.storeName, one.price]) }),
          })),
          count,
        ),
        source: { kind: 'repairPrices', rows, found: count },
        reads: [{ permission: REPAIR_PERMISSION.read, storeIds: ids }],
      };
    },
  }),

  find_bills: tool({
    description:
      'List supplier bills still owed (tagihan, utang ke supplier) one by one with their due day, the first due first.',
    args: z.object({
      supplier: z.string().optional().describe("supplier's name"),
      overdue: z.boolean().optional().describe('only those past their due day'),
      storeIds,
    }),
    look: (args) => looks('bills', args.supplier),
    async run(args, on) {
      const ids = await storesFor(on, PURCHASING_PERMISSION.bills, args.storeIds);
      const {
        rows,
        found: count,
        totalRp,
      } = await findBills(on.db, {
        ...found(on, ids),
        ...(args.supplier === undefined ? {} : { supplier: args.supplier }),
        ...(args.overdue === undefined ? {} : { overdue: args.overdue }),
      });
      return {
        result: listed(
          rows.map((row) => ({
            number: row.billNumber,
            supplier: row.supplierName,
            store: row.storeName,
            billed: at(row.billedOn),
            due: at(row.dueOn) ?? 'no due day',
            overdue: row.overdue,
            owed: row.owed,
          })),
          count,
          { totalRp },
        ),
        source: { kind: 'bills', rows, found: count },
        reads: [{ permission: PURCHASING_PERMISSION.bills, storeIds: ids }],
      };
    },
  }),

  find_cash_moves: tool({
    description:
      'List store costs (biaya toko) or other money in from Kas one by one with what each was for, the largest first.',
    args: z.object({
      direction: z.enum(['out', 'in']).describe('"out" for costs, "in" for other income'),
      from: day,
      to: day,
      words: z.string().optional().describe('words of its reason or category, e.g. "bensin"'),
      storeIds,
    }),
    look: (args) => looks('cashMoves', args.words),
    async run(args, on) {
      const ids = await storesFor(on, MONEY_PERMISSION.read, args.storeIds);
      const {
        rows,
        found: count,
        totalRp,
      } = await findCashMoves(on.db, {
        ...found(on, ids),
        over: over(args.from, args.to, on.now)!,
        direction: args.direction,
        readable: on.person.readable,
        ...(args.words === undefined ? {} : { words: args.words }),
      });
      return {
        result: listed(
          rows.map((row) => ({
            day: at(row.at),
            store: row.storeName,
            amount: row.amount,
            category: row.category,
            reason: row.reason,
          })),
          count,
          { totalRp },
        ),
        source: { kind: 'cashMoves', rows, found: count },
        reads: [{ permission: MONEY_PERMISSION.read, storeIds: ids }],
      };
    },
  }),

  calculate: tool({
    description:
      'Work out sums: differences, percentages, averages, totals. Never do arithmetic yourself. Pass every sum you need at once.',
    args: z.object({
      sums: z
        .array(z.string().max(300))
        .min(1)
        .max(10)
        .describe('e.g. "round((2790000 - 6190000) / 6190000 * 100, 1)"'),
    }),
    look: () => ({ kind: 'sum' }),
    run: (args) =>
      Promise.resolve({
        result: args.sums.map((sum) => {
          try {
            return { sum, is: workOut(sum) };
          } catch (error) {
            return { sum, error: (error as Error).message };
          }
        }),
      }),
  }),

  draft_cost: tool({
    description:
      'Fill in a store cost for the person to check and save in Kas, when they ask to record money spent ("catat bensin 50rb"). A follow-up ("jadi 400 ribu") passes the whole cost again with the change.',
    args: z.object({
      amountRp: z
        .number()
        .int()
        .optional()
        .describe('"350 ribu" = 350000, "1,5 juta" = 1500000; leave out if none was said'),
      reason: z.string().max(300).describe('what it was for, in a few of their words'),
      categoryId: z.string().optional().describe('the cost category that clearly fits'),
      corrects: CORRECTS,
    }),
    look: () => ({ kind: 'draft' }),
    run(args, { person }) {
      if (person.costCategories === null) {
        throw new ToolRefusal('This person is not allowed to record store costs.');
      }
      const draft = draftedCost(args, person.costCategories);
      if (draft === null) throw new ToolRefusal('The cost does not fit the form.');
      return Promise.resolve({
        result: { filledIn: draft },
        draft,
        corrects: args.corrects,
        amountLeftOut: args.amountRp === undefined,
      });
    },
  }),

  draft_order: tool({
    description:
      'Fill in an order of parts from a supplier for the person to check and place, when they ask to order ("pesan 5 LCD A55 ke Sumber Jaya"). A follow-up passes the whole order again with the change.',
    args: z.object({
      supplierId: z.string().optional().describe('the supplier they named'),
      lines: z
        .array(
          z.object({
            part: z.string().max(200).describe('the part in their words'),
            qty: z.number().int(),
          }),
        )
        .min(1)
        .max(AI_ORDER_DRAFT_MAX_LINES),
      corrects: CORRECTS,
    }),
    look: () => ({ kind: 'draft' }),
    async run(args, { db, person }) {
      if (person.suppliers === null) {
        throw new ToolRefusal('This person is not allowed to order parts.');
      }
      const order = await draftedOrder(db, args, person.suppliers);
      if (order === null) throw new ToolRefusal('Name at least one part.');
      const { draft, readings } = order;
      return { result: { filledIn: draft }, draft, corrects: args.corrects, readings };
    },
  }),

  draft_message: tool({
    description:
      "Write a WhatsApp message to a servisan's customer for the person to check and send, when they ask to tell a customer something.",
    args: z.object({
      servisan: z
        .string()
        .max(200)
        .describe("the servisan number or the customer's name, as the person said it"),
      text: z
        .string()
        .max(AI_MESSAGE_NOTE_MAX * 2)
        .describe(
          'the news in one to three polite, formal Indonesian sentences ("Anda"), with no greeting, name, number or sign-off, and no price, day or promise the person did not say',
        ),
    }),
    look: () => ({ kind: 'draft' }),
    async run(args, { db, person, names }) {
      if (!person.messagesCustomers) {
        throw new ToolRefusal('This person is not allowed to message customers.');
      }
      const written = await draftedMessage(
        db,
        { ticket: names.reveal(args.servisan), text: args.text },
        person.storeId,
      );
      switch (written.kind) {
        case 'draft': {
          return {
            result: { filledIn: without(written.draft, 'customerName') },
            draft: written.draft,
          };
        }
        case 'notFound':
          throw new ToolRefusal('No servisan of this store goes by that; ask for its number.');
        case 'several':
          throw new ToolRefusal('More than one servisan fits; ask for the servisan number.');
        case 'noNumber':
          throw new ToolRefusal(
            `The customer's number on servisan ${written.ticketNumber} cannot take WhatsApp; it must be corrected on that servisan first.`,
          );
      }
    },
  }),

  remember: tool({
    description:
      'Remember one lasting thing the person tells you, for every later conversation: about themselves, how they want to be answered, or a standing fact about the business. Never for one-off requests or anything you looked up.',
    args: z.object({
      text: z
        .string()
        .trim()
        .min(1)
        .max(AI_MEMORY_TEXT_MAX)
        .describe(
          'one short formal Indonesian sentence that makes sense on its own, such as "Toko pusat berarti Sorong Kota."',
        ),
      replaces: z
        .string()
        .optional()
        .describe('the id of the remembered thing this changes or contradicts'),
      shared: z
        .boolean()
        .optional()
        .describe(
          'true only when an owner states a standing fact about the business that everyone\u2019s answers should use, such as "Toko Abepura tutup hari Minggu."; their own words, habits and targets are not',
        ),
    }),
    look: () => null,
    run({ text, ...options }, { person, notes }) {
      const refused = notes.remember(text, options, changeable(person), person.owner);
      if (refused !== null) throw new ToolRefusal(refused);
      return Promise.resolve({
        result:
          options.shared === true
            ? 'Waiting for their "Setujui" below your answer; only then is it used for everyone. Say so.'
            : 'remembered',
      });
    },
  }),

  forget: tool({
    description: 'Forget something remembered, when the person asks you to.',
    args: z.object({ id: z.string().describe('the id of the remembered thing') }),
    look: () => null,
    run({ id }, { person, notes }) {
      const refused = notes.forget(id, changeable(person));
      if (refused !== null) throw new ToolRefusal(refused);
      return Promise.resolve({ result: 'forgotten' });
    },
  }),

  ask_back: tool({
    description:
      'Ask the person one question back, answered with a tap. Only when what they mean would change the result and nothing here settles it: no default, no habit, nothing said before.',
    args: z.object({
      question: z
        .string()
        .trim()
        .min(1)
        .max(160)
        .describe('one short question in formal Indonesian, without listing the choices'),
      choices: z
        .array(
          z.object({
            label: z
              .string()
              .trim()
              .min(1)
              .max(AI_CHOICE_LABEL_MAX)
              .describe('the answer in a few words, such as "Bulan lalu"'),
            why: z
              .string()
              .trim()
              .max(80)
              .optional()
              .describe(
                'a few words on what this choice shows, such as "belum diserahkan ke pelanggan"; for every choice or for none, never what the label says already',
              ),
          }),
        )
        .min(AI_CHOICES_MIN)
        .max(AI_CHOICES_MAX)
        .refine((all) => new Set(all.map((one) => one.label.toLowerCase())).size === all.length, {
          message: 'each choice must differ',
        })
        .describe(
          'the answer you would guess first; no "lainnya", they can always write their own',
        ),
    }),
    look: () => null,
    run: (args) => Promise.resolve({ result: ASKED, ask: args }),
  }),
} as const;

type ToolName = keyof typeof ASK_TOOLS;

/** The tools as a model is told of them. */
export const ASK_TOOL_LIST: readonly AiTool[] = Object.entries(ASK_TOOLS).map(([name, one]) => {
  return {
    name,
    description: one.description,
    parameters: without(z.toJSONSchema(one.args), '$schema'),
  };
});

function issueOf(error: z.ZodError): string {
  const issue = error.issues[0];
  return `${issue?.path.join('.') ?? 'arguments'}: ${issue?.message ?? 'does not fit'}`;
}

/** The call with its arguments checked, or why it cannot run. */
function readCall(call: AiToolCall): { tool: Tool<unknown>; args: unknown } | { error: string } {
  if (!Object.hasOwn(ASK_TOOLS, call.name)) return { error: `There is no tool "${call.name}".` };
  const one = ASK_TOOLS[call.name as ToolName] as Tool<unknown>;
  // A model writes null for what it leaves out.
  const given = Object.fromEntries(
    Object.entries((call.args ?? {}) as Record<string, unknown>).filter(
      ([, value]) => value !== null,
    ),
  );
  const args = one.args.safeParse(given);
  return args.success ? { tool: one, args: args.data } : { error: issueOf(args.error) };
}

/** What the person sees while a call runs; null when there is nothing to say. */
export function lookOf(call: AiToolCall): AskLook | null {
  const read = readCall(call);
  return 'error' in read ? null : read.tool.look(read.args);
}

/** Runs one call as the person asking. What it may not do, or cannot, is told to the model. */
export async function runTool(call: AiToolCall, on: ToolRun): Promise<ToolOutcome> {
  const read = readCall(call);
  if ('error' in read) return { result: { error: read.error } };
  try {
    return await read.tool.run(read.args, on);
  } catch (error) {
    if (error instanceof ToolRefusal) return { result: { error: error.message } };
    if (error instanceof ApiError) {
      return {
        result: {
          error:
            error.code === 'PERMISSION_DENIED'
              ? 'This person is not allowed to read this.'
              : 'These arguments do not fit.',
        },
      };
    }
    throw error;
  }
}
