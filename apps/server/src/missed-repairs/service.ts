// What the main owner reads about servisan staff did not record (product-scope.md, "Servisan staff
// did not record"): customers' reports beside the servisan they may be, phones Cek HP found without
// a slip, and stores with far fewer servisan than usual. Nothing here is an op or a projection a
// device pulls, but for the phones a device itself noted.
import type { TenantDb } from '@bolusi/db-server';
import {
  addStoreDays,
  storeDayBounds,
  storeDayOf,
  type CustomerReport,
  type FewerServisan,
  type LikelyServisan,
  type MissedRepairItem,
  type MissedRepairs,
  type MissedRepairVerdict,
  type ReportWhen,
} from '@bolusi/schemas';
import { sql } from 'kysely';

import { storesBehind } from '../ai/overview.js';
import { oldCounts } from '../old-repairs/store.js';
import { USUAL_WEEKS, wellBelowUsual } from './fewer.js';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** Answered ones stay listed this long. */
const ANSWERED_MS = 60 * DAY_MS;
/** The most listed at once, waiting ones first. */
const MAX_ITEMS = 200;

/** How many days before the report its phone may have been taken in, a day of slack included. */
const BROUGHT_DAYS: Record<ReportWhen, number> = {
  today: 1,
  yesterday: 2,
  thisWeek: 8,
  longer: 60,
};
/** A servisan recorded only after the report still counts as one that may be it. */
const RECORDED_LATE_MS = 2 * DAY_MS;
/** How far back a servisan with the same number is looked for. */
const SAME_NUMBER_MS = 180 * DAY_MS;
const MAX_LIKELY = 8;

const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');

/** Servisan that may be the one reported: the same number first, then the likest phone, then the latest. */
async function likelyServisan(
  db: TenantDb,
  report: {
    readonly storeId: string;
    readonly at: number;
    readonly phone: string;
    readonly device: string;
    readonly when: ReportWhen;
  },
): Promise<LikelyServisan[]> {
  const from = storeDayBounds(report.at).start - BROUGHT_DAYS[report.when] * DAY_MS;
  const rows = await db
    .selectFrom('repairTickets as t')
    .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
    .select([
      't.id',
      't.ticketNumber',
      't.deviceBrand',
      't.deviceModel',
      't.createdAt',
      'c.name',
      'c.phone',
    ])
    .where('t.storeId', '=', report.storeId)
    .where('t.createdAt', '<=', String(report.at + RECORDED_LATE_MS))
    .where((eb) =>
      eb.or([
        eb('t.createdAt', '>=', String(from)),
        eb.and([
          eb('c.phone', '=', report.phone),
          eb('t.createdAt', '>=', String(report.at - SAME_NUMBER_MS)),
        ]),
      ]),
    )
    .execute();
  const reported = new Set(wordsOf(report.device));
  return rows
    .map((row) => {
      const device = [row.deviceBrand, row.deviceModel].filter((part) => part !== '').join(' ');
      return {
        alike: wordsOf(device).filter((word) => reported.has(word)).length,
        servisan: {
          id: row.id,
          number: row.ticketNumber,
          customer: row.name,
          device,
          createdAt: Number(row.createdAt),
          sameNumber: row.phone === report.phone,
        },
      };
    })
    .sort(
      (a, b) =>
        Number(b.servisan.sameNumber) - Number(a.servisan.sameNumber) ||
        b.alike - a.alike ||
        b.servisan.createdAt - a.servisan.createdAt,
    )
    .slice(0, MAX_LIKELY)
    .map(({ servisan }) => servisan);
}

