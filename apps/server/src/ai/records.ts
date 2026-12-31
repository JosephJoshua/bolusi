// The records Tanya AI can look up for a question (docs/ai.md, "Answering a question"): servisan,
// sales, who owes, items, supplier bills, Kas costs and repair prices. Each finder reads only the
// stores it is given, which the caller has already narrowed to where the person may read them, and
// returns the rows an answer shows. A passcode, an IMEI or a phone number is never among them.
import {
  ASK_RECORDS_MAX,
  type AskBill,
  type AskCashMove,
  type AskItem,
  type AskOwing,
  type AskRepair,
  type AskRepairPrice,
  type AskSale,
} from '@bolusi/schemas';
import { DEFAULT_SYNONYMS, FuzzyIndex } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { itemDocument } from '@bolusi/modules/inventory';
import {
  modelNumbersMatch,
  outsideJobsMoney,
  parseModels,
  priceDocument,
  priceModelLabel,
  REPAIR_DOCUMENT_KIND,
  ticketBalance,
  ticketStatus,
  type Balance,
  type BalancedTicket,
  type IntakeOption,
  type RecordedRepairType,
} from '@bolusi/modules/repair';
import { paidOnDocumentSql, reducedOnDocumentSql } from '@bolusi/modules/money';
import { loadPrices, ownPrice, rulePercent, sellPrice } from '@bolusi/modules/sales';
import REPAIR_ID_CATALOG from '@bolusi/modules/repair/i18n/id.json' with { type: 'json' };
import { sql } from 'kysely';

import { customersInDebt } from '../reports/owing.js';
import { stockElsewhere } from '../stock/elsewhere.js';
import {
  cashMovesReadable,
  categoryLabels,
  lateAt,
  openDrawers,
  standingBills,
  stillInShop,
  wordsIn,
} from './catalog.js';
import type { AskPerson } from './tool-kit.js';

const DAY_MS = 86_400_000;

/** A built-in repair type's or part grade's Indonesian name; an owner's own keeps its label. */
export function builtInName(id: string): string {
  const names: Record<string, string | undefined> = {
    ...REPAIR_ID_CATALOG.repairType,
    ...REPAIR_ID_CATALOG.grade,
  };
  return names[id] ?? id;
}

/** Rows found, and how many there are in all. */
export interface FoundRecords<T> {
  readonly rows: T[];
  readonly found: number;
}

export interface FoundIn {
  readonly storeIds: readonly string[];
  /** Every store's name. */
  readonly storeNames: ReadonlyMap<string, string>;
  /** Epoch ms now. */
  readonly now: number;
}

/** Epoch ms, `beforeMs` not included. */
export interface FoundOver {
  readonly fromMs: number;
  readonly beforeMs: number;
}

const none = <T>(): FoundRecords<T> => ({ rows: [], found: 0 });

/** The words of a search, "pak" and "bu" left out: nobody is written down with them. */
export function searched(words: string): string {
  return words
    .split(/\s+/)
    .filter((word) => !/^(pak|bapak|bu|ibu|mas|mbak|kak|bang|hp|servisan)\.?$/i.test(word))
    .join(' ');
}

// ── servisan ────────────────────────────────────────────────────────────────────────────────

export const REPAIR_STATES = [
  'in_shop',
  'late',
  'waiting_for_parts',
  'ready_for_pickup',
  'outside',
  'returned',
  'cancelled',
  'unrepairable',
  'unpaid',
] as const;
export type RepairState = (typeof REPAIR_STATES)[number];

/** States a servisan has reached and left the shop's work with, listed the newest first. */
const OVER: readonly RepairState[] = ['returned', 'cancelled', 'unrepairable', 'unpaid'];
/** The most characters read of one text the counter wrote. */
const WRITTEN_MAX = 300;

