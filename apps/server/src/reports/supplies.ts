// Laporan › Servisan › Lem dan alat servis: what each technician took from stock for work
// (inventory shop-work.ts) and bought with the store's cash, for the owner to look over, since
// nobody is asked first. The two together are the Laba rugi line of the same name.
import type { ReportColumnId, ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { SHOP_WORK_USE_KIND } from '@bolusi/modules/inventory';
import { SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { sql } from 'kysely';

import { costedMovements } from '../ai/profit.js';
import { tableOf, type Period } from './tables.js';

/** The row of cash whose taker is not on record: a cost the bank's own file listed. */
const NONE = 'none';

/** One take, put-back or purchase, under the technician it counts for. */
export interface SupplyRecord {
  readonly id: string;
  readonly technicianId: string | null;
  readonly storeId: string;
  readonly at: number;
  /** Null for a purchase. */
  readonly itemId: string | null;
  /** What was bought, in the words of whoever recorded it; null for stock. */
  readonly reason: string | null;
  /** Pieces that left stock; below zero for those put back; null for a purchase. */
  readonly pieces: number | null;
  /** What it cost; below zero for what came back; null while the part has no buy price. */
  readonly cost: number | null;
}

/** What left stock for work in the days, each at the worth it moved, as Laba rugi counts it. */
export async function suppliesFromStock(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<SupplyRecord[]> {
  const moved = await costedMovements(
    db,
    storeIds,
    period,
    ['taken', 'put_back'],
    SHOP_WORK_USE_KIND,
  );
  if (moved.length === 0) return [];
  // A put-back counts for whoever took the piece, also when an owner put it back.
  const takes = new Map(
    (
      await db
        .selectFrom('inventoryMovements')
        .select(['id', 'userId'])
        .where('id', 'in', [...new Set(moved.flatMap((one) => one.useId ?? []))])
        .execute()
    ).map((row) => [row.id, row.userId] as const),
  );
  return moved.map((one) => ({
    id: one.id,
    technicianId: one.useId === null ? null : (takes.get(one.useId) ?? null),
    storeId: one.storeId,
    at: one.at,
    itemId: one.itemId,
    reason: null,
    pieces: -one.qty,
    cost: one.value === null ? null : -one.value,
  }));
}

/** What was bought with the store's money in the days; one taken back leaves nothing. */
export async function suppliesBought(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<SupplyRecord[]> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as e', 'e.id', 'l.entryId')
    .select([
      'e.id',
      'e.storeId',
      'e.takenBy',
      'e.reason',
      sql<string>`MAX(l.at)`.as('at'),
      sql<string>`SUM(l.debit) - SUM(l.credit)`.as('cost'),
    ])
    .where('l.storeId', 'in', [...storeIds])
    .where('l.account', '=', SYSTEM_ACCOUNT.repairSupplies)
    .where('l.at', '>=', String(period.fromMs))
    .where('l.at', '<', String(period.beforeMs))
    .groupBy(['e.id', 'e.storeId', 'e.takenBy', 'e.reason'])
    .having(sql<boolean>`SUM(l.debit) <> SUM(l.credit)`)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    technicianId: row.takenBy,
    storeId: row.storeId,
    at: Number(row.at),
    itemId: null,
    reason: row.reason ?? '',
    pieces: null,
    cost: Number(row.cost),
  }));
}

const COLUMNS = ['amount', 'fromStock', 'bought'] as const satisfies readonly ReportColumnId[];
type Sums = Record<(typeof COLUMNS)[number], number | null>;

async function suppliesBy(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<Map<string, Sums>> {
  const out = new Map<string, Sums>();
  const add = (column: 'fromStock' | 'bought', records: readonly SupplyRecord[]) => {
    for (const { technicianId, cost } of records) {
      const key = technicianId ?? NONE;
      const sums = out.get(key) ?? { fromStock: 0, bought: 0, amount: 0 };
      // A part with no buy price yet leaves what it adds up to unknown, never short.
      const plus = (sum: number | null) => (sum === null || cost === null ? null : sum + cost);
      out.set(key, { ...sums, [column]: plus(sums[column]), amount: plus(sums.amount) });
    }
  };
  add('fromStock', await suppliesFromStock(db, storeIds, period));
  add('bought', await suppliesBought(db, storeIds, period));
  return out;
}

/** The table, or none for days nobody took or bought any. */
export async function suppliesTable(
  db: TenantDb,
  storeIds: readonly string[],
  periods: { readonly now: Period; readonly before: Period },
): Promise<ReportTable[]> {
  const now = await suppliesBy(db, storeIds, periods.now);
  if (now.size === 0) return [];
  const before = await suppliesBy(db, storeIds, periods.before);
  const ids = [...now.keys()].filter((key) => key !== NONE);
  const names = new Map(
    ids.length === 0
      ? []
      : (await db.selectFrom('users').select(['id', 'name']).where('id', 'in', ids).execute()).map(
          (user) => [user.id, user.name] as const,
        ),
  );
  const rows = [...now]
    .sort(
      ([a, x], [b, y]) =>
        Number(a === NONE) - Number(b === NONE) ||
        (y.amount ?? Infinity) - (x.amount ?? Infinity) ||
        (names.get(a) ?? '').localeCompare(names.get(b) ?? ''),
    )
    .map(([key]) =>
      key === NONE
        ? { key, label: key, term: 'noTechnician' as const }
        : { key, label: names.get(key) ?? '' },
    );
  const cells = (sums: Map<string, Sums>, id: (typeof COLUMNS)[number]) =>
    new Map([...sums].map(([key, one]) => [key, one[id]] as const));
  return [
    tableOf({
      id: 'repairSupplies',
      label: { id: 'technician', unit: 'text', compares: false },
      rows,
      total: rows.length > 1,
      columns: COLUMNS.map((id) => ({
        column: { id, unit: 'rupiah', compares: true },
        now: cells(now, id),
        before: cells(before, id),
      })),
    }),
  ];
}