async function readItems(db: TenantDb, now: number): Promise<MissedRepairItem[]> {
  const shown = String(now - ANSWERED_MS);
  const reports = await db
    .selectFrom('repairReports as r')
    .innerJoin('stores as s', 's.id', 'r.storeId')
    .leftJoin('repairMissedDecisions as d', 'd.itemId', 'r.id')
    .leftJoin('users as u', 'u.id', 'd.decidedBy')
    .select([
      'r.id',
      'r.storeId',
      's.name as storeName',
      'r.reportedAt as at',
      'r.phone',
      'r.device',
      'r.problem',
      'r.brought',
      'r.paid',
      sql<boolean>`r.photo IS NOT NULL`.as('hasPhoto'),
      'd.verdict',
      'd.decidedAt',
      'u.name as decidedByName',
    ])
    .where((eb) => eb.or([eb('d.itemId', 'is', null), eb('d.decidedAt', '>=', shown)]))
    .orderBy(sql`d.item_id IS NOT NULL`)
    .orderBy('r.reportedAt', 'desc')
    .limit(MAX_ITEMS)
    .execute();
  const phones = await db
    .selectFrom('repairUnlistedPhones as p')
    .innerJoin('stores as s', 's.id', 'p.storeId')
    .leftJoin('users as f', 'f.id', 'p.foundBy')
    .leftJoin('repairMissedDecisions as d', 'd.itemId', 'p.id')
    .leftJoin('users as u', 'u.id', 'd.decidedBy')
    .select([
      'p.id',
      'p.storeId',
      's.name as storeName',
      'p.foundAt as at',
      'p.what',
      'f.name as foundBy',
      sql<boolean>`p.media_id IS NOT NULL`.as('hasPhoto'),
      'd.verdict',
      'd.decidedAt',
      'u.name as decidedByName',
    ])
    .where((eb) => eb.or([eb('d.itemId', 'is', null), eb('d.decidedAt', '>=', shown)]))
    .orderBy(sql`d.item_id IS NOT NULL`)
    .orderBy('p.foundAt', 'desc')
    .limit(MAX_ITEMS)
    .execute();

  const common = (row: (typeof reports)[number] | (typeof phones)[number]) => ({
    id: row.id,
    storeId: row.storeId,
    storeName: row.storeName,
    at: Number(row.at),
    hasPhoto: row.hasPhoto,
    decision:
      row.verdict === null
        ? null
        : {
            verdict: row.verdict as MissedRepairVerdict,
            by: row.decidedByName,
            at: Number(row.decidedAt),
          },
  });
  const items: MissedRepairItem[] = phones.map((row) => ({
    ...common(row),
    kind: 'phone',
    what: row.what,
    foundBy: row.foundBy,
  }));
  for (const row of reports) {
    const when = row.brought as ReportWhen;
    const report: CustomerReport = {
      ...common(row),
      kind: 'report',
      phone: row.phone,
      device: row.device,
      problem: row.problem,
      when,
      paid: row.paid === null ? null : Number(row.paid),
      servisan: [],
    };
    items.push(
      report.decision === null ? { ...report, servisan: await likelyServisan(db, report) } : report,
    );
  }
  return items
    .sort((a, b) => Number(a.decision !== null) - Number(b.decision !== null) || b.at - a.at)
    .slice(0, MAX_ITEMS);
}

/** Open shops whose last 7 full days had far fewer servisan than usual, with no planned closure in them. */
async function readFewer(
  db: TenantDb,
  stores: ReadonlyMap<string, string>,
  now: number,
): Promise<FewerServisan[]> {
  if (stores.size === 0) return [];
  const end = storeDayBounds(now).start;
  const start = end - (USUAL_WEEKS + 1) * WEEK_MS;
  const rows = await db
    .selectFrom('repairTickets')
    .select([
      'storeId',
      sql<number>`((created_at - ${start}::bigint) / ${WEEK_MS}::bigint)::int`.as('week'),
      (eb) => eb.fn.countAll().as('count'),
    ])
    .where('storeId', 'in', [...stores.keys()])
    .where('createdAt', '>=', String(start))
    .where('createdAt', '<', String(end))
    .groupBy(['storeId', 'week'])
    .execute();
  const weeks = new Map<string, number[]>();
  for (const row of rows) {
    const of = weeks.get(row.storeId) ?? Array.from({ length: USUAL_WEEKS + 1 }, () => 0);
    of[row.week] = Number(row.count);
    weeks.set(row.storeId, of);
  }
  // A store new to Bolusi has its usual from the servisan of the system it used before.
  for (const { storeId, step, count } of await oldCounts(db, { start, end, stepMs: WEEK_MS })) {
    if (!stores.has(storeId)) continue;
    const of = weeks.get(storeId) ?? Array.from({ length: USUAL_WEEKS + 1 }, () => 0);
    of[step]! += count;
    weeks.set(storeId, of);
  }
  const today = storeDayOf(now);
  const closed = new Set(
    (
      await db
        .selectFrom('repairStoreClosures')
        .select('storeId')
        .where('voidedAt', 'is', null)
        .where('toDay', '>=', addStoreDays(today, -7))
        .where('fromDay', '<', today)
        .execute()
    ).map((row) => row.storeId),
  );
  const behind = new Map(
    (await storesBehind(db, stores, now, DAY_MS)).map((store) => [store.id, store.at]),
  );
  return [...weeks].flatMap(([storeId, of]) => {
    const count = of[USUAL_WEEKS]!;
    const usual = closed.has(storeId) ? null : wellBelowUsual(count, of.slice(0, USUAL_WEEKS));
    return usual === null
      ? []
      : [
          {
            storeId,
            storeName: stores.get(storeId)!,
            count,
            usual,
            behindSince: behind.get(storeId) ?? null,
          },
        ];
  });
}

export async function readMissedRepairs(db: TenantDb, now: number): Promise<MissedRepairs> {
  const shops = await db
    .selectFrom('stores as s')
    .leftJoin('repairStorePrintSettings as p', 'p.storeId', 's.id')
    .select(['s.id', 's.name', 'p.name as printedName', 'p.address'])
    .where('s.closedAt', 'is', null)
    .where('s.kind', '=', 'store')
    .orderBy('s.name')
    .execute();
  return {
    fewer: await readFewer(db, new Map(shops.map((shop) => [shop.id, shop.name])), now),
    items: await readItems(db, now),
    stores: shops.map((shop) => ({
      id: shop.id,
      name: shop.name,
      printedName: shop.printedName ?? shop.name,
      address: shop.address ?? '',
    })),
  };
}
