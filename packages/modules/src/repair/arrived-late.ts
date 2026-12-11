// A servisan's warranty claim made before the warranty ended by the phone's clock that reached the
// server after (shared/arrived-late.ts): it stands, and the server flags it for the owner.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { arrivedAfter, type ReceivedDatabase } from '../shared/arrived-late.js';
import { REPAIR_OP } from './constants.js';
import { warrantyUntil, type RecordedRepairType } from './intake-options.js';
import type { RepairDatabase } from './schema.js';

/** When the warranty a claim names ended: the servisan it claims on, from its pickup. */
export async function claimWarrantyEnd(
  db: Kysely<RepairDatabase>,
  tenantId: string,
  claimOf: string,
): Promise<number | null> {
  const original = await db
    .selectFrom('repairTickets')
    .select(['returnedAt', 'repairTypesJson'])
    .where('id', '=', claimOf)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  if (original === undefined || original.returnedAt === null) return null;
  return warrantyUntil(
    JSON.parse(original.repairTypesJson) as RecordedRepairType[],
    Number(original.returnedAt),
  );
}

/** A warranty claim opened before the warranty ended that reached the server after. */
export async function claimArrivedLate(
  db: Kysely<RepairDatabase & ReceivedDatabase>,
  op: SignedOperation,
): Promise<boolean> {
  if (op.type !== REPAIR_OP.ticketOpened) return false;
  const claimOf = (op.payload as { readonly claimOf?: string | null }).claimOf ?? null;
  if (claimOf === null) return false;
  return arrivedAfter(
    db as unknown as Kysely<ReceivedDatabase>,
    op,
    await claimWarrantyEnd(db as unknown as Kysely<RepairDatabase>, op.tenantId, claimOf),
  );
}