/** A servisan with what was written on it, which the model reads and the list does not show. */
export interface FoundRepair extends AskRepair {
  readonly written: {
    readonly complaint: string;
    readonly intakeNotes: string;
    /** "Mesin rusak"; null when it was not marked as one that cannot be repaired. */
    readonly unrepairableReason: string | null;
    readonly outcomeNote: string;
  };
  /**
   * What stands paid on it, and what is left to pay or goes back as the servisan itself shows it;
   * null when money is not read. `owed` is only the debt of a phone that went home.
   */
  readonly bill: { readonly paid: number; readonly balance: Balance | null } | null;
  /** Each repair by someone outside, with its cost and what was paid; null when money is not read. */
  readonly outsideRepairs:
    | readonly {
        readonly by: string;
        readonly backAt: number;
        readonly price: number | null;
        readonly paid: number;
      }[]
    | null;
}

const unrepairableReason = (reason: string): string =>
  (REPAIR_ID_CATALOG.unrepairable.reason as Record<string, string | undefined>)[reason] ?? reason;

/** Servisan, the longest waiting first when still in the shop, else the newest first. */
export async function findRepairs(
  db: TenantDb,
  where: FoundIn & {
    readonly words?: string;
    readonly state?: RepairState;
    readonly technician?: string;
    /** When they were taken in; for `returned` and `cancelled`, when that happened. */
    readonly over?: FoundOver;
    /** The stores among them where the person reads the money too. */
    readonly moneyIds: readonly string[];
  },
): Promise<FoundRecords<FoundRepair>> {
  if (where.storeIds.length === 0) return none();
  const owing = new Map(
    (await customersInDebt(db, where.moneyIds, where.now + 1)).map((one) => [one.key, one.owed]),
  );
  const isLate = lateAt(where.now);
  const waiting = where.state !== undefined && !OVER.includes(where.state);
  let query = db
    .selectFrom('repairTickets as t')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .leftJoin('users as u', 'u.id', 't.technicianId')
    .leftJoin('repairStoreLate as l', 'l.storeId', 't.storeId')
    .select([
      't.id',
      't.tenantId',
      't.storeId',
      't.ticketNumber',
      'c.name as customerName',
      't.deviceBrand',
      't.deviceModel',
      't.repairTypesJson',
      't.outcome',
      't.location',
      't.unrepairableReason',
      't.outcomeNote',
      't.complaint',
      't.intakeNotes',
      't.outAt',
      't.outTo',
      't.quoteTotal',
      't.cancelFee',
      paidOnDocumentSql(REPAIR_DOCUMENT_KIND, 't.id', 't.storeId').as('paid'),
      reducedOnDocumentSql(REPAIR_DOCUMENT_KIND, 't.id', 't.storeId').as('reduced'),
      't.createdAt',
      't.returnedAt',
      'u.name as technicianName',
      isLate.as('late'),
      sql<string>`COUNT(*) OVER ()`.as('found'),
    ])
    .where('t.storeId', 'in', [...where.storeIds]);
  const words = searched(where.words ?? '');
  if (words !== '') {
    query = query.where(
      wordsIn(
        sql`concat_ws(' ', t.ticket_number, c.name, c.phone, t.device_brand, t.device_model, t.out_to)`,
        words,
      ),
    );
  }
  if (where.technician !== undefined && where.technician.trim() !== '') {
    query = query.where(wordsIn(sql.ref('u.name'), where.technician));
  }
  switch (where.state) {
    case undefined:
      break;
    case 'in_shop':
      query = query.where(stillInShop(where.now + 1));
      break;
    case 'outside':
      query = query.where('t.location', '=', 'in_store').where('t.outAt', 'is not', null);
      break;
    case 'late':
      query = query.where(isLate);
      break;
    case 'waiting_for_parts':
      query = query
        .where('t.location', '=', 'in_store')
        .where('t.outcome', '=', 'waiting_for_parts');
      break;
    case 'ready_for_pickup':
      query = query
        .where('t.location', '=', 'in_store')
        .where('t.outcome', 'in', ['repaired', 'cancelled']);
      break;
    case 'returned':
      query = query.where('t.location', '=', 'returned').where('t.cancelledAt', 'is', null);
      break;
    case 'cancelled':
      query = query
        .where('t.cancelledAt', 'is not', null)
        .where('t.unrepairableReason', 'is', null);
      break;
    case 'unrepairable':
      query = query.where('t.unrepairableReason', 'is not', null);
      break;
    case 'unpaid':
      if (owing.size === 0) return none();
      query = query.where('t.id', 'in', [...owing.keys()]);
  }
  if (where.over !== undefined) {
    const at =
      where.state === 'returned'
        ? sql.ref('t.returned_at')
        : where.state === 'cancelled' || where.state === 'unrepairable'
          ? sql.ref('t.cancelled_at')
          : sql.ref('t.created_at');
    query = query.where(
      sql<boolean>`${at} >= ${where.over.fromMs} AND ${at} < ${where.over.beforeMs}`,
    );
  }
  const rows = await query
    .orderBy('t.createdAt', waiting ? 'asc' : 'desc')
    .orderBy('t.id')
    .limit(ASK_RECORDS_MAX)
    .execute();
  const outside = await outsideRepairsOf(
    db,
    rows.filter((row) => where.moneyIds.includes(row.storeId)),
  );
  return {
    found: Number(rows[0]?.found ?? 0),
    rows: rows.map((row) => {
      const money = where.moneyIds.includes(row.storeId);
      return {
        id: row.id,
        storeId: row.storeId,
        storeName: where.storeNames.get(row.storeId) ?? '',
        ticketNumber: row.ticketNumber,
        customerName: row.customerName,
        device: `${row.deviceBrand} ${row.deviceModel}`.trim(),
        work: (JSON.parse(row.repairTypesJson) as RecordedRepairType[])
          .map((one) => one.label ?? builtInName(one.item))
          .join(', '),
        status: ticketStatus(row as Parameters<typeof ticketStatus>[0]),
        late: row.late,
        technicianName: row.technicianName,
        receivedAt: Number(row.createdAt),
        returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
        total: money ? Number(row.quoteTotal) : null,
        owed: money ? (owing.get(row.id) ?? 0) : null,
        // Where it is while someone outside has it.
        ...(row.location === 'in_store' && row.outAt !== null && row.outTo !== null
          ? { outside: { with: row.outTo, since: Number(row.outAt) } }
          : {}),
        written: {
          complaint: row.complaint.slice(0, WRITTEN_MAX),
          intakeNotes: row.intakeNotes.slice(0, WRITTEN_MAX),
          unrepairableReason:
            row.unrepairableReason === null ? null : unrepairableReason(row.unrepairableReason),
          outcomeNote: (row.outcomeNote ?? '').slice(0, WRITTEN_MAX),
        },
        bill: money ? billOf(row as Parameters<typeof billOf>[0]) : null,
        outsideRepairs: money ? (outside.get(row.id) ?? []) : null,
      };
    }),
  };
}

