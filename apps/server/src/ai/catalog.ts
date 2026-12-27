// The business catalog (docs/ai.md): every figure the assistant states, and every saved chart,
// comes from one of these named measures, never from SQL a model wrote. Each measure says which
// read permission it needs; the figures cover only the stores where the person holds it, so an
// answer can never show what the person's own screens would not.
import {
  type AiBreakdown,
  type AiFilter,
  type AiFilters,
  type AiMeasure,
  AI_MEASURE_MAX_DAYS,
  AI_MEASURE_UNITS,
  AI_REST_ROW_KEY,
  type MeasureReq,
  type MeasureRes,
  STORE_UTC_OFFSET_MS,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import {
  INVENTORY_PERMISSION,
  gudangsOf,
  reorderPlan,
  slowItems,
  transferSupplies,
  waitingPieces,
} from '@bolusi/modules/inventory';
import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  MONEY_PERMISSION,
  PROFIT_LINES,
  NO_MONEY_ACCOUNTS,
  categoryList,
  drawerOpenTo,
  type ProfitLine,
  paymentAccountRef,
  type CategoryKind,
  type MoneyCategory,
} from '@bolusi/modules/money';
// The business's language is Indonesian: a built-in category is named as Kas names it there.
import MONEY_ID_CATALOG from '@bolusi/modules/money/i18n/id.json' with { type: 'json' };
import { PAY_PERMISSION } from '@bolusi/modules/pay';
import {
  PURCHASING_PERMISSION,
  consignmentBalances,
  storeBalances,
} from '@bolusi/modules/purchasing';
import {
  DEFAULT_LATE_DAYS,
  LATE_OUTCOMES,
  REPAIR_OP,
  REPAIR_PERMISSION,
} from '@bolusi/modules/repair';
import { ALL_MODULES, REORDER_SUPPLIES } from '@bolusi/modules';
import type { StoreKind } from '@bolusi/schemas';
import { sql, type RawBuilder } from 'kysely';

import { SEES_DRAWER } from '../auth/permissions.js';
import { ApiError } from '../errors.js';
import { groupBy } from '../group-by.js';
import { customersInDebt } from '../reports/owing.js';
import { linesWithPayInCosts } from '../reports/profit.js';
import { storeProfits } from './profit.js';
import type { AskPerson } from './tool-kit.js';

/** The kinds of store each module works in, for those that do not work in every kind. */
const PLACES_BY_MODULE: ReadonlyMap<string, readonly StoreKind[]> = new Map(
  ALL_MODULES.flatMap((module) =>
    module.places === undefined ? [] : [[module.id, module.places] as const],
  ),
);

/** The stores' clock (WIT, UTC+9): a day is a store day. */
const STORE_OFFSET_MS = STORE_UTC_OFFSET_MS;
const DAY_MS = 86_400_000;

/** One measure's rows before labels: the breakdown key and its value. */
export interface RawRow {
  readonly key: string;
  readonly value: number;
  /** The row's name where the query already knows it (a brand as the counter wrote it). */
  readonly label?: string;
}

export interface MeasureArgs {
  readonly storeIds: readonly string[];
  /** Epoch ms, the first instant of `from`'s store day. */
  readonly fromMs: number;
  /** Epoch ms, the first instant after `to`'s store day. */
  readonly beforeMs: number;
  readonly by: AiBreakdown;
  /** Only what these words name; each one the measure takes (`MeasureDef.filters`). */
  readonly filter: AiFilters;
  /** The stores where the person holds a permission, for a measure that reads more than one. */
  readonly readable: (permission: string) => Promise<readonly string[]>;
  /** Epoch ms now: what stands "at the end of today" is read as it stands now. */
  readonly now: number;
}

interface MeasureDef {
  /** The read permission the figures need, in each store they cover. */
  readonly permission: string;
  readonly breakdowns: readonly AiBreakdown[];
  /** What it can be narrowed to; any other filter is refused rather than ignored. */
  readonly filters: readonly AiFilter[];
  /** What stood at the end of the last day (stock on hand), not what happened over the days. */
  readonly snapshot?: true;
  /** The stores together are not the sum of each alone: the whole is counted by itself. */
  readonly ownTotal?: true;
  readonly run: (db: TenantDb, args: MeasureArgs) => Promise<readonly RawRow[]>;
}

/**
 * Words matched as the owner says them: every word somewhere in the column, case-blind, so
 * "redmi note" finds "Xiaomi Redmi Note 10". A word's `%` or `_` is only that character.
 */
