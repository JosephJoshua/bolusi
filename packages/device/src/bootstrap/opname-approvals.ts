// Where an opname's approval stands with the server, for the opname's own page: still waiting to be
// judged, or refused. The refusal took the approval back here, so only the op log still has it.
import type { ClientDatabase } from '@bolusi/db-client';
import { INVENTORY_OP, type OpnameApproval } from '@bolusi/modules/inventory';
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

/**
 * Each opname's latest approval that the server has not accepted, by opname id. A refusal shows
 * only to the person who approved, until they mark it checked or send the opname on again, as in
 * `readEntitySyncStatuses`.
 */
export async function readOpnameApprovals(
  db: Kysely<ClientDatabase>,
  opnameIds: readonly string[],
  viewerId: string,
): Promise<Readonly<Record<string, OpnameApproval>>> {
  if (opnameIds.length === 0) return {};
  const rows = await db
    .selectFrom('operations')
    .select([
      'entityId',
      'type',
      'syncStatus',
      'userId',
      'rejectionCode',
      'rejectionReason',
      'rejectionHandledAt',
    ])
    .where('type', 'in', [
      INVENTORY_OP.opnameApproved,
      INVENTORY_OP.opnameSubmitted,
      INVENTORY_OP.opnameRecountAsked,
      INVENTORY_OP.opnameRejected,
    ])
    .where('entityId', 'in', opnameIds)
    .orderBy('timestampMs', 'asc')
    .orderBy('seq', 'asc')
    .execute();
  const out: Record<string, OpnameApproval> = {};
  for (const row of rows) {
    // Whatever came after an approval makes it old news.
    delete out[row.entityId];
    if (row.type !== INVENTORY_OP.opnameApproved) continue;
    if (row.syncStatus === 'local') out[row.entityId] = { state: 'waiting' };
    else if (
      row.syncStatus === 'rejected' &&
      row.userId === viewerId &&
      row.rejectionHandledAt === null &&
      row.rejectionReason !== HELD_FOR_OWNER_REASON
    ) {
      out[row.entityId] = {
        state: 'refused',
        code: row.rejectionCode ?? '',
        reason: row.rejectionReason,
      };
    }
  }
  return out;
}
