// The servisan a store kept before Bolusi (table `old_repairs`): written once by
// `import-old-repairs`, and read as history by the weekly check, the warning of fewer servisan and
// Tanya AI. Whoever reads them says which stores the person may read; nothing here checks it.
import type { TenantDb } from '@bolusi/db-server';
import { REPAIR_OP } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { factsOf, type Facts } from '../unusual/facts.js';
import { wordsIn } from '../ai/catalog.js';

import type { OldRepair } from './file.js';

const AT_ONCE = 1_000;
/** The most prices read for comparing, the newest first. */
const PRICES_MAX = 8_000;

/** The one kind of change the old servisan are like: a servisan taken in. */
export const OLD_REPAIRS_ARE = REPAIR_OP.ticketOpened;

/** Puts a store's old servisan in place of any it had; none takes them all away. */
export async function replaceOldRepairs(
  db: TenantDb,
  { tenantId, storeId }: { readonly tenantId: string; readonly storeId: string },
  repairs: readonly OldRepair[],
): Promise<void> {
  await db.deleteFrom('oldRepairs').where('storeId', '=', storeId).execute();
  for (let from = 0; from < repairs.length; from += AT_ONCE) {
    await db
      .insertInto('oldRepairs')
      .values(
        repairs.slice(from, from + AT_ONCE).map(({ parts, repairTypes, ...one }) => ({
          ...one,
          tenantId,
          storeId,
          parts: JSON.stringify(parts),
          repairTypes: repairTypes === null ? null : [...repairTypes],
        })),
      )
      .execute();
  }
}

/**
 * Old servisan that count toward what is usual: not the ones entered twice, and only of a store that
 * has started on Bolusi, since until then it records nothing here and would look silent.
 */
const counted = (db: TenantDb, start: number, end: number) =>
  db
    .selectFrom('oldRepairs as o')
    .where('o.enteredTwice', '=', false)
    .where('o.enteredAt', '>=', String(start))
    .where('o.enteredAt', '<', String(end))
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('repairTickets as t')
          .select(sql`1`.as('one'))
          .whereRef('t.storeId', '=', 'o.storeId'),
      ),
    );

/** How many each store took in, by whole stretches of `stepMs` from `start`: 0 is the first. */
export async function oldCounts(
  db: TenantDb,
  { start, end, stepMs }: { readonly start: number; readonly end: number; readonly stepMs: number },
): Promise<{ storeId: string; step: number; count: number }[]> {
  const rows = await counted(db, start, end)
    .select([
      'o.storeId',
      sql<number>`((o.entered_at - ${start}::bigint) / ${stepMs}::bigint)::int`.as('step'),
      (eb) => eb.fn.countAll().as('count'),
    ])
    .groupBy(['o.storeId', 'step'])
    .execute();
  return rows.map((row) => ({ ...row, count: Number(row.count) }));
}

/** What was charged for a phone and work Bolusi knows, said as the intake of a servisan says it. */
export async function oldPrices(db: TenantDb, start: number, end: number): Promise<Facts[]> {
  const rows = await counted(db, start, end)
    .select(['o.storeId', 'o.number', 'o.enteredAt', 'o.brand', 'o.model', 'o.repairTypes'])
    .select('o.price')
    .where('o.status', '=', 'done')
    .where('o.price', '>', '0')
    .where('o.model', 'is not', null)
    .where('o.repairTypes', 'is not', null)
    .orderBy('o.enteredAt', 'desc')
    .limit(PRICES_MAX)
    .execute();
  return rows.map((row) => {
    const at = Number(row.enteredAt);
    const id = `old:${row.storeId}:${row.number}`;
    return factsOf({
      id,
      entityId: id,
      type: OLD_REPAIRS_ARE,
      at,
      receivedAt: at,
      storeId: row.storeId,
      userId: null,
      payload: {
        device: { brand: row.brand, model: row.model },
        repairTypes: row.repairTypes!.map((item) => ({ item })),
        quoteLines: [{ amount: Number(row.price) }],
      },
      before: [],
    });
  });
}

/** Old servisan holding every word (number, customer, phone number or phone), the newest first. */
export async function findOldRepairs(
  db: TenantDb,
  where: {
    readonly storeIds: readonly string[];
    readonly words: string;
    readonly over?: { readonly fromMs: number; readonly beforeMs: number };
    readonly most: number;
  },
) {
  if (where.storeIds.length === 0 || where.words.trim() === '') return { rows: [], found: 0 };
  let query = db
    .selectFrom('oldRepairs as o')
    .innerJoin('stores as s', 's.id', 'o.storeId')
    .select(['o.storeId', 's.name as storeName', 'o.number', 'o.customerName', 'o.device'])
    .select(['o.repair', 'o.condition', 'o.note', 'o.status', 'o.enteredTwice', 'o.technician'])
    .select(['o.price', 'o.downPayment', 'o.enteredAt', 'o.returnedAt'])
    .select(sql<string>`COUNT(*) OVER ()`.as('found'))
    .where('o.storeId', 'in', [...where.storeIds])
    .where(
      wordsIn(
        sql`concat_ws(' ', o.number, o.customer_name, o.phone, o.device, o.brand, o.model)`,
        where.words,
      ),
    );
  if (where.over !== undefined) {
    query = query
      .where('o.enteredAt', '>=', String(where.over.fromMs))
      .where('o.enteredAt', '<', String(where.over.beforeMs));
  }
  const rows = await query
    // The nota with that very number before those that only hold it.
    .orderBy(sql`o.number = ${where.words.trim()}`, 'desc')
    .orderBy('o.enteredAt', 'desc')
    .limit(where.most)
    .execute();
  return { rows, found: Number(rows[0]?.found ?? 0) };
}