export function wordsIn(column: RawBuilder<unknown>, text: string): RawBuilder<boolean> {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== '');
  return sql<boolean>`(${sql.join(
    words.map((word) => sql`${column} ILIKE ${`%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}`),
    sql` AND `,
  )})`;
}

/** A row's column is one of the business's records whose name holds the words. */
function namedIn(
  column: RawBuilder<unknown>,
  table: 'users' | 'inventory_items' | 'purchasing_suppliers',
  text: string,
): RawBuilder<boolean> {
  return sql<boolean>`${column} IN (SELECT n.id FROM ${sql.table(table)} n WHERE ${wordsIn(
    sql.ref('n.name'),
    text,
  )})`;
}

/**
 * A servisan's phone in full: people say "iPhone" for a brand the counter wrote as "Apple", and
 * "Samsung A15" for a model.
 */
const PHONE = sql`(t.device_brand || ' ' || t.device_model)`;

/** Every filter given, as conditions on a servisan `t`. */
function ticketFilter(filter: AiFilters): RawBuilder<boolean>[] {
  return [
    filter.brand === undefined ? null : wordsIn(PHONE, filter.brand),
    filter.model === undefined ? null : wordsIn(PHONE, filter.model),
    filter.technician === undefined
      ? null
      : namedIn(sql.ref('t.technician_id'), 'users', filter.technician),
  ].filter((condition) => condition !== null);
}

/** The store day an epoch-ms column falls on, as `YYYY-MM-DD`. */
export function dayOf(column: RawBuilder<unknown>): RawBuilder<string> {
  return sql<string>`to_char(to_timestamp((${column} + ${STORE_OFFSET_MS}) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
}

/** The breakdown key of a row: '' for the total. A card's records are kept to one row by it too. */
export function keyOf(
  by: AiBreakdown,
  columns: {
    store: RawBuilder<unknown>;
    at: RawBuilder<unknown>;
    technician?: RawBuilder<unknown>;
    brand?: RawBuilder<unknown>;
    category?: RawBuilder<unknown>;
    item?: RawBuilder<unknown>;
    supplier?: RawBuilder<unknown>;
  },
): RawBuilder<string> {
  switch (by) {
    case 'total':
      return sql<string>`''`;
    case 'store':
      return sql<string>`${columns.store}::text`;
    case 'day':
      return dayOf(columns.at);
    case 'technician':
      return sql<string>`COALESCE(${columns.technician ?? sql`NULL`}::text, '')`;
    // One brand however the counter cased or spaced it: "samsung " and "Samsung" are one row.
    case 'brand':
      return sql<string>`lower(btrim(COALESCE(${columns.brand ?? sql`NULL`}::text, '')))`;
    case 'category':
      return sql<string>`COALESCE(${columns.category ?? sql`NULL`}::text, '')`;
    case 'item':
      return sql<string>`COALESCE(${columns.item ?? sql`NULL`}::text, '')`;
    case 'supplier':
      return sql<string>`COALESCE(${columns.supplier ?? sql`NULL`}::text, '')`;
    // Only drawers break down by account, and Laba rugi by line, counted in code.
    case 'account':
    case 'line':
      return sql<string>`''`;
  }
}

/**
 * Servisan `t` whose phone was in the store just before `beforeMs`, as the board's Di toko lists
 * them now: taken in, neither handed back, let go of (Lepas HP) nor lost by then, and not out at an
 * outside technician. A cancelled one counts until its phone is collected. A handover taken back
 * never happened, so what says a phone is gone is where it is now, and its times only say since
 * when. Beranda, the assistant's figures and its lists all count by this.
 */
export function stillInShop(beforeMs: number): RawBuilder<boolean> {
  const trip = sql`FROM repair_ticket_events trip WHERE trip.ticket_id = t.id
    AND trip.kind IN (${REPAIR_OP.deviceSentOut}, ${REPAIR_OP.deviceCameBack})`;
  // Out then: on the trip it is on now, or on one that ended later.
  const out = sql`(COALESCE(t.location = 'in_store' AND t.out_at < ${beforeMs}, FALSE)
    OR (COALESCE((SELECT trip.kind = ${REPAIR_OP.deviceSentOut} ${trip} AND trip.at < ${beforeMs}
        ORDER BY trip.at DESC, trip.id DESC LIMIT 1), FALSE)
      AND (t.location <> 'in_store' OR EXISTS (SELECT 1 ${trip} AND trip.at >= ${beforeMs}))))`;
  return sql<boolean>`(t.created_at < ${beforeMs}
    AND NOT ${out}
    AND (t.location = 'in_store'
      OR (t.location = 'returned' AND t.returned_at >= ${beforeMs})
      OR (t.location IN ('released', 'lost') AND EXISTS (
        SELECT 1 FROM repair_ticket_events gone WHERE gone.ticket_id = t.id
          AND gone.kind IN (${REPAIR_OP.deviceReleased}, ${REPAIR_OP.deviceLost})
          AND gone.at >= ${beforeMs}))))`;
}

/**
 * Servisan `t` late at a moment, as the board's Terlambat lists them: unfinished in the store and
 * not waiting for a part, past the late days of its store (`l`, repair_store_late).
 */
export function lateAt(at: number): RawBuilder<boolean> {
  return sql<boolean>`(t.outcome IN (${sql.join([...LATE_OUTCOMES])}) AND t.location = 'in_store'
    AND t.created_at < ${at}::bigint - COALESCE(l.days, ${DEFAULT_LATE_DAYS})::bigint * ${DAY_MS}::bigint)`;
}

/** Which servisan `t` a figure counts: those whose moment `at` falls in the days, or `open` at their end. */
export function ticketsIn(
  at: 'created_at' | 'returned_at' | 'cancelled_at' | 'open',
  { fromMs, beforeMs }: Pick<MeasureArgs, 'fromMs' | 'beforeMs'>,
): RawBuilder<boolean> {
  if (at === 'open') return stillInShop(beforeMs);
  const column = sql.ref(`t.${at}`);
  return sql<boolean>`${column} >= ${fromMs} AND ${column} < ${beforeMs}`;
}

/** A servisan `t` handed back with its work done: not one called off. */
export const HANDED_BACK = sql<boolean>`t.location = 'returned' AND t.cancelled_at IS NULL`;

/** Servisan counted by the moment named by `at`, or `open` at the end of the last day. */
function ticketCount(
  at: 'created_at' | 'returned_at' | 'cancelled_at' | 'open',
  where: RawBuilder<boolean>,
) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const key = keyOf(args.by, {
      store: sql.ref('t.store_id'),
      at: sql.ref(`t.${at === 'open' ? 'created_at' : at}`),
      technician: sql.ref('t.technician_id'),
      brand: sql.ref('t.device_brand'),
    });
    let query = db
      .selectFrom('repairTickets as t')
      .select([
        key.as('key'),
        sql<string>`COUNT(*)`.as('value'),
        // The spelling most of the brand's servisan were written with names its row.
        sql<string>`mode() WITHIN GROUP (ORDER BY btrim(t.device_brand))`.as('label'),
      ])
      .where('t.storeId', 'in', [...args.storeIds])
      .where(ticketsIn(at, args))
      .where(where);
    for (const condition of ticketFilter(args.filter)) query = query.where(condition);
    const rows = await query.groupBy(sql`1`).execute();
    return rows.map((row) => ({
      key: row.key,
      value: Number(row.value),
      ...(args.by === 'brand' ? { label: row.label } : {}),
    }));
  };
}

/**
 * Money entries of one kind added up, voided ones left out; a `subKind` picks a store cost or
 * other income among cash moves.
 */
/** The prefix of a configured account's ref in records (`paymentAccountRef`). */
const PAYMENT_ACCOUNT_REF_PREFIX = paymentAccountRef('');

/**
 * A payment or refund that moved real money: not a customer's Titipan nor goods brought back in an
 * exchange (`NO_MONEY_ACCOUNTS`).
 */
export const MOVED_MONEY = sql<boolean>`COALESCE(e.account, '') NOT IN (${sql.join([...NO_MONEY_ACCOUNTS])})`;

type EntryKind = 'payment_received' | 'refund_paid' | 'cash_moved';

/** Which money entries `e` of a kind a figure counts over the days. */
export async function entriesIn(
  db: TenantDb,
  args: Pick<MeasureArgs, 'storeIds' | 'fromMs' | 'beforeMs' | 'readable'>,
  kind: EntryKind,
  subKind?: CategoryKind,
): Promise<RawBuilder<boolean>> {
  // Paid from, or given back to, a customer's Titipan: that money came in when it was left with
  // the store and has not gone out, as Kas counts it (modules money/kas.ts `moneyIn`).
  const moves = kind === 'cash_moved' ? await cashMovesReadable(db, args.readable) : MOVED_MONEY;
  return sql<boolean>`(e.store_id IN (${sql.join([...args.storeIds])})
    AND e.kind = ${kind}
    AND e.voided_at IS NULL
    AND e.created_at >= ${args.fromMs} AND e.created_at < ${args.beforeMs}
    AND ${subKind === undefined ? sql`TRUE` : sql`e.sub_kind = ${subKind}`}
    AND ${moves})`;
}

function entrySum(kind: EntryKind, subKind?: CategoryKind) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const key = keyOf(args.by, {
      store: sql.ref('e.store_id'),
      at: sql.ref('e.created_at'),
      category: sql.ref('e.category'),
    });
    const query = db
      .selectFrom('moneyEntries as e')
      .select([key.as('key'), sql<string>`COALESCE(SUM(e.amount), 0)`.as('value')])
      .where(await entriesIn(db, args, kind, subKind));
    const rows = await query.groupBy(sql`1`).execute();
    return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
  };
}

/**
 * Which cash moves `e` the person may read: a cost or other income through a bank, QRIS or EDC
 * account is the owners' own business, as Kas keeps it, so where the person may not record one,
 * only the drawers' moves count.
 */
export async function cashMovesReadable(
  db: TenantDb,
  readable: MeasureArgs['readable'],
): Promise<RawBuilder<boolean>> {
  const owners = await readable(MONEY_PERMISSION.recordAccountMoney);
  const own =
    owners.length === 0
      ? sql``
      : sql`e.store_id IN (${sql.join(owners.map((id) => sql`${id}::uuid`))}) OR`;
  return sql<boolean>`(${own} e.drawer IS NULL OR e.drawer = ${CASH_ACCOUNT}
    OR e.drawer IN (SELECT ${PAYMENT_ACCOUNT_REF_PREFIX} || a.id FROM money_accounts a
      WHERE a.kind = ${DRAWER_KIND}))`;
}

/**
 * Which entries `e` a person may read by their drawer, as Kas keeps them: those of a drawer kept to
 * some roles stay with who holds one, or manages the store's accounts.
 */
export async function openDrawers(
  db: TenantDb,
  storeIds: readonly string[],
  person: Pick<AskPerson, 'readable' | 'rolesIn'>,
): Promise<RawBuilder<boolean>> {
  const drawers = await db
    .selectFrom('moneyAccounts')
    .select(['id', 'storeId', 'roleIdsJson'])
    .where('kind', '=', DRAWER_KIND)
    .where('storeId', 'in', [...storeIds])
    .execute();
  const manages = await person.readable(MONEY_PERMISSION.manageAccounts);
  const closed = drawers.flatMap(({ id, storeId, roleIdsJson }) => {
    const roles = JSON.parse(roleIdsJson ?? '[]') as string[];
    return storeId === null ||
      drawerOpenTo(roles, person.rolesIn(storeId), manages.includes(storeId))
      ? []
      : [sql`(${storeId}::uuid, ${id === storeId ? CASH_ACCOUNT : paymentAccountRef(id)})`];
  });
  return closed.length === 0
    ? sql<boolean>`TRUE`
    : sql<boolean>`(e.store_id, COALESCE(e.drawer, e.account, ${CASH_ACCOUNT})) NOT IN (${sql.join(closed)})`;
}

