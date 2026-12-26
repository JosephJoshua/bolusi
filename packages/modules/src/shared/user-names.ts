// Display names for user ids, for module queries that show who did something.
import type { Kysely } from 'kysely';

/** The client-only directories of people, reached by narrow cast: module schemas do not declare it. */
interface UsersLookup {
  readonly usersDirectory: { readonly id: string; readonly name: string };
  /** The people of a store being visited; empty otherwise. */
  readonly visitedPeople: { readonly id: string; readonly name: string };
}

/** Names from the device's directory, and a visited store's people; an unknown id is simply absent from the map. */
export async function userNames(
  db: unknown,
  ids: readonly (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) return new Map();
  const people = db as Pick<Kysely<UsersLookup>, 'selectFrom'>;
  const names = new Map<string, string>();
  for (const directory of ['usersDirectory', 'visitedPeople'] as const) {
    const missing = wanted.filter((id) => !names.has(id));
    if (missing.length === 0) break;
    const rows = await people
      .selectFrom(directory)
      .select(['id', 'name'])
      .where('id', 'in', missing)
      .execute();
    for (const row of rows) names.set(row.id, row.name);
  }
  return names;
}