function billOf(
  row: Pick<BalancedTicket, 'outcome' | 'location'> & {
    readonly quoteTotal: number | string;
    readonly cancelFee: number | string | null;
    readonly paid: number | string | null;
    readonly reduced: number | string | null;
  },
): NonNullable<FoundRepair['bill']> {
  const paid = Number(row.paid ?? 0);
  return {
    paid,
    balance: ticketBalance({
      outcome: row.outcome,
      location: row.location,
      quoteTotal: Number(row.quoteTotal),
      cancelFee: row.cancelFee === null ? null : Number(row.cancelFee),
      reduced: Number(row.reduced ?? 0),
      downPayment: paid,
      // Read only for stores whose money the person may see (`where.moneyIds`).
      paymentsReadable: true,
    }),
  };
}

/** What outside technicians asked for on these servisan and were paid, by servisan. */
async function outsideRepairsOf(
  db: TenantDb,
  tickets: readonly { readonly id: string; readonly tenantId: string; readonly storeId: string }[],
): Promise<ReadonlyMap<string, NonNullable<FoundRepair['outsideRepairs']>>> {
  const ids = new Set(tickets.map((one) => one.id));
  const found = new Map<string, NonNullable<FoundRepair['outsideRepairs']>[number][]>();
  const stores = new Map(tickets.map(({ storeId, tenantId }) => [storeId, tenantId]));
  for (const [storeId, tenantId] of stores) {
    for (const job of await outsideJobsMoney(db as never, { tenantId, storeId })) {
      if (!ids.has(job.ticketId)) continue;
      const { technician: by, backAt, price, paid } = job;
      found.set(job.ticketId, [...(found.get(job.ticketId) ?? []), { by, backAt, price, paid }]);
    }
  }
  return found;
}