/** Which movements `m` count as parts used over the days: taken for a use, or put back from one. */
export function usesIn(
  args: Pick<MeasureArgs, 'storeIds' | 'fromMs' | 'beforeMs'>,
): RawBuilder<boolean> {
  return sql<boolean>`(m.store_id IN (${sql.join([...args.storeIds])})
    AND m.kind IN ('taken', 'put_back')
    AND m.use_kind IS NOT NULL
    AND m.at >= ${args.fromMs} AND m.at < ${args.beforeMs})`;
}

/** Parts taken for servisan (and any other use) less those put back, counted in pieces. */
async function partsUsed(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const key = keyOf(args.by, {
    store: sql.ref('m.store_id'),
    at: sql.ref('m.at'),
    item: sql.ref('m.item_id'),
  });
  const rows = await db
    .selectFrom('inventoryMovements as m')
    .select([key.as('key'), sql<string>`COALESCE(-SUM(m.qty), 0)`.as('value')])
    .where(usesIn(args))
    .where(partFilter(args.filter))
    .groupBy(sql`1`)
    // A part taken and put back within the range was not used.
    .having(sql<boolean>`-SUM(m.qty) <> 0`)
    .execute();
  return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
}

/** A part filter as a condition on a movement `m`; with none, every part. */
function partFilter(filter: AiFilters): RawBuilder<boolean> {
  return filter.part === undefined
    ? sql<boolean>`TRUE`
    : namedIn(sql.ref('m.item_id'), 'inventory_items', filter.part);
}

/** Pieces in a store's usable stock at the end of the last day ("Rusak" kept apart is not). */
async function stockOnHand(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const key = keyOf(args.by, {
    store: sql.ref('m.store_id'),
    at: sql.ref('m.at'),
    item: sql.ref('m.item_id'),
  });
  // What one movement changed the usable stock by, as inventory's `placeQty` reads it.
  const qty = sql`(CASE WHEN m.place = 'stock' THEN m.qty ELSE 0 END
    - CASE WHEN m.from_place = 'stock' THEN m.qty ELSE 0 END)`;
  const rows = await db
    .selectFrom('inventoryMovements as m')
    .select([key.as('key'), sql<string>`COALESCE(SUM(${qty}), 0)`.as('value')])
    .where('m.storeId', 'in', [...args.storeIds])
    .where('m.at', '<', String(args.beforeMs))
    .where(partFilter(args.filter))
    .groupBy(sql`1`)
    .having(sql<boolean>`SUM(${qty}) <> 0`)
    .execute();
  return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
}

/**
 * What the suppliers' bills dated in the range came to: their parts plus their charges, void bills
 * left out. Narrowed to a part, only that part's lines count (a bill's charges belong to no part).
 * A nota owed from before Bolusi (a bill with no parts) was bought before, so it is not counted.
 */
async function bought(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const key = keyOf(args.by, {
    store: sql.ref('b.store_id'),
    at: sql.ref('b.billed_on'),
    supplier: sql.ref('b.supplier_id'),
  });
  const bills = sql<boolean>`b.status = 'open'
      AND EXISTS (SELECT 1 FROM purchasing_bill_lines bl WHERE bl.bill_id = b.id)
      AND b.store_id IN (${sql.join(args.storeIds.map((id) => sql`${id}`))})
      AND b.billed_on >= ${args.fromMs} AND b.billed_on < ${args.beforeMs}
      ${
        args.filter.supplier === undefined
          ? sql``
          : sql`AND ${namedIn(sql.ref('b.supplier_id'), 'purchasing_suppliers', args.filter.supplier)}`
      }`;
  const lines = await db
    .selectFrom('purchasingBillLines as l')
    .innerJoin('purchasingBills as b', 'b.id', 'l.billId')
    .select([key.as('key'), sql<string>`COALESCE(SUM(l.qty * l.unit_price), 0)`.as('value')])
    .where(bills)
    .where(
      args.filter.part === undefined
        ? sql<boolean>`TRUE`
        : namedIn(sql.ref('l.item_id'), 'inventory_items', args.filter.part),
    )
    .groupBy(sql`1`)
    .execute();
  const charges =
    args.filter.part !== undefined
      ? []
      : await db
          .selectFrom('purchasingBills as b')
          .select([key.as('key'), sql<string>`COALESCE(SUM(b.charges), 0)`.as('value')])
          .where(bills)
          .groupBy(sql`1`)
          .execute();
  const sums = new Map<string, number>();
  for (const row of [...lines, ...charges]) {
    sums.set(row.key, (sums.get(row.key) ?? 0) + Number(row.value));
  }
  return [...sums].filter(([, value]) => value !== 0).map(([key, value]) => ({ key, value }));
}

/** The parts whose name holds the asked words, or null when no part was asked for. */
async function partsNamed(db: TenantDb, part: string | undefined): Promise<Set<string> | null> {
  if (part === undefined) return null;
  const found = await sql<{ id: string }>`SELECT n.id FROM inventory_items n WHERE ${wordsIn(
    sql.ref('n.name'),
    part,
  )}`.execute(db);
  return new Set(found.rows.map((row) => row.id));
}

/**
 * Parts to order at the end of the last day, or now when that is today: what Barang's "Perlu
 * dipesan" lists, worked out the same way (inventory/reorder-plan.ts) from each store's use and
 * supplies as they stood then. An archived part is not counted.
 */
async function lowParts(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const at = Math.min(args.beforeMs, args.now);
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'tenantId'])
    .where('id', 'in', [...args.storeIds])
    .where('closedAt', 'is', null)
    .execute();
  const gudangs = gudangsOf(
    await db.selectFrom('stores').select(['id', 'kind']).where('closedAt', 'is', null).execute(),
  );
  const named = await partsNamed(db, args.filter.part);
  const counts = new Map<string, number>();
  for (const store of stores) {
    const plan = await reorderPlan(
      {
        db: db as never,
        tenantId: store.tenantId,
        storeId: store.id,
        gudangs,
      },
      {
        now: at,
        asOf: at,
        // Who waits is only known as of now.
        ...(at === args.now
          ? {
              waiting: await waitingPieces(
                db as never,
                { tenantId: store.tenantId, storeId: store.id },
                at,
              ),
            }
          : {}),
        supplies: [transferSupplies, ...REORDER_SUPPLIES],
      },
    );
    for (const row of plan.values()) {
      if (!row.needed || (named !== null && !named.has(row.itemId))) continue;
      const key = args.by === 'store' ? store.id : args.by === 'item' ? row.itemId : '';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts].map(([key, value]) => ({ key, value }));
}

/**
 * Slow items at the end of the last day, or now when that is today: parts on the shelf that
 * nothing happened to for 90 days, as inventory/slow-items.ts counts them in each store.
 */
async function slowParts(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const at = Math.min(args.beforeMs, args.now);
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'tenantId'])
    .where('id', 'in', [...args.storeIds])
    .execute();
  const named = await partsNamed(db, args.filter.part);
  const counts = new Map<string, number>();
  for (const store of stores) {
    const slow = await slowItems(
      { db: db as never, tenantId: store.tenantId, storeId: store.id },
      at,
    );
    for (const itemId of slow.keys()) {
      if (named !== null && !named.has(itemId)) continue;
      const key = args.by === 'store' ? store.id : args.by === 'item' ? itemId : '';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts].map(([key, value]) => ({ key, value }));
}

/**
 * Servisan late at the end of the last day, or now when that is today: still unfinished in the
 * shop (taken in or being repaired, not waiting for a part) longer than the store's late days, as
 * the board's Terlambat list counts them.
 */
