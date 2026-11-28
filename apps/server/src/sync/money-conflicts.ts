// `money:changed_after_count` (Rule 2, 01 §8.2): a change to a drawer that reaches the server after
// a count of that drawer it predates. The count's expected cash is recomputed from the time of each
// line (money rules.ts `countExpected`), so such a change moves what a count already showed: a
// shortfall can vanish behind a cash out dated before it. Only the server knows which arrived
// first, so it flags the change for the owner as a significant conflict; it never refuses it,
// because a phone that was offline when it took a cash payment sends it late quite properly.
import { DRAWER_CHANGING_OPS, MONEY_CONFLICT_KEY, MONEY_OP } from '@bolusi/modules/money';
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';
import { sql } from 'kysely';

import type { InvariantCheck } from './conflict-detection.js';

/**
 * Whether a count of a drawer this op wrote to was accepted before it, yet made after it, and the
 * op's lines still move what that count expected: a cash move voided before it synced dates its
 * reversal back to the move, so the two net to nothing and the count stands.
 */
async function landedAfterALaterCount(db: TenantDb, op: SignedOperation): Promise<boolean> {
  const row = await db
    .selectFrom('moneyLines as l')
    .innerJoin('moneyEntries as c', (join) =>
      join
        .onRef('c.storeId', '=', 'l.storeId')
        .on('c.kind', '=', 'cash_counted')
        .on(sql<boolean>`COALESCE(c.drawer, 'cash') = l.account`),
    )
    .innerJoin('operations as co', (join) =>
      join.onRef('co.entityId', '=', 'c.id').on('co.type', '=', MONEY_OP.cashCounted),
    )
    .innerJoin('operations as me', (join) => join.on('me.id', '=', op.id))
    .select('c.id')
    // Its own lines and any void's, as the count reads them.
    .where('l.entryId', '=', op.entityId)
    .whereRef('c.createdAt', '>', 'l.at')
    .whereRef('co.serverSeq', '<', 'me.serverSeq')
    .groupBy('c.id')
    .having(sql<boolean>`SUM(l.debit - l.credit) <> 0`)
    .executeTakeFirst();
  return row !== undefined;
}

export const MONEY_CHANGED_AFTER_COUNT: InvariantCheck = {
  name: 'money:changed_after_count',
  appliesTo: DRAWER_CHANGING_OPS,
  conflictKey: MONEY_CONFLICT_KEY.beforeCount,
  severity: 'significant',
  fires: landedAfterALaterCount,
};