// ── sales ───────────────────────────────────────────────────────────────────────────────────

/** Sales not cancelled, the newest first, with what all of them came to. */
export async function findSales(
  db: TenantDb,
  where: FoundIn & {
    /** Its number, its customer, or goods on it. */
    readonly words?: string;
    readonly over?: FoundOver;
    readonly unpaid?: boolean;
  },
): Promise<FoundRecords<AskSale> & { readonly totalRp: number }> {
  if (where.storeIds.length === 0) return { ...none<AskSale>(), totalRp: 0 };
  const owing = new Map(
    (await customersInDebt(db, where.storeIds, where.now + 1)).map((one) => [one.key, one.owed]),
  );
  const goods = sql<string>`(SELECT string_agg(g.qty || ' ' || g.name, ', ' ORDER BY g.position)
    FROM sales_sale_lines g WHERE g.sale_id = s.id)`;
  let query = db
    .selectFrom('salesSales as s')
    .leftJoin('repairCustomers as c', 'c.id', 's.customerId')
    .select([
      's.id',
      's.storeId',
      's.saleNumber',
      'c.name as customerName',
      goods.as('goods'),
      's.soldAt',
      's.total',
      sql<string>`COUNT(*) OVER ()`.as('found'),
      sql<string>`SUM(s.total) OVER ()`.as('totalRp'),
    ])
    .where('s.storeId', 'in', [...where.storeIds])
    .where('s.cancelledAt', 'is', null);
  const words = searched(where.words ?? '');
  if (words !== '') {
    query = query.where(wordsIn(sql`concat_ws(' ', s.sale_number, c.name, ${goods})`, words));
  }
  if (where.over !== undefined) {
    query = query
      .where('s.soldAt', '>=', String(where.over.fromMs))
      .where('s.soldAt', '<', String(where.over.beforeMs));
  }
  if (where.unpaid === true) {
    if (owing.size === 0) return { ...none<AskSale>(), totalRp: 0 };
    query = query.where('s.id', 'in', [...owing.keys()]);
  }
  const rows = await query.orderBy('s.soldAt', 'desc').limit(ASK_RECORDS_MAX).execute();
  return {
    found: Number(rows[0]?.found ?? 0),
    totalRp: Number(rows[0]?.totalRp ?? 0),
    rows: rows.map((row) => ({
      id: row.id,
      storeId: row.storeId,
      storeName: where.storeNames.get(row.storeId) ?? '',
      saleNumber: row.saleNumber,
      customerName: row.customerName,
      goods: row.goods,
      soldAt: Number(row.soldAt),
      total: Number(row.total),
      owed: owing.get(row.id) ?? 0,
    })),
  };
}

// ── who still owes ──────────────────────────────────────────────────────────────────────────

/**
 * Customers who still owe the stores (Bayar nanti, bon), the largest debt first. The business's own
 * store that sent a phone here to be repaired is no customer: what it owes is `byOwnStores`.
 */
export async function findOwing(
  db: TenantDb,
  where: FoundIn & { readonly words?: string },
): Promise<
  FoundRecords<AskOwing> & {
    readonly totalRp: number;
    readonly byOwnStores: readonly {
      readonly storeId: string;
      readonly toStoreId: string;
      readonly owed: number;
    }[];
  }