async function lateWork(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const at = Math.min(args.beforeMs, args.now);
  const key = keyOf(args.by, {
    store: sql.ref('t.store_id'),
    at: sql.ref('t.created_at'),
    technician: sql.ref('t.technician_id'),
  });
  let query = db
    .selectFrom('repairTickets as t')
    .leftJoin('repairStoreLate as l', 'l.storeId', 't.storeId')
    .select([key.as('key'), sql<string>`COUNT(*)`.as('value')])
    .where('t.storeId', 'in', [...args.storeIds])
    .where(lateAt(at));
  for (const condition of ticketFilter(args.filter)) query = query.where(condition);
  const rows = await query.groupBy(sql`1`).execute();
  return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
}

/**
 * Cash in the stores' drawers at the end of the last day, by each drawer's book. Only drawers: what
 * a bank, QRIS or EDC account holds is in the owners' book and the bank's own app. A drawer kept to some roles counts only where the person manages
 * accounts, as Kas shows it only to them.
 */
export async function drawersRead(
  db: TenantDb,
  args: Pick<MeasureArgs, 'storeIds' | 'readable'>,
): Promise<{
  /** Every drawer, as records name it. */
  readonly refs: readonly string[];
  /** `<store>|<ref>` of those kept to roles the person does not manage: not counted. */
  readonly kept: ReadonlySet<string>;
  /** The name each configured drawer was given, by `<store>|<ref>`. */
  readonly named: ReadonlyMap<string, string>;
}> {
  const drawers = await db
    .selectFrom('moneyAccounts')
    .select(['id', 'storeId', 'name', 'roleIdsJson'])
    .where('kind', '=', DRAWER_KIND)
    .where('storeId', 'in', [...args.storeIds])
    .execute();
  const manages = new Set(await args.readable(MONEY_PERMISSION.manageAccounts));
  // The main drawer's settings sit under the store's own id; records name it `cash`.
  const refOf = (drawer: { id: string; storeId: string | null }) =>
    drawer.id === drawer.storeId ? CASH_ACCOUNT : paymentAccountRef(drawer.id);
  const named = new Map(drawers.map((d) => [`${String(d.storeId)}|${refOf(d)}`, d.name]));
  const kept = new Set(
    drawers
      .filter((d) => (JSON.parse(d.roleIdsJson ?? '[]') as string[]).length > 0)
      .filter((d) => d.storeId === null || !manages.has(d.storeId))
      .map((d) => `${String(d.storeId)}|${refOf(d)}`),
  );
  const refs = [CASH_ACCOUNT, ...drawers.filter((d) => refOf(d) !== CASH_ACCOUNT).map(refOf)];
  return { refs, kept, named };
}

async function cashInDrawers(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const { refs, kept, named } = await drawersRead(db, args);
  const rows = await db
    .selectFrom('moneyLines as l')
    .select([
      'l.storeId',
      'l.account',
      sql<string>`COALESCE(SUM(l.debit - l.credit), 0)`.as('value'),
    ])
    .where('l.storeId', 'in', [...args.storeIds])
    .where('l.account', 'in', [...refs])
    .where('l.at', '<', String(args.beforeMs))
    .groupBy(['l.storeId', 'l.account'])
    .execute();
  // A drawer is named with its store only when the rows hold more than one store.
  const counted = rows.filter((row) => !kept.has(`${row.storeId}|${row.account}`));
  const stores =
    args.by === 'account' && new Set(counted.map((row) => row.storeId)).size > 1
      ? new Map(
          (
            await db
              .selectFrom('stores')
              .select(['id', 'name'])
              .where('id', 'in', [...args.storeIds])
              .execute()
          ).map((store) => [store.id, store.name]),
        )
      : null;
  const sums = new Map<string, RawRow>();
  for (const row of counted) {
    const drawer = `${row.storeId}|${row.account}`;
    const value = Number(row.value);
    const key = args.by === 'store' ? row.storeId : args.by === 'account' ? drawer : '';
    const name = named.get(drawer) ?? MONEY_ID_CATALOG.drawer.main;
    const label =
      args.by !== 'account'
        ? undefined
        : stores === null
          ? name
          : `${name} · ${stores.get(row.storeId) ?? ''}`;
    const sum = (sums.get(key)?.value ?? 0) + value;
    sums.set(key, { key, value: sum, ...(label === undefined ? {} : { label }) });
  }
  return [...sums.values()].filter((row) => row.value !== 0);
}

/** A supplier bill still owed at a moment: what is left of it after payments and credit notes. */
export interface StandingBill {
  readonly id: string;
  readonly billNumber: string;
  readonly storeId: string;
  readonly supplierId: string;
  /** Epoch ms. */
  readonly billedOn: number;
  /** Epoch ms, or null for a bill with no due date. */
  readonly dueOn: number | null;
  readonly owed: number;
}

/**
 * The bills the stores still owed at `beforeMs`: each standing bill billed by then, less the
 * payments and credit notes recorded by then, allocated as the bills page reads it (a payment to
 * its bill first, the rest pays the supplier's bills in the order they fall due).
 */
export async function standingBills(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
  supplierWords?: string,
): Promise<StandingBill[]> {
  return (await supplierBooksAt(db, storeIds, beforeMs, supplierWords)).standing;
}

/**
 * What the stores' suppliers held of theirs at `beforeMs`: paid ahead of any bill, or a credit
 * note not used on one yet, left once every standing bill is paid from it. Harta in Neraca.
 */
export async function supplierCreditAt(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
): Promise<number> {
  return (await supplierBooksAt(db, storeIds, beforeMs)).credit;
}

async function supplierBooksAt(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
  supplierWords?: string,
): Promise<{ readonly standing: StandingBill[]; readonly credit: number }> {
  if (storeIds.length === 0) return { standing: [], credit: 0 };
  const tenant = await db
    .selectFrom('stores')
    .select('tenantId')
    .where('id', '=', storeIds[0]!)
    .executeTakeFirst();
  if (tenant === undefined) return { standing: [], credit: 0 };
  const named =
    supplierWords === undefined
      ? null
      : (
          await db
            .selectFrom('purchasingSuppliers')
            .select('id')
            .where(wordsIn(sql.ref('name'), supplierWords))
            .execute()
        ).map((row) => row.id);
  const standing: StandingBill[] = [];
  let credit = 0;
  for (const storeId of storeIds) {
    const scope = { db: db as never, tenantId: tenant.tenantId, storeId };
    // Titip jual stands beside the bills, at the cost Laba rugi counted its pieces.
    const titip = await consignmentBalances(scope, named, { beforeMs });
    for (const [supplierId, { owed, ahead }] of titip) {
      // Paid beyond what the pieces gone come to (a paid piece came back): the supplier's to
      // make good with the next pieces that go, so the store holds it as it holds bill credit.
      credit += ahead;
      if (owed <= 0) continue;
      standing.push({
        id: `consignment:${supplierId}`,
        billNumber: 'Titip jual',
        storeId,
        supplierId,
        // Titip jual has no nota day: it stands as owed at the moment read.
        billedOn: Math.min(beforeMs - 1, Date.now()),
        dueOn: null,
        owed,
      });
    }
    const books = await storeBalances(scope, named, { beforeMs });
    for (const amount of books.credit.values()) credit += amount;
    for (const { id, supplierId, billNumber, billedOn, dueOn, total } of books.bills) {
      const owed = total - (books.paid.get(id) ?? 0);
      if (owed > 0) standing.push({ id, billNumber, storeId, supplierId, billedOn, dueOn, owed });
    }
  }
  return { standing, credit };
}

/** The bills a figure counts: every one owed on, or only those due before the last day began. */
export async function billsIn(
  db: TenantDb,
  args: Pick<MeasureArgs, 'storeIds' | 'beforeMs'>,
  overdue: boolean,
  supplierWords?: string,
): Promise<readonly StandingBill[]> {
  const dueBefore = args.beforeMs - DAY_MS;
  return (await standingBills(db, args.storeIds, args.beforeMs, supplierWords)).filter(
    (bill) => !overdue || (bill.dueOn !== null && bill.dueOn < dueBefore),
  );
}

