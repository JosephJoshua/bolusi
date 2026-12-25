// Numbers this device gave to a servisan, sale or quote the server then refused. The record leaves
// the projection, but its slip may be in a customer's hand, so the number is not given out again.
import { sql, type Kysely } from 'kysely';

/** The op log, reached by narrow cast: module schemas do not declare it. */
interface OpLog {
  readonly operations: {
    readonly type: string;
    readonly signedCoreJcs: string;
    readonly syncStatus: string;
  };
}

/**
 * The highest counter among refused records numbered `<prefix><counter>`; 0 when there is none.
 * `types` are the ops that give a record its number, in their payload's `field`.
 */
export async function highestRefusedCounter(
  db: unknown,
  types: readonly string[],
  field: string,
  prefix: string,
): Promise<number> {
  const rows = await (db as Pick<Kysely<OpLog>, 'selectFrom'>)
    .selectFrom('operations')
    .select('signedCoreJcs')
    // Written out, not bound: only so does SQLite use the index of refused ops alone.
    .where('syncStatus', '=', sql.lit('rejected'))
    .where('type', 'in', [...types])
    // A text the device cleared after sending says nothing.
    .where('signedCoreJcs', '!=', '')
    .execute();
  const counters = rows.map((row) => {
    const { payload } = JSON.parse(row.signedCoreJcs) as { payload: Record<string, unknown> };
    const number = payload[field];
    if (typeof number !== 'string' || !number.startsWith(prefix)) return 0;
    const counter = number.slice(prefix.length);
    // Well-formed ones only, as the highest among the standing records is read.
    return /^\d{4,9}$/.test(counter) ? Number(counter) : 0;
  });
  return Math.max(0, ...counters);
}
