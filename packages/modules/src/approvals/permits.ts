// Permits: an approval of a kind that makes no decision when approved (kinds.ts, no `handler`), so
// the owning module's rules read it when the counter uses it later. Read the same way on the device
// and the server, inside the op's own store.
import type { Kysely } from 'kysely';

import type { ApprovalsDatabase } from './schema.js';

/**
 * The most an approved permit of `kind` on `targetId` allows, or null when none was approved for
 * the record as it stands now (`basis`, the kind's basis read now): a permit lapses once its
 * record moves on.
 */
export async function approvedPermit(
  db: Kysely<never>,
  at: {
    readonly tenantId: string;
    readonly storeId: string;
    readonly kind: string;
    readonly targetId: string;
    readonly basis: string;
  },
): Promise<number | null> {
  const rows = await (db as unknown as Kysely<ApprovalsDatabase>)
    .selectFrom('approvalRequests')
    .select('amount')
    .where('tenantId', '=', at.tenantId)
    .where('storeId', '=', at.storeId)
    .where('kind', '=', at.kind)
    .where('targetId', '=', at.targetId)
    .where('basis', '=', at.basis)
    .where('status', '=', 'approved')
    .execute();
  return rows.length === 0 ? null : Math.max(...rows.map((row) => Number(row.amount)));
}

/**
 * What each approved permit of `kind` on `targetId` was asked for (its command input), counting only
 * the permits `requestedBy` asked for: an owner approves a person, not whoever holds the record next.
 */
export async function approvedPermitInputs(
  db: Kysely<never>,
  at: {
    readonly tenantId: string;
    readonly storeId: string;
    readonly kind: string;
    readonly targetId: string;
    readonly requestedBy: string;
  },
): Promise<readonly unknown[]> {
  const rows = await (db as unknown as Kysely<ApprovalsDatabase>)
    .selectFrom('approvalRequests')
    .select('inputJson')
    .where('tenantId', '=', at.tenantId)
    .where('storeId', '=', at.storeId)
    .where('kind', '=', at.kind)
    .where('targetId', '=', at.targetId)
    .where('requestedBy', '=', at.requestedBy)
    .where('status', '=', 'approved')
    .execute();
  return rows.map((row) => JSON.parse(row.inputJson) as unknown);
}
