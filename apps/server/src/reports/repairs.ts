// Laporan › Servisan: each technician's work over the days, and which repairs the stores did.
// - Selesai: servisan handed back after a repair; Batal: servisan cancelled (`repair.read`).
// - Pendapatan: what the ledger charged for the technician's servisan in the days, less what owners
//   took off, as Laba rugi counts it (`money.read`).
// - Modal and Laba: the parts the servisan took, at the store's moving average when they were taken,
//   as Laba rugi counts parts used (`inventory.read_cost`).
// - Servis di luar: what outside technicians and other stores asked, from the day the phone came back, less from Laba
//   here; Laba rugi counts it once paid, as a store cost. Left out where nothing was sent out.
// A servisan with no technician yet counts under "Tanpa teknisi".
import type { ReportColumn, ReportColumnId, ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION, PART_USE_KINDS } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION, PROFIT_ACCOUNTS } from '@bolusi/modules/money';
import { REPAIR_PERMISSION, recordedOption } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { costedMovements } from '../ai/profit.js';
import { suppliesTable } from './supplies.js';
import { permille, tableOf, type Counted, type Period, type ReportScope } from './tables.js';

const NONE = 'none';

/** The ledger accounts Laba rugi counts as servisan income. */
export const REPAIR_INCOME_ACCOUNTS = [...PROFIT_ACCOUNTS]
  .filter(([, line]) => line === 'revenue')
  .map(([account]) => account);

interface Work {
  returned: number;
  cancelled: number;
  revenue: number;
  /** Parts taken less parts put back, null once one of them has no cost yet. */
  parts: number | null;
  /** What outside technicians asked, null once one of them has no price yet. */
  outside: number | null;
  /** How many of them have no price yet. */
  unpriced: number;
}

function empty(): Work {
  return { returned: 0, cancelled: 0, revenue: 0, parts: 0, outside: 0, unpriced: 0 };
}

async function workBy(
  db: TenantDb,
  ids: {
    readonly repair: readonly string[];
    readonly money: readonly string[];
    readonly cost: readonly string[];
  },
  period: Period,
): Promise<Map<string, Work>> {
  const out = new Map<string, Work>();
  const at = (technicianId: string | null) => {
    const key = technicianId ?? NONE;
    const one = out.get(key) ?? empty();
    out.set(key, one);
    return one;
  };
  const from = String(period.fromMs);
  const before = String(period.beforeMs);
  if (ids.repair.length > 0) {
    const counts = await db
      .selectFrom('repairTickets')
      .select([
        'technicianId',
        sql<string>`COUNT(*) FILTER (WHERE returned_at >= ${from} AND returned_at < ${before} AND cancelled_at IS NULL)`.as(
          'returned',
        ),
        sql<string>`COUNT(*) FILTER (WHERE cancelled_at >= ${from} AND cancelled_at < ${before})`.as(
          'cancelled',
        ),
      ])
      .where('storeId', 'in', [...ids.repair])
      .where((eb) =>
        eb.or([
          eb.and([eb('returnedAt', '>=', from), eb('returnedAt', '<', before)]),
          eb.and([eb('cancelledAt', '>=', from), eb('cancelledAt', '<', before)]),
        ]),
      )
      .groupBy('technicianId')
      .execute();
    for (const row of counts) {
      const one = at(row.technicianId);
      one.returned += Number(row.returned);
      one.cancelled += Number(row.cancelled);
    }
  }
  if (ids.money.length > 0) {
    const charged = await db
      .selectFrom('moneyLines as m')
      .innerJoin('repairTickets as t', 't.id', 'm.documentId')
      .select(['t.technicianId', sql<string>`COALESCE(SUM(m.credit - m.debit), 0)`.as('revenue')])
      .where('m.storeId', 'in', [...ids.money])
      .where('m.account', 'in', REPAIR_INCOME_ACCOUNTS)
      .where('m.at', '>=', from)
      .where('m.at', '<', before)
      .groupBy('t.technicianId')
      .execute();
    for (const row of charged) at(row.technicianId).revenue += Number(row.revenue);
  }
  const used = await costedMovements(
    db,
    ids.cost,
    period,
    ['taken', 'put_back'],
    PART_USE_KINDS[0],
  );
  const ticketIds = [...new Set(used.map((one) => one.useId).filter((id) => id !== null))];
  const technicianOf =
    ticketIds.length === 0
      ? new Map<string, string | null>()
      : new Map(
          (
            await db
              .selectFrom('repairTickets')
              .select(['id', 'technicianId'])
              .where('id', 'in', ticketIds)
              .execute()
          ).map((ticket) => [ticket.id, ticket.technicianId] as const),
        );
  for (const one of used) {
    const work = at(one.useId === null ? null : (technicianOf.get(one.useId) ?? null));
    // Taken pieces move out (below zero): their cost is what the work used.
    work.parts = work.parts === null || one.value === null ? null : work.parts - one.value;
  }
  if (ids.cost.length > 0) {
    const outside = await db
      .selectFrom('repairOutsideJobs as j')
      .innerJoin('repairTickets as t', 't.id', 'j.ticketId')
      .select(['t.technicianId', 'j.price'])
      .where('j.storeId', 'in', [...ids.cost])
      .where('j.backAt', '>=', from)
      .where('j.backAt', '<', before)
      .execute();
    for (const job of outside) {
      const work = at(job.technicianId);
      if (job.price === null) work.unpriced += 1;
      work.outside =
        work.outside === null || job.price === null ? null : work.outside + Number(job.price);
    }
  }
  return out;
}