/**
 * What the stores owed their suppliers at the end of the last day (`standingBills`); `overdue`
 * keeps only bills whose due date had passed before that day.
 */
function owedToSuppliers(overdue: boolean) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const sums = new Map<string, number>();
    for (const bill of await billsIn(db, args, overdue, args.filter.supplier)) {
      const key =
        args.by === 'store' ? bill.storeId : args.by === 'supplier' ? bill.supplierId : '';
      sums.set(key, (sums.get(key) ?? 0) + bill.owed);
    }
    return [...sums].map(([key, value]) => ({ key, value }));
  };
}

/** An account as records name it, by the name the business gave it. */
export async function accountNames(
  db: TenantDb,
  storeIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const rows = await db
    .selectFrom('moneyAccounts')
    .select(['id', 'storeId', 'name'])
    .where((eb) => eb.or([eb('storeId', 'is', null), eb('storeId', 'in', [...storeIds])]))
    .execute();
  return new Map(rows.map((row) => [paymentAccountRef(row.id), row.name]));
}

/** The kinds of the owners' book that are money the bank kept. */
export const BANK_FEE_KINDS = ['bank_fee', 'bank_charged'] as const;

async function bankFees(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const key =
    args.by === 'account'
      ? sql<string>`e.account`
      : keyOf(args.by, { store: sql.ref('e.store_id'), at: sql.ref('e.created_at') });
  const rows = await db
    .selectFrom('moneyOwnerEntries as e')
    .select([key.as('key'), sql<string>`COALESCE(SUM(e.amount), 0)`.as('value')])
    .where('e.storeId', 'in', [...args.storeIds])
    .where('e.kind', 'in', [...BANK_FEE_KINDS])
    .where('e.voidedAt', 'is', null)
    .where('e.createdAt', '>=', String(args.fromMs))
    .where('e.createdAt', '<', String(args.beforeMs))
    .groupBy(sql`1`)
    .execute();
  const names = args.by === 'account' ? await accountNames(db, args.storeIds) : null;
  return rows.map((row) => ({
    key: row.key,
    value: Number(row.value),
    ...(names === null ? {} : { label: names.get(row.key) ?? row.key }),
  }));
}

async function owedByCustomers(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const sums = new Map<string, number>();
  for (const one of await customersInDebt(db, args.storeIds, args.beforeMs)) {
    if (one.byStoreId !== null) continue;
    const key = args.by === 'store' ? one.storeId : '';
    sums.set(key, (sums.get(key) ?? 0) + one.owed);
  }
  return [...sums].map(([key, value]) => ({ key, value }));
}

const BANK_FEE_BREAKDOWNS = ['total', 'store', 'day', 'account'] as const;
const REPAIR_BREAKDOWNS = ['total', 'store', 'day', 'technician', 'brand'] as const;
const MONEY_BREAKDOWNS = ['total', 'store', 'day'] as const;
const CATEGORY_BREAKDOWNS = ['total', 'store', 'day', 'category'] as const;
const PART_BREAKDOWNS = ['total', 'store', 'day', 'item'] as const;
// What stood at one moment has no days to split by.
const OPEN_BREAKDOWNS = ['total', 'store', 'technician', 'brand'] as const;
const STOCK_BREAKDOWNS = ['total', 'store', 'item'] as const;
const BOUGHT_BREAKDOWNS = ['total', 'store', 'day', 'supplier'] as const;
const REPAIR_FILTERS = ['brand', 'model', 'technician'] as const;
const CASH_BREAKDOWNS = ['total', 'store', 'account'] as const;
const LATE_BREAKDOWNS = ['total', 'store', 'technician'] as const;
/** The business's Gudangs: the stores Kiriman are paid back to. */
export async function gudangIdsOf(db: TenantDb): Promise<readonly string[]> {
  return (
    await db
      .selectFrom('stores')
      .select('id')
      .where('kind', 'in', ['warehouse', 'warehouse_only'])
      .execute()
  ).map((row) => row.id);
}

/** Which Gudang accounts are read: those of `debtors` (every store's when null) with `gudangs`. */
interface GudangAccounts {
  readonly debtors: readonly string[] | null;
  readonly gudangs: readonly string[];
  readonly beforeMs: number;
  readonly side: 'owed' | 'ahead' | 'net';
}

/** One record on a store's account with a Gudang: goods that came or went back, or money paid. */
export interface GudangMove {
  readonly key: string;
  readonly kind: 'came' | 'paid' | 'back';
  readonly at: number;
  readonly transfer: { readonly id: string; readonly number: string } | null;
  readonly storeId: string;
  readonly gudangId: string;
  /** What it adds to the debt; below zero for what lowers it. */
  readonly amount: number;
}

/** Every record on those accounts before `beforeMs`. */
async function gudangMoves(
  db: TenantDb,
  args: Omit<GudangAccounts, 'side'>,
): Promise<readonly GudangMove[]> {
  if (args.gudangs.length === 0 || args.debtors?.length === 0) return [];
  let came = db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'a.id')
        .onRef('m.storeId', '=', 'a.storeId')
        .on('m.kind', '=', 'received')
        .on('m.useKind', '=', 'transfer_arrival'),
    )
    .innerJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select([
      'a.id',
      'a.at',
      'a.transferId',
      't.transferNumber',
      'a.storeId',
      't.storeId as gudangId',
      sql<string>`COALESCE(SUM(m.qty * c.unit_cost), 0)`.as('amount'),
    ])
    .where('a.voidedAt', 'is', null)
    .where('a.at', '<', String(args.beforeMs))
    .where('t.storeId', 'in', [...args.gudangs])
    .groupBy(['a.id', 'a.at', 'a.transferId', 't.transferNumber', 'a.storeId', 't.storeId']);
  let paid = db
    .selectFrom('purchasingGudangPayments')
    .select(['id', 'createdAt', 'storeId', 'gudangId', 'amount'])
    .where('gudangId', 'in', [...args.gudangs])
    .where('voidedAt', 'is', null)
    .where('createdAt', '<', String(args.beforeMs));
  // Parts a store sent back to a Gudang lower what it owes it, at the cost frozen as they left, as
  // far as the Gudang took them in: pieces settled back, lost on the way or still travelling do not.
  let back = db
    .selectFrom('inventoryTransfers as t')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 't.id')
        .onRef('m.storeId', '=', 't.storeId')
        .on('m.kind', '=', 'sent')
        .on('m.useKind', '=', 'transfer'),
    )
    .innerJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select([
      't.id as transferId',
      't.transferNumber',
      't.sentAt',
      't.storeId',
      't.toStoreId as gudangId',
      'm.itemId',
      sql<string>`SUM(-m.qty)`.as('pieces'),
      sql<string>`SUM(-m.qty * c.unit_cost)`.as('amount'),
    ])
    .where('t.sentAt', '<', String(args.beforeMs))
    .where('t.toStoreId', 'in', [...args.gudangs])
    .groupBy(['t.id', 't.transferNumber', 't.sentAt', 't.storeId', 't.toStoreId', 'm.itemId']);
  if (args.debtors !== null) {
    came = came.where('a.storeId', 'in', [...args.debtors]);
    paid = paid.where('storeId', 'in', [...args.debtors]);
    back = back.where('t.storeId', 'in', [...args.debtors]);
  }
  const backRows = await back.execute();
  const taken = new Map<string, number>();
  if (backRows.length > 0) {
    const rows = await db
      .selectFrom('inventoryTransferArrivalLines as l')
      .innerJoin('inventoryTransferArrivals as a', 'a.id', 'l.arrivalId')
      .select(['l.transferId', 'l.itemId', sql<string>`SUM(l.qty)`.as('qty')])
      .where('a.voidedAt', 'is', null)
      .where('a.at', '<', String(args.beforeMs))
      .where('l.transferId', 'in', [...new Set(backRows.map((row) => row.transferId))])
      .groupBy(['l.transferId', 'l.itemId'])
      .execute();
    for (const row of rows) taken.set(`${row.transferId} ${row.itemId}`, Number(row.qty));
  }
  const moves: GudangMove[] = [
    ...(await came.execute()).map((row) => ({
      key: row.id,
      kind: 'came' as const,
      at: Number(row.at),
      transfer: { id: row.transferId, number: row.transferNumber },
      storeId: row.storeId,
      gudangId: row.gudangId,
      amount: Number(row.amount),
    })),
    ...(await paid.execute()).map((row) => ({
      key: row.id,
      kind: 'paid' as const,
      at: Number(row.createdAt),
      transfer: null,
      storeId: row.storeId,
      gudangId: row.gudangId,
      amount: -Number(row.amount),
    })),
  ];
  for (const row of backRows) {
    const pieces = Number(row.pieces);
    const value = Number(row.amount);
    const credited = Math.min(pieces, taken.get(`${row.transferId} ${row.itemId}`) ?? 0);
    if (pieces <= 0 || credited <= 0) continue;
    moves.push({
      key: `${row.transferId}:${row.itemId}`,
      kind: 'back',
      at: Number(row.sentAt),
      transfer: { id: row.transferId, number: row.transferNumber },
      storeId: row.storeId,
      gudangId: row.gudangId,
      amount: -(credited === pieces ? value : Math.round((value * credited) / pieces)),
    });
  }
  return moves;
}

