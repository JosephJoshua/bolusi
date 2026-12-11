// A change made in time by its phone's clock that reached the server after its deadline: a sale
// return, a sale's warranty claim or a servisan's warranty claim taken while the store's internet
// was down. Each is judged by when it was made, so it stands; the server flags it for the owner,
// who sees both times and how long the phone had been offline (a phone set back to beat a deadline
// shows a late arrival from a phone that had just synced). Shared by every such server check.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

/** The op log's receipt time, as the server keeps it. */
export interface ReceivedDatabase {
  readonly operations: { readonly id: string; readonly receivedAt: string | number | bigint };
}

/** Whether `op`, made by its deadline (null: none), reached the server after it. */
export async function arrivedAfter(
  db: Kysely<ReceivedDatabase>,
  op: SignedOperation,
  deadline: number | null,
): Promise<boolean> {
  if (deadline === null || op.timestamp > deadline) return false;
  const row = await db
    .selectFrom('operations')
    .select('receivedAt')
    .where('id', '=', op.id)
    .executeTakeFirst();
  return row !== undefined && Number(row.receivedAt) > deadline;
}