> {
  const all = await customersInDebt(db, where.storeIds, where.now + 1);
  const byOwnStores = all.flatMap((one) =>
    one.byStoreId === null
      ? []
      : [{ storeId: one.byStoreId, toStoreId: one.storeId, owed: one.owed }],
  );
  const owing = all.filter((one) => one.byStoreId === null);
  if (owing.length === 0) return { ...none<AskOwing>(), totalRp: 0, byOwnStores };
  const keys = owing.map((one) => one.key);
  const named = new Map<
    string,
    { kind: AskOwing['records'][number]['kind']; number: string; customerId: string; name: string }
  >();
  const records = await sql<{
    id: string;
    kind: AskOwing['records'][number]['kind'];
    number: string;
    customerId: string;
    name: string;
  }>`
    SELECT d.id, d.kind, d.number, k.id AS "customerId", k.name FROM (
      SELECT id, customer_id, 'repair' AS kind, ticket_number AS number FROM repair_tickets
      UNION ALL SELECT id, customer_id, 'sale', sale_number FROM sales_sales
      UNION ALL SELECT id, customer_id, 'bon', '' FROM sales_opening_bons
      UNION ALL SELECT id, id, 'deposit', '' FROM repair_customers
    ) d JOIN repair_customers c ON c.id = d.customer_id
      JOIN repair_customers k ON k.id = COALESCE(c.joined_into, c.id)
    WHERE d.id::text IN (${sql.join(keys)})`.execute(db);
  for (const row of records.rows) named.set(row.id, row);
  const people = new Map<string, AskOwing>();
  for (const one of owing) {
    const record = named.get(one.key);
    const id = record?.customerId ?? one.key;
    const before = people.get(id);
    people.set(id, {
      id,
      customerName: record?.name ?? null,
      owed: (before?.owed ?? 0) + one.owed,
      records: [
        ...(before?.records ?? []),
        {
          kind: record?.kind ?? 'sale',
          id: one.key,
          storeId: one.storeId,
          storeName: where.storeNames.get(one.storeId) ?? '',
          number: record?.number ?? '',
          owed: one.owed,
          since: one.firstAt,
        },
      ],
    });
  }
  const wanted = searched(where.words ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  const kept = [...people.values()]
    .filter((one) => wanted.every((word) => one.customerName?.toLowerCase().includes(word)))
    .sort((a, b) => b.owed - a.owed);
  return {
    found: kept.length,
    totalRp: kept.reduce((sum, one) => sum + one.owed, 0),
    byOwnStores,
    rows: kept.slice(0, ASK_RECORDS_MAX),
  };
}

// ── items ───────────────────────────────────────────────────────────────────────────────────

/** The most items one search lists: a name should point to a few, not the shelf. */
const ITEMS_MAX = 8;

/** Items of the business's list by name, phone or code, typos and shop words included. */
export async function searchItems(
  db: TenantDb,
  words: string,
  limit: number = ITEMS_MAX,
): Promise<{ readonly id: string; readonly name: string }[]> {
  const items = await db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'code', 'barcode', 'fits', 'archived'])
    .where('archived', '=', 0)
    .execute();
  const names = new Map(items.map((item) => [item.id, item.name]));
  return new FuzzyIndex(items.map((item) => itemDocument(item)))
    .search(words, limit, DEFAULT_SYNONYMS)
    .map((hit) => ({ id: hit.id, name: names.get(hit.id) ?? '' }));
}

