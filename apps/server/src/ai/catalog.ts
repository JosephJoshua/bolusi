// The business catalog (docs/ai.md): every figure the assistant states, and every saved chart,
// comes from one of these named measures, never from SQL a model wrote. Each measure says which
// read permission it needs; the figures cover only the stores where the person holds it, so an
// answer can never show what the person's own screens would not.
import {
  type AiBreakdown,
  type AiMeasure,
  AI_MEASURE_MAX_DAYS,
  type MeasureReq,
  type MeasureRes,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { sql, type RawBuilder } from 'kysely';

import { ApiError } from '../errors.js';

/** The stores' clock (WIT, UTC+9): a day is a store day. */
const STORE_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

/** One measure's rows before labels: the breakdown key and its value. */
interface RawRow {
  readonly key: string;
  readonly value: number;
}

interface MeasureArgs {
  readonly storeIds: readonly string[];
  /** Epoch ms, the first instant of `from`'s store day. */
  readonly fromMs: number;
  /** Epoch ms, the first instant after `to`'s store day. */
  readonly beforeMs: number;
  readonly by: AiBreakdown;
}

interface MeasureDef {
  readonly unit: MeasureRes['unit'];
  /** The read permission the figures need, in each store they cover. */
  readonly permission: string;
  readonly breakdowns: readonly AiBreakdown[];
  readonly run: (db: TenantDb, args: MeasureArgs) => Promise<readonly RawRow[]>;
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
  }
}

/** Servisan counted by the moment named by `at`, among those `where` keeps. */
function ticketCount(
  at: 'created_at' | 'returned_at' | 'cancelled_at',
  where: RawBuilder<boolean>,
) {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const atColumn = sql.ref(`t.${at}`);
    const key = keyOf(args.by, {
      store: sql.ref('t.store_id'),
      at: atColumn,
      technician: sql.ref('t.technician_id'),
    });
    const rows = await db
      .selectFrom('repairTickets as t')
      .select([key.as('key'), sql<string>`COUNT(*)`.as('value')])
      .where('t.storeId', 'in', [...args.storeIds])
      .where(sql<boolean>`${atColumn} >= ${args.fromMs} AND ${atColumn} < ${args.beforeMs}`)
      .where(where)
      .groupBy(sql`1`)
      .execute();
    return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
  };
}

/** Money entries of one kind added up, voided ones left out. */
function entrySum(kind: 'payment_received' | 'refund_paid') {
  return async (db: TenantDb, args: MeasureArgs): Promise<readonly RawRow[]> => {
    const key = keyOf(args.by, { store: sql.ref('e.store_id'), at: sql.ref('e.created_at') });
    const rows = await db
      .selectFrom('moneyEntries as e')
      .select([key.as('key'), sql<string>`COALESCE(SUM(e.amount), 0)`.as('value')])
      .where('e.storeId', 'in', [...args.storeIds])
      .where('e.kind', '=', kind)
      .where('e.voidedAt', 'is', null)
      .where('e.createdAt', '>=', String(args.fromMs))
      .where('e.createdAt', '<', String(args.beforeMs))
      .groupBy(sql`1`)
      .execute();
    return rows.map((row) => ({ key: row.key, value: Number(row.value) }));
  };
}

const REPAIR_BREAKDOWNS = ['total', 'store', 'day', 'technician'] as const;
const MONEY_BREAKDOWNS = ['total', 'store', 'day'] as const;

export const MEASURES: Readonly<Record<AiMeasure, MeasureDef>> = {
  // Servisan taken in.
  'repair.received': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    run: ticketCount('created_at', sql<boolean>`TRUE`),
  },
  // Servisan handed back to the customer after a repair (a cancelled one handed back is not).
  'repair.returned': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    run: ticketCount('returned_at', sql<boolean>`t.cancelled_at IS NULL`),
  },
  'repair.cancelled': {
    unit: 'count',
    permission: REPAIR_PERMISSION.read,
    breakdowns: REPAIR_BREAKDOWNS,
    run: ticketCount('cancelled_at', sql<boolean>`TRUE`),
  },
  // What customers paid, by every method, payments cancelled since left out.
  'money.payments': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: MONEY_BREAKDOWNS,
    run: entrySum('payment_received'),
  },
  'money.refunds': {
    unit: 'rupiah',
    permission: MONEY_PERMISSION.read,
    breakdowns: MONEY_BREAKDOWNS,
    run: entrySum('refund_paid'),
  },
};

/** A store day's first instant, epoch ms. */
function dayStart(day: string): number {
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
): Promise<MeasureRes> {
  const def = MEASURES[query.measure];
  if (!def.breakdowns.includes(query.by)) throw new ApiError('VALIDATION_FAILED');
  const fromMs = dayStart(query.from);
  const beforeMs = dayStart(query.to) + DAY_MS;
  if (Number.isNaN(fromMs) || Number.isNaN(beforeMs) || beforeMs <= fromMs) {
    throw new ApiError('VALIDATION_FAILED');
  }
  if ((beforeMs - fromMs) / DAY_MS > AI_MEASURE_MAX_DAYS) throw new ApiError('VALIDATION_FAILED');

  const allowed = new Set(await readable(def.permission));
  const storeIds = query.storeIds ?? [...allowed];
  if (storeIds.some((id) => !allowed.has(id))) throw new ApiError('PERMISSION_DENIED');

  const raw =
    storeIds.length === 0 ? [] : await def.run(db, { storeIds, fromMs, beforeMs, by: query.by });
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name'])
    .where('id', 'in', storeIds.length === 0 ? [''] : [...storeIds])
    .orderBy('name')
    .execute();
  const labels = await labelsOf(db, query.by, raw, stores);
  const rows = raw
    .map((row) => ({ key: row.key, label: labels.get(row.key) ?? row.key, value: row.value }))
    .sort((a, b) =>
      query.by === 'day'
        ? a.key.localeCompare(b.key)
        : b.value - a.value || a.label.localeCompare(b.label),
    );
  return {
    measure: query.measure,
    unit: def.unit,
    from: query.from,
    to: query.to,
    by: query.by,
    stores: stores.map((store) => ({ id: store.id, name: store.name })),
    rows,
    total: raw.reduce((sum, row) => sum + row.value, 0),
  };
}

/** What each row is called: a store's or a technician's name, a day as it is, or "Total". */
async function labelsOf(
  db: TenantDb,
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
  }
}
