// Which records were saved from a form Tanya AI filled (docs/ai.md, "Drafted work"), for history to
// mark them. The mark is the op's own signed `agentInitiated` (core port.ts `CommandFrom`), so no
// module keeps a copy: any record whose ops include one saved from a draft reads as drafted.
import { sql, type Kysely } from 'kysely';

/** The op log, reached by narrow cast: module schemas do not declare it. */
interface OpLog {
  readonly operations: { readonly entityId: string; readonly agentInitiated: number | boolean };
}

/** The ids among `ids` with an op saved from a Tanya AI draft. */
export async function aiDraftedIds(
  db: unknown,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Set();
  const rows = await (db as Pick<Kysely<OpLog>, 'selectFrom'>)
    .selectFrom('operations')
    .select('entityId')
    .distinct()
    .where('entityId', 'in', wanted)
    // The flag itself as the condition: 1 on the device's SQLite log, true on the server's.
    .where(sql<boolean>`${sql.ref('agentInitiated')}`)
    .execute();
  return new Set(rows.map((row) => row.entityId));
}