/** The accounts `args.side` counts, each with its records and what they come to. */
export async function gudangAccounts(
  db: TenantDb,
  { side, ...args }: GudangAccounts,
): Promise<
  readonly {
    readonly storeId: string;
    readonly owed: number;
    readonly moves: readonly GudangMove[];
  }[]
> {
  const accounts = groupBy(
    await gudangMoves(db, args),
    ({ storeId, gudangId }) => `${storeId} ${gudangId}`,
  );
  return [...accounts.values()]
    .map((moves) => ({
      storeId: moves[0]!.storeId,
      owed: moves.reduce((sum, move) => sum + move.amount, 0),
      moves,
    }))
    .filter(({ owed }) => side === 'net' || (side === 'owed' ? owed > 0 : owed < 0));
}

/**
 * What each store owes Gudangs before `beforeMs`: the Kiriman from them it received, at the harga
 * kirim it took them in at (never the Gudang's own cost), less the parts it sent back to them (at
 * the cost frozen as they left) and what it paid them back (Bayar ke Gudang). Voided arrivals and cancelled payments count nothing; a part that came in with no price
 * yet adds nothing until the server prices it. Each Gudang's account stands alone (as Bayar ke
 * Gudang shows it): `owed` counts only the accounts a store owes on, since a Gudang paid ahead owes
 * the store goods, not less debt to another; `ahead` counts only what stores paid ahead, as a
 * positive figure; `net` nets them, so a store that paid ahead reads below zero. Only
 * the stores in `debtors` when given, only what is owed to `gudangs`; a store that owes nothing is
 * left out.
 */
async function owedByStore(
  db: TenantDb,
  args: GudangAccounts,
): Promise<ReadonlyMap<string, number>> {
  const owed = new Map<string, number>();
  for (const { storeId, owed: value } of await gudangAccounts(db, args)) {
    const counted = args.side === 'ahead' ? -value : value;
    owed.set(storeId, (owed.get(storeId) ?? 0) + counted);
  }
  return new Map([...owed].filter(([, value]) => value !== 0));
}

/**
 * What the stores in `storeIds`, read as one, are owed by and owe the business's other stores on
 * Gudang accounts just before `beforeMs`; what they owe each other is left out. `owed`: what other
 * stores owe their Gudangs (net of what those stores paid ahead), plus what they paid other Gudangs
 * ahead of their goods. `owes`: what they owe other Gudangs.
 */
export async function gudangBalances(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
): Promise<{ readonly owed: number; readonly owes: number }> {
  const all = await gudangIdsOf(db);
  const ours = all.filter((id) => storeIds.includes(id));
  const others = all.filter((id) => !storeIds.includes(id));
  const total = (map: ReadonlyMap<string, number>) =>
    [...map.values()].reduce((sum, value) => sum + value, 0);
  const toOurs = await owedByStore(db, { debtors: null, gudangs: ours, beforeMs, side: 'net' });
  const ahead = await owedByStore(db, {
    debtors: storeIds,
    gudangs: others,
    beforeMs,
    side: 'ahead',
  });
  const owes = await owedByStore(db, {
    debtors: storeIds,
    gudangs: others,
    beforeMs,
    side: 'owed',
  });
  return {
    owed:
      // Another Gudang's account with ours is read from our side of it, in `ahead` and `owes`.
      total(
        new Map(
          [...toOurs].filter(([debtor]) => !storeIds.includes(debtor) && !all.includes(debtor)),
        ),
      ) + total(ahead),
    owes: total(owes),
  };
}

/** What the stores the person reads owe the business's Gudangs, by store or in one figure. */
async function owedToGudangs(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const owed = await owedByStore(db, {
    debtors: args.storeIds,
    gudangs: await gudangIdsOf(db),
    beforeMs: args.beforeMs,
    side: 'owed',
  });
  const sums = new Map<string, number>();
  for (const [storeId, value] of owed) {
    const key = args.by === 'store' ? storeId : '';
    sums.set(key, (sums.get(key) ?? 0) + value);
  }
  return [...sums].filter(([, value]) => value !== 0).map(([key, value]) => ({ key, value }));
}

/**
 * The Gudang's side of the same balance, for whoever sends its Kiriman: what every store owes the
 * Gudangs the person reads, by owing store (named here, as they are not the stores read) or in one
 * figure. Amounts at harga kirim only, so the Gudang's cost and margin stay the owner's.
 */
async function owedToTheGudang(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const all = await gudangIdsOf(db);
  const gudangs = args.storeIds.filter((id) => all.includes(id));
  const owed = await owedByStore(db, {
    debtors: null,
    gudangs,
    beforeMs: args.beforeMs,
    side: 'net',
  });
  if (args.by !== 'store') {
    const total = [...owed.values()].reduce((sum, value) => sum + value, 0);
    return total === 0 ? [] : [{ key: '', value: total }];
  }
  const names = new Map(
    owed.size === 0
      ? []
      : (
          await db
            .selectFrom('stores')
            .select(['id', 'name'])
            .where('id', 'in', [...owed.keys()])
            .execute()
        ).map((store) => [store.id, store.name] as const),
  );
  return [...owed].map(([key, value]) => ({ key, value, label: names.get(key) ?? key }));
}

const OWED_BREAKDOWNS = ['total', 'store', 'supplier'] as const;
const PROFIT_BREAKDOWNS = ['total', 'store', 'line'] as const;

/**
 * Stores added up are one business, as in Laporan: a Gudang's margin on parts its stores still hold
 * is no profit yet. Store by store, each keeps its own.
 */
const asOneBusiness = (args: MeasureArgs) => ({ combined: args.by !== 'store' });

/** Each store's Laba rugi over the days (profit.ts), by store, by line, or in one figure. */
async function profit(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const profits = await storeProfits(db, args.storeIds, args, asOneBusiness(args));
  // Where the person does not see pay, it is counted in Biaya toko (reports/profit.ts).
  const pay = new Set(await args.readable(PAY_PERMISSION.read));
  const sums = new Map<string, number>();
  for (const [storeId, one] of profits) {
    const lines = pay.has(storeId) ? one.lines : linesWithPayInCosts(one.lines);
    for (const line of PROFIT_LINES) {
      const key = args.by === 'store' ? storeId : args.by === 'line' ? line : '';
      sums.set(key, (sums.get(key) ?? 0) + lines[line]);
    }
  }
  // A line nothing moved is left out; a store keeps its row, even at nothing.
  return [...sums]
    .filter(([key, value]) => value !== 0 || args.by === 'store' || key === '')
    .map(([key, value]) => ({ key, value }));
}

