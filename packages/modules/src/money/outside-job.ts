// A store cost that pays an outside technician names the repair it pays ("Servis di luar"). Repair
// keeps those jobs and hands this in from the module list, as document sources are (documents.ts),
// so dependencies point down. The cost stands whatever its amount: cash that left the drawer is
// recorded as it went, and repair shows what is still to pay or was paid too much.
import type { Kysely } from 'kysely';

export interface OutsideJobSource {
  /** Whether this store has the job. */
  exists(
    db: Kysely<never>,
    lookup: { readonly tenantId: string; readonly storeId: string; readonly jobId: string },
  ): Promise<boolean>;
}
