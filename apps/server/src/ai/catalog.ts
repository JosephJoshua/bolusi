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
  AI_REST_ROW_KEY,
  type MeasureReq,
  type MeasureRes,
  STORE_UTC_OFFSET_MS,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import {
  INVENTORY_PERMISSION,
  MINIMUM_COVER_DAYS,
  MINIMUM_USE_DAYS,
  onTheWay,
} from '@bolusi/modules/inventory';
import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  MONEY_PERMISSION,
  PROFIT_LINES,
  SYSTEM_ACCOUNT,
  categoryList,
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
  allocate,
  consignmentBalance,
  type BillToPay,
} from '@bolusi/modules/purchasing';
import { consignmentOwed } from '@bolusi/modules/inventory';
import { DEFAULT_LATE_DAYS, LATE_OUTCOMES, REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { ALL_MODULES } from '@bolusi/modules';
import type { StoreKind } from '@bolusi/schemas';
import { sql, type RawBuilder } from 'kysely';

import { ApiError } from '../errors.js';
import { linesWithPayInCosts } from '../reports/profit.js';
import { storeProfits } from './profit.js';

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
  readonly unit: MeasureRes['unit'];
  /** The read permission the figures need, in each store they cover. */
  readonly permission: string;
  readonly breakdowns: readonly AiBreakdown[];
  /** What it can be narrowed to; any other filter is refused rather than ignored. */
  readonly filters: readonly AiFilter[];
  /** What stood at the end of the last day (stock on hand), not what happened over the days. */
  readonly snapshot?: true;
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

/** Every filter given, as conditions on a servisan `t`. */
function ticketFilter(filter: AiFilters): RawBuilder<boolean>[] {
  return [
    filter.brand === undefined ? null : wordsIn(sql.ref('t.device_brand'), filter.brand),
    filter.model === undefined ? null : wordsIn(sql.ref('t.device_model'), filter.model),
    filter.technician === undefined
      ? null
      : namedIn(sql.ref('t.technician_id'), 'users', filter.technician),
  ].filter((condition) => condition !== null);
}

/** The store day an epoch-ms column falls on, as `YYYY-MM-DD`. */
function dayOf(column: RawBuilder<unknown>): RawBuilder<string> {
  return sql<string>`to_char(to_timestamp((${column} + ${STORE_OFFSET_MS}) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
}

/** The breakdown key of a row: '' for the total. */
function keyOf(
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
 * Servisan counted by the moment named by `at`, among those `where` keeps; `open` counts those
 * still in the shop at the end of the last day (taken in, neither handed back nor cancelled yet).
 */
function ticketCount(
  at: 'created_at' | 'returned_at' | 'cancelled_at' | 'open',
  where: RawBuilder<boolean>,
) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const atColumn = sql.ref(`t.${at === 'open' ? 'created_at' : at}`);
    const key = keyOf(args.by, {
      store: sql.ref('t.store_id'),
      at: atColumn,
      technician: sql.ref('t.technician_id'),
      brand: sql.ref('t.device_brand'),
    });
    const before = args.beforeMs;
    const window =
      at === 'open'
        ? sql<boolean>`t.created_at < ${before}
            AND (t.returned_at IS NULL OR t.returned_at >= ${before})
            AND (t.cancelled_at IS NULL OR t.cancelled_at >= ${before})`
        : sql<boolean>`${atColumn} >= ${args.fromMs} AND ${atColumn} < ${before}`;
    let query = db
      .selectFrom('repairTickets as t')
      .select([
        key.as('key'),
        sql<string>`COUNT(*)`.as('value'),
        // The spelling most of the brand's servisan were written with names its row.
        sql<string>`mode() WITHIN GROUP (ORDER BY btrim(t.device_brand))`.as('label'),
      ])
      .where('t.storeId', 'in', [...args.storeIds])
      .where(window)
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

/** A payment or refund that moved real money, not a customer's Titipan (`customer_deposits`). */
export const NOT_THROUGH_DEPOSITS = sql<boolean>`e.account IS DISTINCT FROM ${SYSTEM_ACCOUNT.customerDeposits}`;

function entrySum(kind: 'payment_received' | 'refund_paid' | 'cash_moved', subKind?: CategoryKind) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const key = keyOf(args.by, {
      store: sql.ref('e.store_id'),
      at: sql.ref('e.created_at'),
      category: sql.ref('e.category'),
    });
    let query = db
      .selectFrom('moneyEntries as e')
      .select([key.as('key'), sql<string>`COALESCE(SUM(e.amount), 0)`.as('value')])
      .where('e.storeId', 'in', [...args.storeIds])
      .where('e.kind', '=', kind)
      .where('e.voidedAt', 'is', null)
      .where('e.createdAt', '>=', String(args.fromMs))
      .where('e.createdAt', '<', String(args.beforeMs));
    if (subKind !== undefined) query = query.where('e.subKind', '=', subKind);
    // Paid from, or given back to, a customer's Titipan: that money came in when it was left with
    // the store and has not gone out, as Kas counts it (modules money/kas.ts `moneyIn`).
    if (kind !== 'cash_moved') query = query.where(NOT_THROUGH_DEPOSITS);
    if (kind === 'cash_moved') {
      // A cost or other income through a bank, QRIS or EDC account is the owners' own business, as
      // Kas keeps it: where the person may not record one, only the drawers' moves count.
      const owners = await args.readable(MONEY_PERMISSION.recordAccountMoney);
      const drawers = db
        .selectFrom('moneyAccounts')
        .select(sql<string>`${PAYMENT_ACCOUNT_REF_PREFIX} || id`.as('ref'))
        .where('kind', '=', DRAWER_KIND);
      query = query.where((eb) =>
        eb.or([
          ...(owners.length > 0 ? [eb('e.storeId', 'in', [...owners])] : []),
          eb('e.drawer', 'is', null),
          eb('e.drawer', '=', CASH_ACCOUNT),
          eb('e.drawer', 'in', drawers),
        ]),
      );
    }
    const rows = await query.groupBy(sql`1`).execute();
    return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
  };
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
    .where('m.storeId', 'in', [...args.storeIds])
    .where('m.kind', 'in', ['taken', 'put_back'])
    .where('m.useKind', 'is not', null)
    .where('m.at', '>=', String(args.fromMs))
    .where('m.at', '<', String(args.beforeMs))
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

/**
 * Parts running low at the end of the last day, or now when that is today: usable stock below the
 * store's minimum, the owner's number else a week of the last 30 days' use, as Barang's "Hampir
 * habis" view reads it. A part with no minimum never runs low; an archived part or Jasa is not
 * counted. Stock is the latest count plus what moved after it (inventory queries `stockByPart`), and
 * read now, what is on its way on a Kiriman counts as in, as Barang shows it; Barang keeps no past
 * Kiriman, so an earlier day is read without them.
 */
async function lowParts(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const at = Math.min(args.beforeMs, args.now);
  const since = at - MINIMUM_USE_DAYS * DAY_MS;
  const stores = sql.join(args.storeIds.map((id) => sql`${id}::uuid`));
  const key = keyOf(args.by, {
    store: sql.ref('p.store_id'),
    at: sql`NULL`,
    item: sql.ref('p.item_id'),
  });
  const part =
    args.filter.part === undefined
      ? sql<boolean>`TRUE`
      : namedIn(sql.ref('p.item_id'), 'inventory_items', args.filter.part);
  const { rows } = await sql<{
    key: string;
    tenant: string;
    store: string;
    item: string;
    stock: string;
    minimum: string;
  }>`
    WITH marked AS (
      SELECT m.store_id, m.item_id, m.kind, m.place, m.from_place, m.qty, m.counted, m.at,
        COUNT(CASE WHEN m.kind = 'counted' AND m.place = 'stock' THEN 1 END) OVER (
          PARTITION BY m.store_id, m.item_id ORDER BY m.at, m.id
          ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS later
      FROM inventory_movements m
      WHERE m.store_id IN (${stores}) AND m.at < ${at}::bigint
    ), moved AS (
      SELECT store_id, item_id,
        COALESCE(MAX(CASE WHEN later = 0 AND kind = 'counted' AND place = 'stock'
          THEN counted END), 0)
        + COALESCE(SUM(CASE WHEN later = 0 AND kind <> 'counted'
          THEN (CASE WHEN place = 'stock' THEN qty ELSE 0 END)
            - (CASE WHEN from_place = 'stock' THEN qty ELSE 0 END)
          ELSE 0 END), 0) AS on_hand,
        -SUM(CASE WHEN kind IN ('taken', 'put_back', 'sold') AND place = 'stock'
          AND at >= ${since}::bigint THEN qty ELSE 0 END) AS used
      FROM marked
      GROUP BY store_id, item_id
    ), set_minimums AS (
      SELECT n.store_id, n.item_id, n.minimum FROM inventory_minimums n
      WHERE n.store_id IN (${stores})
    ), p AS (
      SELECT COALESCE(s.store_id, n.store_id) AS store_id,
        COALESCE(s.item_id, n.item_id) AS item_id,
        COALESCE(s.on_hand, 0) AS on_hand,
        COALESCE(n.minimum, CASE WHEN COALESCE(s.used, 0) > 0
          THEN (s.used * ${MINIMUM_COVER_DAYS}::bigint + ${MINIMUM_USE_DAYS - 1}::bigint)
            / ${MINIMUM_USE_DAYS}::bigint
          ELSE 0 END) AS minimum
      FROM moved s FULL JOIN set_minimums n ON n.store_id = s.store_id AND n.item_id = s.item_id
    )
    SELECT ${key} AS key, i.tenant_id AS tenant, p.store_id AS store, p.item_id AS item,
      p.on_hand AS stock, p.minimum AS minimum
    FROM p JOIN inventory_items i ON i.id = p.item_id
    WHERE i.archived = 0 AND p.minimum > 0 AND p.on_hand < p.minimum AND ${part}
      AND COALESCE((SELECT c.service FROM inventory_categories c WHERE c.id = i.category_id), 0) = 0`.execute(
    db,
  );
  const coming = new Map<string, ReadonlyMap<string, number>>();
  if (at === args.now) {
    for (const row of rows) {
      if (coming.has(row.store)) continue;
      const qctx = { db, tenantId: row.tenant, storeId: row.store };
      coming.set(row.store, await onTheWay(qctx as never));
    }
  }
  const counts = new Map<string, number>();
  for (const row of rows) {
    const stock = Number(row.stock) + (coming.get(row.store)?.get(row.item) ?? 0);
    if (stock < Number(row.minimum)) counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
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
    .where('t.outcome', 'in', [...LATE_OUTCOMES])
    .where('t.location', '=', 'in_store')
    .where('t.returnedAt', 'is', null)
    .where('t.cancelledAt', 'is', null)
    .where(
      sql<boolean>`t.created_at < ${at}::bigint - COALESCE(l.days, ${DEFAULT_LATE_DAYS})::bigint * ${DAY_MS}::bigint`,
    );
  for (const condition of ticketFilter(args.filter)) query = query.where(condition);
  const rows = await query.groupBy(sql`1`).execute();
  return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
}

/**
 * Cash in the stores' drawers at the end of the last day, by each drawer's book. Only drawers:
 * Bolusi never sees a bank's fees or the owner's own transfers, so a bank, QRIS or EDC account has
 * no balance it could state. A drawer kept to some roles counts only where the person manages
 * accounts, as Kas shows it only to them.
 */
async function cashInDrawers(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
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
  const rows = await db
    .selectFrom('moneyLines as l')
    .select([
      'l.storeId',
      'l.account',
      sql<string>`COALESCE(SUM(l.debit - l.credit), 0)`.as('value'),
    ])
    .where('l.storeId', 'in', [...args.storeIds])
    .where('l.account', 'in', refs)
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
  const supplier =
    supplierWords === undefined
      ? sql<boolean>`TRUE`
      : namedIn(sql.ref('supplier_id'), 'purchasing_suppliers', supplierWords);
  const billRows = await db
    .selectFrom('purchasingBills as b')
    .leftJoin('purchasingBillLines as l', 'l.billId', 'b.id')
    .select([
      'b.id',
      'b.storeId',
      'b.supplierId',
      'b.billNumber',
      'b.billedOn',
      'b.dueOn',
      'b.charges',
      sql<string>`COALESCE(SUM(l.qty * l.unit_price), 0)`.as('parts'),
    ])
    .where('b.storeId', 'in', [...storeIds])
    .where('b.status', '=', 'open')
    .where('b.billedOn', '<', String(beforeMs))
    .where(sql<boolean>`${supplier}`.$castTo<boolean>())
    .groupBy([
      'b.id',
      'b.storeId',
      'b.supplierId',
      'b.billNumber',
      'b.billedOn',
      'b.dueOn',
      'b.charges',
    ])
    .execute();
  const paid = async (table: 'purchasingPayments' | 'purchasingCredits') => {
    let query = db
      .selectFrom(table)
      .select([
        'storeId',
        'supplierId',
        'billId',
        sql<string>`COALESCE(SUM(amount), 0)`.as('amount'),
      ])
      .where('storeId', 'in', [...storeIds])
      .where('createdAt', '<', String(beforeMs))
      .where(supplier);
    if (table === 'purchasingPayments') {
      query = query.where('voidedAt', 'is', null).where('consignment', '=', 0);
    }
    // A credit note voided by then no longer lowers what was owed.
    else {
      query = query.where((eb) =>
        eb.or([eb('voidedAt', 'is', null), eb('voidedAt', '>=', String(beforeMs))]),
      );
    }
    return query.groupBy(['storeId', 'supplierId', 'billId']).execute();
  };
  // Money paid for Titip jual pays no bill: it is taken off what Titip jual owes below.
  const titipPaid = await db
    .selectFrom('purchasingPayments')
    .select(['storeId', 'supplierId', sql<string>`COALESCE(SUM(amount), 0)`.as('amount')])
    .where('storeId', 'in', [...storeIds])
    .where('createdAt', '<', String(beforeMs))
    .where('voidedAt', 'is', null)
    .where('consignment', '=', 1)
    .where(supplier)
    .groupBy(['storeId', 'supplierId'])
    .execute();
  const payments = [...(await paid('purchasingPayments')), ...(await paid('purchasingCredits'))];
  const tenant = await db
    .selectFrom('stores')
    .select('tenantId')
    .where('id', '=', storeIds[0]!)
    .executeTakeFirst();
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
    // Titip jual: what the pieces gone by then come to, less the money paid for it, stands beside
    // the bills (modules purchasing payments/balances.ts), at the cost Laba rugi counted them.
    const titipOwed =
      tenant === undefined
        ? new Map<string, number>()
        : await consignmentOwed(
            db as never,
            { tenantId: tenant.tenantId, storeId },
            { supplierIds: named, beforeMs },
          );
    const bills: (BillToPay & { readonly storeId: string })[] = billRows
      .filter((row) => row.storeId === storeId)
      .map((row) => ({
        id: row.id,
        storeId,
        supplierId: row.supplierId,
        billNumber: row.billNumber,
        billedOn: Number(row.billedOn),
        dueOn: row.dueOn === null ? null : Number(row.dueOn),
        total: Number(row.charges) + Number(row.parts),
      }));
    const { paid: settled, credit: left } = allocate(
      bills,
      payments
        .filter((row) => row.storeId === storeId)
        .map((row) => ({
          supplierId: row.supplierId,
          billId: row.billId,
          amount: Number(row.amount),
        })),
    );
    const titipPaidHere = titipPaid.filter((row) => row.storeId === storeId);
    const titipSuppliers = new Set([
      ...titipOwed.keys(),
      ...titipPaidHere.map((row) => row.supplierId),
    ]);
    for (const supplierId of titipSuppliers) {
      const paidFor = titipPaidHere
        .filter((row) => row.supplierId === supplierId)
        .reduce((sum, row) => sum + Number(row.amount), 0);
      const { owed, ahead } = consignmentBalance(titipOwed.get(supplierId) ?? 0, paidFor);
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
    for (const amount of left.values()) credit += amount;
    for (const bill of bills) {
      const owed = bill.total - (settled.get(bill.id) ?? 0);
      if (owed <= 0) continue;
      standing.push({
        id: bill.id,
        billNumber: bill.billNumber,
        storeId,
        supplierId: bill.supplierId,
        billedOn: bill.billedOn,
        dueOn: bill.dueOn,
        owed,
      });
    }
  }
  return { standing, credit };
}

/**
 * What the stores owed their suppliers at the end of the last day (`standingBills`); `overdue`
 * keeps only bills whose due date had passed before that day.
 */
function owedToSuppliers(overdue: boolean) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const dueBefore = args.beforeMs - DAY_MS;
    const sums = new Map<string, number>();
    for (const bill of await standingBills(
      db,
      args.storeIds,
      args.beforeMs,
      args.filter.supplier,
    )) {
      if (overdue && (bill.dueOn === null || bill.dueOn >= dueBefore)) continue;
      const key =
        args.by === 'store' ? bill.storeId : args.by === 'supplier' ? bill.supplierId : '';
      sums.set(key, (sums.get(key) ?? 0) + bill.owed);
    }
    return [...sums].map(([key, value]) => ({ key, value }));
  };
}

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
async function gudangIdsOf(db: TenantDb): Promise<readonly string[]> {
  return (
    await db
      .selectFrom('stores')
      .select('id')
      .where('kind', 'in', ['warehouse', 'warehouse_only'])
      .execute()
  ).map((row) => row.id);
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
  args: {
    readonly debtors: readonly string[] | null;
    readonly gudangs: readonly string[];
    readonly beforeMs: number;
    readonly side: 'owed' | 'ahead' | 'net';
  },
): Promise<ReadonlyMap<string, number>> {
  if (args.gudangs.length === 0 || args.debtors?.length === 0) return new Map();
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
      'a.storeId',
      't.storeId as gudangId',
      sql<string>`COALESCE(SUM(m.qty * c.unit_cost), 0)`.as('amount'),
    ])
    .where('a.voidedAt', 'is', null)
    .where('a.at', '<', String(args.beforeMs))
    .where('t.storeId', 'in', [...args.gudangs])
    .groupBy(['a.storeId', 't.storeId']);
  let paid = db
    .selectFrom('purchasingGudangPayments')
    .select(['storeId', 'gudangId', sql<string>`COALESCE(SUM(amount), 0)`.as('amount')])
    .where('gudangId', 'in', [...args.gudangs])
    .where('voidedAt', 'is', null)
    .where('createdAt', '<', String(args.beforeMs))
    .groupBy(['storeId', 'gudangId']);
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
      't.storeId',
      't.toStoreId as gudangId',
      'm.itemId',
      sql<string>`SUM(-m.qty)`.as('pieces'),
      sql<string>`SUM(-m.qty * c.unit_cost)`.as('amount'),
    ])
    .where('t.sentAt', '<', String(args.beforeMs))
    .where('t.toStoreId', 'in', [...args.gudangs])
    .groupBy(['t.id', 't.storeId', 't.toStoreId', 'm.itemId']);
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
  const accounts = new Map<string, { storeId: string; owed: number }>();
  const add = (storeId: string, gudangId: string, value: number) => {
    const key = `${storeId} ${gudangId}`;
    const account = accounts.get(key) ?? { storeId, owed: 0 };
    account.owed += value;
    accounts.set(key, account);
  };
  for (const row of await came.execute()) add(row.storeId, row.gudangId, Number(row.amount));
  for (const row of await paid.execute()) add(row.storeId, row.gudangId, -Number(row.amount));
  for (const row of backRows) {
    const pieces = Number(row.pieces);
    const value = Number(row.amount);
    const credited = Math.min(pieces, taken.get(`${row.transferId} ${row.itemId}`) ?? 0);
    if (pieces <= 0 || credited <= 0) continue;
    add(
      row.storeId,
      row.gudangId,
      -(credited === pieces ? value : Math.round((value * credited) / pieces)),
    );
  }
  const owed = new Map<string, number>();
  for (const { storeId, owed: value } of accounts.values()) {
    if (args.side === 'owed' && value <= 0) continue;
    if (args.side === 'ahead' && value >= 0) continue;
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
      total(new Map([...toOurs].filter(([debtor]) => !storeIds.includes(debtor)))) + total(ahead),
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

/** Each store's Laba rugi over the days (profit.ts), by store, by line, or in one figure. */
async function profit(db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> {
  const profits = await storeProfits(db, args.storeIds, args);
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
  const profits = await storeProfits(db, args.storeIds, args);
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
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('created_at', sql<boolean>`TRUE`),
  },
  // Servisan handed back to the customer after a repair (a cancelled one handed back is not).
  'repair.returned': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('returned_at', sql<boolean>`t.cancelled_at IS NULL`),
  },
  'repair.cancelled': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    run: ticketCount('cancelled_at', sql<boolean>`TRUE`),
  },
  // What customers paid, by every method, payments cancelled since left out.
  'money.payments': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: MONEY_BREAKDOWNS,
    filters: [],
    run: entrySum('payment_received'),
  },
  'money.refunds': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: MONEY_BREAKDOWNS,
    filters: [],
    run: entrySum('refund_paid'),
  },
  // Biaya toko: what the stores spent from Kas on running costs, by the category it was filed under.
  'money.costs': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: CATEGORY_BREAKDOWNS,
    filters: [],
    run: entrySum('cash_moved', 'expense'),
  },
  // Uang masuk lain: money in that is not a customer's payment (scrap sold, cashback).
  'money.income': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: CATEGORY_BREAKDOWNS,
    filters: [],
    run: entrySum('cash_moved', 'income'),
  },
  'inventory.used': {
    unit: 'count',
    permission: INVENTORY_PERMISSION.read,
    breakdowns: PART_BREAKDOWNS,
    filters: ['part'],
    run: partsUsed,
  },
  // Servisan still in the shop at the end of the last day: taken in, not handed back or cancelled.
  'repair.open': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: OPEN_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    snapshot: true,
    run: ticketCount('open', sql<boolean>`TRUE`),
  },
  'inventory.stock': {
    unit: 'count',
    permission: INVENTORY_PERMISSION.read,
    breakdowns: STOCK_BREAKDOWNS,
    filters: ['part'],
    snapshot: true,
    run: stockOnHand,
  },
  // Bills carry buy prices, so they need "Tagihan supplier" (owners by default).
  'purchasing.bought': {
    unit: 'rupiah',
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: BOUGHT_BREAKDOWNS,
    filters: ['supplier', 'part'],
    run: bought,
  },
  // Parts below their minimum stock at the end of the last day, as Barang's "Hampir habis" view.
  'inventory.low': {
    unit: 'count',
    permission: INVENTORY_PERMISSION.read,
    breakdowns: STOCK_BREAKDOWNS,
    filters: ['part'],
    snapshot: true,
    run: lowParts,
  },
  // Servisan still unfinished in the shop past their store's late limit (Pengaturan › Batas waktu).
  'repair.late': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: LATE_BREAKDOWNS,
    filters: REPAIR_FILTERS,
    snapshot: true,
    run: lateWork,
  },
  // Cash in the drawers by their books at the end of the last day. A Manajer reads it in their stores.
  'money.cash': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: CASH_BREAKDOWNS,
    filters: [],
    snapshot: true,
    run: cashInDrawers,
  },
  // Still owed to suppliers, and the part of it past its due date. Bills carry buy prices.
  'purchasing.owed': {
    unit: 'rupiah',
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: OWED_BREAKDOWNS,
    filters: ['supplier'],
    snapshot: true,
    run: owedToSuppliers(false),
  },
  'purchasing.overdue': {
    unit: 'rupiah',
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: OWED_BREAKDOWNS,
    filters: ['supplier'],
    snapshot: true,
    run: owedToSuppliers(true),
  },
  // Laba rugi: it shows what parts cost, so it needs "Lihat harga beli" (owners by default).
  'money.profit': {
    unit: 'rupiah',
    permission: INVENTORY_PERMISSION.readCost,
    breakdowns: PROFIT_BREAKDOWNS,
    filters: [],
    run: profit,
  },
  // What each store still owes the Gudangs at harga kirim: a buy price to the store.
  'purchasing.gudangOwed': {
    unit: 'rupiah',
    permission: PURCHASING_PERMISSION.bills,
    breakdowns: ['total', 'store'],
    filters: [],
    snapshot: true,
    run: owedToGudangs,
  },
  'inventory.owedToGudang': {
    unit: 'rupiah',
    permission: INVENTORY_PERMISSION.transfer,
    breakdowns: ['total', 'store'],
    filters: [],
    snapshot: true,
    run: owedToTheGudang,
  },
  'inventory.unpriced': {
    unit: 'count',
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

  const raw =
    storeIds.length === 0
      ? []
      : await def.run(db, { storeIds, fromMs, beforeMs, by: query.by, filter, readable, now });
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
    unit: def.unit,
    from,
    to: query.to,
    by: query.by,
    stores: stores.map((store) => ({ id: store.id, name: store.name })),
    ...(query.storeIds === undefined ? {} : { scoped: true }),
    ...(query.filter === undefined ? {} : { filter: query.filter }),
    ...(def.snapshot === true ? { snapshot: true } : {}),
    rows: foldTail(query.by, sorted),
    total: raw.reduce((sum, row) => sum + row.value, 0),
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
): { key: string; label: string; value: number }[] {
  const noun = REST_NOUN[by];
  if (noun === undefined || rows.length <= MEASURE_ROWS_MAX) return [...rows];
  const kept = rows.slice(0, MEASURE_ROWS_MAX - 1);
  const rest = rows.slice(MEASURE_ROWS_MAX - 1);
  return [
    ...kept,
    {
      key: AI_REST_ROW_KEY,
      label: `${String(rest.length)} ${noun} lain`,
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
      return new Map([['', 'Belum ada teknisi'], ...users.map((u) => [u.id, u.name] as const)]);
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

async function categoryLabels(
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