/** Pieces counted in Laba rugi whose buy price is not known yet, so its figure is not complete. */
async function unpricedParts(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const profits = await storeProfits(db, args.storeIds, args, asOneBusiness(args));
  const sums = new Map<string, number>();
  for (const [storeId, one] of profits) {
    for (const [itemId, pieces] of one.unpricedItems) {
      const key = args.by === 'store' ? storeId : args.by === 'item' ? itemId : '';
      sums.set(key, (sums.get(key) ?? 0) + pieces);
    }
  }
  return [...sums].map(([key, value]) => ({ key, value }));
}

export const MEASURES: Readonly<Record<AiMeasure, MeasureDef>> = {
  // Servisan taken in.
  'repair.received': {
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('created_at', sql<boolean>`TRUE`),
  },
  // Servisan handed back to the customer after a repair (a cancelled one handed back is not).
  'repair.returned': {
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('returned_at', HANDED_BACK),
  },
  // Called off, by the customer or the store. A phone that could not be repaired is closed the same
  // way, but is not a cancellation: it has a figure of its own.
  'repair.cancelled': {
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('cancelled_at', sql<boolean>`t.unrepairable_reason IS NULL`),
  },
  'repair.unrepairable': {
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('cancelled_at', sql<boolean>`t.unrepairable_reason IS NOT NULL`),
  },
  // What customers paid, by every method, payments cancelled since left out.
  'money.payments': {
    permission: MONEY_PERMISSION.read,
    breakdowns: MONEY_BREAKDOWNS,
    filters: [],
    run: entrySum('payment_received'),
  },
  'money.refunds': {
    permission: MONEY_PERMISSION.read,
    breakdowns: MONEY_BREAKDOWNS,
    filters: [],
    run: entrySum('refund_paid'),
  },
  // Biaya toko: what the stores spent from Kas on running costs, by the category it was filed under.
  'money.costs': {
    permission: MONEY_PERMISSION.read,
    breakdowns: CATEGORY_BREAKDOWNS,
    filters: [],
    run: entrySum('cash_moved', 'expense'),
  },
  // What the banks took from the accounts: the fee of each day's QRIS, EDC and transfer payments
  // and the charge on money moved, both "Biaya bank". The owners' book, theirs to read.
  'money.bankFees': {
    permission: MONEY_PERMISSION.recordAccountMoney,
    breakdowns: BANK_FEE_BREAKDOWNS,
    filters: [],
    run: bankFees,
  },
  // Uang masuk lain: money in that is not a customer's payment (scrap sold, cashback).
  'money.income': {
    permission: MONEY_PERMISSION.read,
    breakdowns: CATEGORY_BREAKDOWNS,
    filters: [],
    run: entrySum('cash_moved', 'income'),
  },
  'inventory.used': {
    permission: INVENTORY_PERMISSION.read,
    breakdowns: PART_BREAKDOWNS,
    filters: ['part'],
    run: partsUsed,
  },
  // Servisan still in the shop at the end of the last day.
  'repair.open': {
    permission: REPAIR_PERMISSION.read,
    breakdowns: OPEN_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    snapshot: true,
    run: ticketCount('open', sql<boolean>`TRUE`),
  },
  'inventory.stock': {
    permission: INVENTORY_PERMISSION.read,
    breakdowns: STOCK_BREAKDOWNS,
    filters: ['part'],
    snapshot: true,
    run: stockOnHand,
  },
  // Bills carry buy prices, so they need "Tagihan supplier" (owners by default).
  'purchasing.bought': {
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: BOUGHT_BREAKDOWNS,
    filters: ['supplier', 'part'],
    run: bought,
  },
  // Parts to order at the end of the last day, as Barang's "Perlu dipesan" view.
  'inventory.low': {
    permission: INVENTORY_PERMISSION.read,
    breakdowns: STOCK_BREAKDOWNS,
    filters: ['part'],
    snapshot: true,
    run: lowParts,
  },
  // Parts on the shelf that nothing happened to for 90 days, at the end of the last day.
  'inventory.slow': {
    permission: INVENTORY_PERMISSION.read,
    breakdowns: STOCK_BREAKDOWNS,
    filters: ['part'],
    snapshot: true,
    run: slowParts,
  },
  // Servisan still unfinished in the shop past their store's late limit (Pengaturan › Batas waktu).
  'repair.late': {
    permission: REPAIR_PERMISSION.read,
    breakdowns: LATE_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    snapshot: true,
    run: lateWork,
  },
  // Cash in the drawers by their books at the end of the last day, for who does not count it blind.
  'money.cash': {
    permission: SEES_DRAWER,
    breakdowns: CASH_BREAKDOWNS,
    filters: [],
    snapshot: true,
    run: cashInDrawers,
  },
  // Still owed to suppliers, and the part of it past its due date. Bills carry buy prices.
  'purchasing.owed': {
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: OWED_BREAKDOWNS,
    filters: ['supplier'],
    snapshot: true,
    run: owedToSuppliers(false),
  },
  'purchasing.overdue': {
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: OWED_BREAKDOWNS,
    filters: ['supplier'],
    snapshot: true,
    run: owedToSuppliers(true),
  },
  // What customers still owe (Bayar nanti, bon), the business's own stores left out.
  'money.owed': {
    permission: MONEY_PERMISSION.read,
    breakdowns: ['total', 'store'],
    filters: [],
    snapshot: true,
    run: owedByCustomers,
  },
  // Laba rugi: it shows what parts cost, so it needs "Lihat harga beli" (owners by default).
  'money.profit': {
    permission: INVENTORY_PERMISSION.readCost,
    breakdowns: PROFIT_BREAKDOWNS,
    filters: [],
    ownTotal: true,
    run: profit,
  },
  // What each store still owes the Gudangs at harga kirim: a buy price to the store.
  'purchasing.gudangOwed': {
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: ['total', 'store'],
    filters: [],
    snapshot: true,
    run: owedToGudangs,
  },
  'inventory.owedToGudang': {
    permission: INVENTORY_PERMISSION.transfer,
    breakdowns: ['total', 'store'],
    filters: [],
    snapshot: true,
    run: owedToTheGudang,
  },
  'inventory.unpriced': {
    permission: INVENTORY_PERMISSION.readCost,
    breakdowns: ['total', 'store', 'item'],
    filters: [],
    run: unpricedParts,
  },
};

/** Which breakdowns a measure takes, for the planner and the screens. */
export function measureBreakdowns(measure: AiMeasure): readonly AiBreakdown[] {
  return MEASURES[measure].breakdowns;
}

/** The read permission a measure's figures need, in each store they cover. */
export function measurePermission(measure: AiMeasure): string {
  return MEASURES[measure].permission;
}

/** Which filters a measure takes, for the planner. */
export function measureFilters(measure: AiMeasure): readonly AiFilter[] {
  return MEASURES[measure].filters;
}

/**
 * One measure's rows for stores already checked by the caller (Laporan checks each column's
 * permission store by store), keyed as `by` asks, unlabelled.
 */
export function measureRows(
  db: TenantDb,
  measure: AiMeasure,
  args: Omit<MeasureArgs, 'filter'>,
): Promise<readonly RawRow[]> {
  if (args.storeIds.length === 0) return Promise.resolve([]);
  return MEASURES[measure].run(db, { ...args, filter: {} });
}

/** Whether a measure counts what stood at the end of its last day. */
export function measureIsSnapshot(measure: AiMeasure): boolean {
  return MEASURES[measure].snapshot === true;
}

/** A store day's first instant, epoch ms. */
export function dayStart(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d) - STORE_OFFSET_MS;
}

/** Whether a person may read a measure in any store at all: without one, its 0 would be no figure. */
export const mayCount = async (
  query: MeasureReq,
  readable: (permission: string) => Promise<readonly string[]>,
): Promise<boolean> => (await readable(MEASURES[query.measure].permission)).length > 0;

/**
 * Runs one measure for one person: the stores asked must each be ones where they may read it, and
 * with none asked, every such store is taken. Names come from the directory the person can see.
 */
