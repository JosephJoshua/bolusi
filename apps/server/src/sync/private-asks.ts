// Requests that tell something personal (someone's sakit and why): an approval kind that names a
// `read` permission. Someone's own phone or browser is not sent another person's, unless they may
// read it. A shared store device holds them like every request, since an owner may answer there, and
// its queries show them only to who may read them (modules approvals/queries.ts).
import type { TenantDb } from '@bolusi/db-server';
import { approvalKinds } from '@bolusi/modules';
import { APPROVAL_OP, APPROVAL_ENTITY } from '@bolusi/modules/approvals';
import { sql, type RawBuilder } from 'kysely';

const PRIVATE_KINDS: readonly { readonly id: string; readonly read: string }[] = Object.values(
  approvalKinds,
).flatMap(({ id, read }) => (read === undefined ? [] : [{ id, read }]));

/** The private kinds a reader of `reads` is not sent, but for the requests they made. */
export function withheldKinds(reads: ReadonlySet<string>): readonly string[] {
  return PRIVATE_KINDS.filter((kind) => !reads.has(kind.read)).map((kind) => kind.id);
}

/** The private kinds that come with one of `reads`. */
export function kindsReadWith(reads: readonly string[]): readonly string[] {
  return PRIVATE_KINDS.filter((kind) => reads.includes(kind.read)).map((kind) => kind.id);
}

/** Whether the pulled row is a request of one of `kinds` that `reader` did not make, or its answer. */
export function othersAsk(kinds: readonly string[], reader: string | null): RawBuilder<boolean> {
  return sql<boolean>`(operations.entity_type = ${APPROVAL_ENTITY} AND EXISTS (
    SELECT 1 FROM operations AS asked
    WHERE asked.tenant_id = operations.tenant_id
      AND asked.entity_type = operations.entity_type
      AND asked.entity_id = operations.entity_id
      AND asked.type = ${APPROVAL_OP.requested}
      AND asked.payload->>'kind' IN (${sql.join(kinds)})
      AND asked.user_id IS DISTINCT FROM ${reader}::uuid
  ))`;
}

/** Whether `userId` ever asked for something of `kinds`. */
export async function askedAny(
  db: TenantDb,
  userId: string,
  kinds: readonly string[],
): Promise<boolean> {
  const row = await db
    .selectFrom('operations')
    .select('id')
    .where('type', '=', APPROVAL_OP.requested)
    .where('userId', '=', userId)
    .where(sql<string>`payload->>'kind'`, 'in', [...kinds])
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}