/** The items a search finds, what each store has on the shelf and what they sell for. */
export async function findItems(
  db: TenantDb,
  where: FoundIn & { readonly words: string; readonly prices: boolean },
): Promise<FoundRecords<AskItem>> {
  const items = await searchItems(db, where.words);
  if (items.length === 0 || where.storeIds.length === 0) return none();
  const ids = items.map((item) => item.id);
  const { stores } = await stockElsewhere(db, ids, where.now);
  const categories = where.prices
    ? await db
        .selectFrom('salesPriceCategories')
        .select(['id', 'tenantId', 'name'])
        .where('archived', '=', 0)
        .orderBy('position')
        .execute()
    : [];
  const tenantId = categories[0]?.tenantId;
  // The business's list, as a store with no prices of its own sells at.
  const prices =
    tenantId === undefined ? null : await loadPrices(db as never, { tenantId, storeId: null }, ids);
  return {
    found: items.length,
    rows: items.map((item) => ({
      id: item.id,
      name: item.name,
      stock: stores
        .filter((store) => where.storeIds.includes(store.id))
        .map((store) => ({
          storeId: store.id,
          storeName: store.name,
          onHand: store.items.find((one) => one.itemId === item.id)?.onHand ?? 0,
        })),
      prices:
        prices === null
          ? []
          : categories.flatMap((category) => {
              const price = sellPrice(prices, item.id, category.id, category.tenantId);
              // One that only follows Umum's price says nothing of its own.
              return price === null ||
                (ownPrice(prices, item.id, category.id) === null &&
                  rulePercent(prices, item.id, category.id) === null)
                ? []
                : [{ category: category.name, price }];
            }),
    })),
  };
}

// ── supplier bills ──────────────────────────────────────────────────────────────────────────

/** Supplier bills still owed, the first due first. */
export async function findBills(
  db: TenantDb,
  where: FoundIn & { readonly supplier?: string; readonly overdue?: boolean },
): Promise<FoundRecords<AskBill> & { readonly totalRp: number }> {
  const supplier = where.supplier?.trim() ?? '';
  const bills = (
    await standingBills(db, where.storeIds, where.now + 1, supplier === '' ? undefined : supplier)
  )
    // Due on a day means by the end of it.
    .map((bill) => ({ ...bill, overdue: bill.dueOn !== null && bill.dueOn + DAY_MS <= where.now }))
    .filter((bill) => where.overdue !== true || bill.overdue)
    .sort((a, b) => (a.dueOn ?? Infinity) - (b.dueOn ?? Infinity) || a.billedOn - b.billedOn);
  if (bills.length === 0) return { ...none<AskBill>(), totalRp: 0 };
  const names = new Map(
    (
      await db
        .selectFrom('purchasingSuppliers')
        .select(['id', 'name'])
        .where('id', 'in', [...new Set(bills.map((bill) => bill.supplierId))])
        .execute()
    ).map((one) => [one.id, one.name]),
  );
  return {
    found: bills.length,
    totalRp: bills.reduce((sum, bill) => sum + bill.owed, 0),
    rows: bills.slice(0, ASK_RECORDS_MAX).map((bill) => ({
      id: bill.id,
      storeId: bill.storeId,
      storeName: where.storeNames.get(bill.storeId) ?? '',
      billNumber: bill.billNumber,
      supplierName: names.get(bill.supplierId) ?? '',
      billedOn: bill.billedOn,
      dueOn: bill.dueOn,
      overdue: bill.overdue,
      owed: bill.owed,
    })),
  };
}

// ── costs and other money in ────────────────────────────────────────────────────────────────