/** How many servisan handed back in the days took each repair type. */
async function typesBy(
  db: TenantDb,
  repairIds: readonly string[],
  period: Period,
): Promise<{ counts: Map<string, number>; labels: Map<string, string> }> {
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  if (repairIds.length === 0) return { counts, labels };
  const tickets = await db
    .selectFrom('repairTickets')
    .select(['repairTypesJson'])
    .where('storeId', 'in', [...repairIds])
    .where('returnedAt', '>=', String(period.fromMs))
    .where('returnedAt', '<', String(period.beforeMs))
    .where('cancelledAt', 'is', null)
    .execute();
  for (const ticket of tickets) {
    const types = JSON.parse(ticket.repairTypesJson) as unknown[];
    // A servisan doing one repair twice still did that repair once.
    const seen = new Set<string>();
    for (const type of types) {
      const { item, label } = recordedOption(type);
      if (label !== null) labels.set(item, label);
      if (seen.has(item)) continue;
      seen.add(item);
      counts.set(item, (counts.get(item) ?? 0) + 1);
    }
  }
  return { counts, labels };
}

/** Servisan: per technician, per repair type, then the glue and tools each technician used. */
export async function repairsReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const repairSet = await scope.readable(REPAIR_PERMISSION.read);
  const moneySet = await scope.readable(MONEY_PERMISSION.read);
  const costSet = await scope.readable(INVENTORY_PERMISSION.readCost);
  const ids = {
    repair: scope.storeIds.filter((id) => repairSet.has(id)),
    money: scope.storeIds.filter((id) => repairSet.has(id) && moneySet.has(id)),
    // Profit is income less parts: both are read, or neither.
    cost: scope.storeIds.filter((id) => repairSet.has(id) && moneySet.has(id) && costSet.has(id)),
  };
  if (ids.repair.length === 0) return [];
  const now = await workBy(db, ids, scope.now);
  const before = await workBy(db, ids, scope.before);

  const technicianIds = [...now.keys()].filter((key) => key !== NONE);
  const names =
    technicianIds.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db
              .selectFrom('users')
              .select(['id', 'name'])
              .where('id', 'in', technicianIds)
              .execute()
          ).map((user) => [user.id, user.name] as const),
        );
  const rows = [...now.entries()]
    .filter(
      ([, work]) =>
        work.returned + work.cancelled !== 0 ||
        work.revenue !== 0 ||
        work.parts !== 0 ||
        work.outside !== 0,
    )
    .sort(
      ([a, x], [b, y]) =>
        Number(a === NONE) - Number(b === NONE) ||
        y.returned - x.returned ||
        y.revenue - x.revenue ||
        (names.get(a) ?? '').localeCompare(names.get(b) ?? ''),
    )
    .map(([key]) =>
      key === NONE
        ? { key, label: key, term: 'noTechnician' as const }
        : { key, label: names.get(key) ?? '' },
    );
  const cell = (sums: Map<string, Work>, pick: (work: Work) => number | null) =>
    new Map([...sums].map(([key, work]) => [key, pick(work)] as const));
  const column = (id: ReportColumnId, unit: ReportColumn['unit']): ReportColumn => ({
    id,
    unit,
    compares: true,
  });
  const profitOf = (work: Work) =>
    work.parts === null || work.outside === null ? null : work.revenue - work.parts - work.outside;
  // A total leaving out a servisan with something not priced yet would not add up: none.
  const known = (sums: Map<string, Work>, pick: (work: Work) => number | null) =>
    [...sums.values()].reduce<number | null>((sum, work) => {
      const value = pick(work);
      return sum === null || value === null ? null : sum + value;
    }, 0);
  const revenueKnown = (work: Work) => (profitOf(work) === null ? null : work.revenue);
  // Most stores repair everything themselves: the column is there only for days that need it.
  const sentOut = [...now.values(), ...before.values()].some((work) => work.outside !== 0);
  const columns: Counted[] = [
    {
      column: column('returned', 'count'),
      now: cell(now, (work) => work.returned),
      before: cell(before, (work) => work.returned),
    },
  ];
  if (ids.money.length > 0) {
    columns.push({
      column: column('income', 'rupiah'),
      now: cell(now, (work) => work.revenue),
      before: cell(before, (work) => work.revenue),
    });
  }
  if (ids.cost.length > 0) {
    const marginTotal = (sums: Map<string, Work>) =>
      permille(known(sums, profitOf), known(sums, revenueKnown));
    columns.push(
      {
        column: column('cost', 'rupiah'),
        now: cell(now, (work) => work.parts),
        before: cell(before, (work) => work.parts),
        total: known(now, (work) => work.parts),
        totalBefore: known(before, (work) => work.parts),
      },
      ...(sentOut
        ? [
            {
              column: column('outside', 'rupiah'),
              now: cell(now, (work) => work.outside),
              before: cell(before, (work) => work.outside),
              total: known(now, (work) => work.outside),
              totalBefore: known(before, (work) => work.outside),
            },
          ]
        : []),
      {
        column: column('profit', 'rupiah'),
        now: cell(now, profitOf),
        before: cell(before, profitOf),
        total: known(now, profitOf),
        totalBefore: known(before, profitOf),
      },
      {
        column: column('margin', 'permille'),
        now: cell(now, (work) => permille(profitOf(work), work.revenue)),
        before: cell(before, (work) => permille(profitOf(work), work.revenue)),
        total: marginTotal(now),
        totalBefore: marginTotal(before),
      },
    );
  }
  columns.push({
    column: column('cancelled', 'count'),
    now: cell(now, (work) => work.cancelled),
    before: cell(before, (work) => work.cancelled),
  });

  const typesNow = await typesBy(db, ids.repair, scope.now);
  const typesBefore = await typesBy(db, ids.repair, scope.before);
  const allReturned = rows.reduce((sum, row) => sum + (now.get(row.key)?.returned ?? 0), 0);
  const allBefore = [...before.values()].reduce((sum, work) => sum + work.returned, 0);
  const typeRows = [...typesNow.counts.entries()]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    // A built-in type recorded no name: the app names it in the reader's language.
    .map(([item]) => ({ key: item, label: typesNow.labels.get(item) ?? '' }));
  const shares = (counts: Map<string, number>, whole: number) =>
    new Map([...counts].map(([key, count]) => [key, permille(count, whole)] as const));

  const unpriced = [...now.values()].reduce((sum, work) => sum + work.unpriced, 0);
  const supplies = await suppliesTable(db, ids.cost, scope);
  return [
    {
      ...tableOf({
        id: 'technicians',
        label: { id: 'technician', unit: 'text', compares: false },
        rows,
        total: rows.length > 1,
        columns,
      }),
      ...(unpriced === 0 ? {} : { outsideUnpriced: unpriced }),
    },
    // A servisan may do several repairs, so the types add up to more than the servisan: no total.
    tableOf({
      id: 'repairTypes',
      label: { id: 'repairType', unit: 'text', compares: false },
      rows: typeRows,
      total: false,
      columns: [
        {
          column: column('returned', 'count'),
          now: typesNow.counts,
          before: typesBefore.counts,
        },
        {
          column: column('share', 'permille'),
          now: shares(typesNow.counts, allReturned),
          before: shares(typesBefore.counts, allBefore),
        },
      ],
    }),
    ...supplies,
  ];
}