export async function runMeasure(
  db: TenantDb,
  query: MeasureReq,
  readable: (permission: string) => Promise<readonly string[]>,
  now: number = Date.now(),
): Promise<MeasureRes> {
  const def = MEASURES[query.measure];
  if (!def.breakdowns.includes(query.by)) throw new ApiError('VALIDATION_FAILED');
  const filter = query.filter ?? {};
  if (
    (Object.keys(filter) as AiFilter[]).some(
      (name) => filter[name] !== undefined && !def.filters.includes(name),
    )
  ) {
    throw new ApiError('VALIDATION_FAILED');
  }
  // What stood at one moment is read at the end of the last day, whatever the first.
  const from = def.snapshot === true ? query.to : query.from;
  const fromMs = dayStart(from);
  const beforeMs = dayStart(query.to) + DAY_MS;
  if (Number.isNaN(fromMs) || Number.isNaN(beforeMs) || beforeMs <= fromMs) {
    throw new ApiError('VALIDATION_FAILED');
  }
  if ((beforeMs - fromMs) / DAY_MS > AI_MEASURE_MAX_DAYS) throw new ApiError('VALIDATION_FAILED');

  const allowed = new Set(await readable(def.permission));
  const asked = query.storeIds ?? [...allowed];
  if (asked.some((id) => !allowed.has(id))) throw new ApiError('PERMISSION_DENIED');
  // A figure of a module a kind of store does not keep (servisan at a Gudang) leaves those stores out.
  const places = PLACES_BY_MODULE.get(def.permission.split('.')[0] ?? '');
  const storeIds =
    places === undefined || asked.length === 0
      ? asked
      : (
          await db
            .selectFrom('stores')
            .select('id')
            .where('id', 'in', [...asked])
            .where('kind', 'in', [...places])
            .execute()
        ).map((row) => row.id);

  const count = async (by: AiBreakdown): Promise<readonly RawRow[]> =>
    storeIds.length === 0
      ? []
      : def.run(db, { storeIds, fromMs, beforeMs, by, filter, readable, now });
  const raw = await count(query.by);
  const whole =
    def.ownTotal === true && query.by === 'store' && storeIds.length > 1
      ? await count('total')
      : raw;
  // Store ids are uuids: with none to read, nothing is asked.
  const stores =
    storeIds.length === 0
      ? []
      : await db
          .selectFrom('stores')
          .select(['id', 'name'])
          .where('id', 'in', [...storeIds])
          .orderBy('name')
          .execute();
  const labels = await labelsOf(db, query.measure, query.by, raw, stores);
  const sorted = raw
    .map((row) => ({
      key: row.key,
      label: row.label ?? labels.get(row.key) ?? row.key,
      value: row.value,
    }))
    .sort((a, b) =>
      query.by === 'day'
        ? a.key.localeCompare(b.key)
        : query.by === 'line'
          ? PROFIT_LINES.indexOf(a.key as ProfitLine) - PROFIT_LINES.indexOf(b.key as ProfitLine)
          : b.value - a.value || a.label.localeCompare(b.label),
    );
  return {
    measure: query.measure,
    unit: AI_MEASURE_UNITS[query.measure],
    from,
    to: query.to,
    by: query.by,
    stores: stores.map((store) => ({ id: store.id, name: store.name })),
    ...(query.storeIds === undefined ? {} : { scoped: true }),
    ...(query.filter === undefined ? {} : { filter: query.filter }),
    ...(def.snapshot === true ? { snapshot: true } : {}),
    rows: foldTail(query.by, sorted),
    total: whole.reduce((sum, row) => sum + row.value, 0),
  };
}

/** The most rows a breakdown by part or brand lists; the rest are added into one last row. */
export const MEASURE_ROWS_MAX = 10;
/** What the rest row counts, by breakdown. */
const REST_NOUN: Partial<Record<AiBreakdown, string>> = {
  item: 'sparepart',
  brand: 'merek',
  supplier: 'supplier',
};

/**
 * A long tail (a hundred parts in a month) kept short: the largest rows, then "12 sparepart lain"
 * holding the rest, so a card stays readable and the answer's model reads a small result.
 */
function foldTail(
  by: AiBreakdown,
  rows: readonly { key: string; label: string; value: number }[],
): MeasureRes['rows'] {
  const noun = REST_NOUN[by];
  if (noun === undefined || rows.length <= MEASURE_ROWS_MAX) return [...rows];
  const kept = rows.slice(0, MEASURE_ROWS_MAX - 1);
  const rest = rows.slice(MEASURE_ROWS_MAX - 1);
  return [
    ...kept,
    {
      key: AI_REST_ROW_KEY,
      label: `${String(rest.length)} ${noun} lain`,
      folded: rest.length,
      value: rest.reduce((sum, row) => sum + row.value, 0),
    },
  ];
}

/** What each row is called: a store's or a technician's name, a day as it is, or "Total". */
async function labelsOf(
  db: TenantDb,
  measure: AiMeasure,
  by: AiBreakdown,
  rows: readonly RawRow[],
  stores: readonly { id: string; name: string }[],
): Promise<ReadonlyMap<string, string>> {
  switch (by) {
    case 'total':
      return new Map([['', 'Total']]);
    case 'day':
      return new Map();
    case 'store':
      return new Map(stores.map((store) => [store.id, store.name]));
    case 'technician': {
      const ids = rows.map((row) => row.key).filter((key) => key !== '');
      const users =
        ids.length === 0
          ? []
          : await db.selectFrom('users').select(['id', 'name']).where('id', 'in', ids).execute();
      return new Map([['', 'Tanpa teknisi'], ...users.map((u) => [u.id, u.name] as const)]);
    }
    case 'brand':
      return new Map([['', 'Tanpa merek']]);
    // A drawer's row is named as it is counted.
    case 'account':
      return new Map();
    case 'line':
      return new Map(PROFIT_LINES.map((line) => [line, MONEY_ID_CATALOG.profitLine[line]]));
    case 'category':
      return categoryLabels(db, measure === 'money.income' ? 'income' : 'expense');
    case 'item': {
      const ids = rows.map((row) => row.key).filter((key) => key !== '');
      const items =
        ids.length === 0
          ? []
          : await db
              .selectFrom('inventoryItems')
              .select(['id', 'name'])
              .where('id', 'in', ids)
              .execute();
      return new Map(items.map((item) => [item.id, item.name] as const));
    }
    case 'supplier': {
      const ids = rows.map((row) => row.key).filter((key) => key !== '');
      const suppliers =
        ids.length === 0
          ? []
          : await db
              .selectFrom('purchasingSuppliers')
              .select(['id', 'name'])
              .where('id', 'in', ids)
              .execute();
      return new Map(suppliers.map((supplier) => [supplier.id, supplier.name] as const));
    }
  }
}

/**
 * A category's name as the business keeps it: the owner's typed name, else the built-in's
 * Indonesian name; a record filed under none reads as "Lainnya", as Kas shows it.
 */
/** The business's store-cost categories, as the Kas form offers them (not "Lainnya"). */
export async function costCategories(
  db: TenantDb,
): Promise<{ readonly id: string; readonly name: string }[]> {
  const labels = await categoryLabels(db, 'expense');
  return [...labels].flatMap(([id, name]) => (id === '' ? [] : [{ id, name }]));
}

export async function categoryLabels(
  db: TenantDb,
  kind: CategoryKind,
): Promise<ReadonlyMap<string, string>> {
  const saved = await db
    .selectFrom('moneyCategories')
    .select('itemsJson')
    .where('kind', '=', kind)
    .executeTakeFirst();
  const items = categoryList(
    kind,
    saved === undefined ? null : (JSON.parse(saved.itemsJson) as MoneyCategory[]),
  );
  return new Map([
    ['', MONEY_ID_CATALOG.category.other],
    ...items.map(
      (item) =>
        [
          item.id,
          item.name ??
            (MONEY_ID_CATALOG.category as Record<string, string | undefined>)[item.id] ??
            item.id,
        ] as const,
    ),
  ]);
}