/** Kas costs (Biaya toko) or other money in over the days, the largest first. */
export async function findCashMoves(
  db: TenantDb,
  where: FoundIn & {
    readonly over: FoundOver;
    readonly direction: 'out' | 'in';
    readonly words?: string;
    readonly person: Pick<AskPerson, 'readable' | 'rolesIn'>;
  },
): Promise<FoundRecords<AskCashMove> & { readonly totalRp: number }> {
  if (where.storeIds.length === 0) return { ...none<AskCashMove>(), totalRp: 0 };
  const labels = await categoryLabels(db, where.direction === 'out' ? 'expense' : 'income');
  const readable = await cashMovesReadable(db, where.person.readable);
  const inOpenDrawers = await openDrawers(db, where.storeIds, where.person);
  const rows = await db
    .selectFrom('moneyEntries as e')
    .select(['e.id', 'e.storeId', 'e.createdAt', 'e.amount', 'e.category', 'e.reason'])
    .where('e.storeId', 'in', [...where.storeIds])
    .where('e.kind', '=', 'cash_moved')
    .where('e.subKind', '=', where.direction === 'out' ? 'expense' : 'income')
    .where('e.voidedAt', 'is', null)
    .where('e.createdAt', '>=', String(where.over.fromMs))
    .where('e.createdAt', '<', String(where.over.beforeMs))
    .where(readable)
    .where(inOpenDrawers)
    .orderBy('e.amount', 'desc')
    .orderBy('e.createdAt', 'desc')
    .execute();
  const wanted = (where.words ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  const moves = rows
    .map((row) => ({
      id: row.id,
      storeId: row.storeId,
      storeName: where.storeNames.get(row.storeId) ?? '',
      at: Number(row.createdAt),
      amount: Number(row.amount),
      direction: where.direction,
      category: labels.get(row.category ?? '') ?? labels.get('') ?? '',
      reason: row.reason ?? '',
    }))
    .filter((move) => {
      const said = `${move.category} ${move.reason}`.toLowerCase();
      return wanted.every((word) => said.includes(word));
    });
  return {
    found: moves.length,
    totalRp: moves.reduce((sum, move) => sum + move.amount, 0),
    rows: moves.slice(0, ASK_RECORDS_MAX),
  };
}

// ── repair prices ───────────────────────────────────────────────────────────────────────────

/** What the repairs of a phone cost the customer, by the business's price list. */
export async function findRepairPrices(
  db: TenantDb,
  where: FoundIn & { readonly phone: string; readonly work?: string },
): Promise<FoundRecords<AskRepairPrice>> {
  if (where.storeIds.length === 0) return none();
  const rows = (
    await db
      .selectFrom('repairPrices')
      .select(['id', 'modelsJson', 'repairType', 'grade', 'amount'])
      .where('removed', '=', 0)
      .execute()
  ).map((row) => ({ ...row, models: parseModels(row.modelsJson) }));
  const options = await db
    .selectFrom('repairIntakeOptions')
    .select('itemsJson')
    .where('list', 'in', ['repairTypes', 'grades'])
    .execute();
  const owners = new Map(
    options.flatMap((option) =>
      (JSON.parse(option.itemsJson) as IntakeOption[]).map((one) => [one.id, one.label] as const),
    ),
  );
  const labelOf = (id: string) => owners.get(id) ?? builtInName(id);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const work = (where.work ?? '').toLowerCase().trim();
  const hits = new FuzzyIndex(rows.map(priceDocument))
    .search(where.phone, rows.length, DEFAULT_SYNONYMS)
    .flatMap((hit) => byId.get(hit.id) ?? [])
    // A number typed is a phone's own: "A57" never answers with the A5s's price.
    .filter((row) => modelNumbersMatch(row.models, where.phone))
    .map((row) => ({
      row,
      work: [labelOf(row.repairType), ...(row.grade === null ? [] : [labelOf(row.grade)])].join(
        ', ',
      ),
    }))
    .filter((one) => work.split(/\s+/).every((word) => one.work.toLowerCase().includes(word)));
  const listed = hits.slice(0, ASK_RECORDS_MAX);
  const own =
    listed.length === 0
      ? []
      : await db
          .selectFrom('repairStorePrices')
          .select(['priceId', 'storeId', 'amount'])
          .where('storeId', 'in', [...where.storeIds])
          .where(
            'priceId',
            'in',
            listed.map((one) => one.row.id),
          )
          .execute();
  return {
    found: hits.length,
    rows: listed.map((one) => ({
      id: one.row.id,
      phones: one.row.models.map(priceModelLabel).join(', '),
      work: one.work,
      price: Number(one.row.amount),
      stores: own
        .filter((price) => price.priceId === one.row.id)
        .map((price) => ({
          storeId: price.storeId,
          storeName: where.storeNames.get(price.storeId) ?? '',
          price: Number(price.amount),
        })),
    })),
  };
}
