// The push for each expected shortage (docs/ai.md, "Perkiraan uang"; owner decision 2026-12-23): at
// opening (08:00 WIT), once per business per day, the forecast of the whole business is counted as
// the page counts it, and whoever may read it is told when the money is expected to run short. A
// shortage is told once, however long it stands and however its day moves a little (`isSameShortage`).
// The push says no day and no amount. Without enough records to estimate, nothing is told.
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import { daysFrom } from '@bolusi/modules/money';

import type { AuthDirectory } from '../auth/directory.js';
import { countAhead } from '../reports/ahead.js';

import { sendShortageAhead, type PushDeliveryDeps } from './fanout.js';
import { runoutDueDay } from './runout-push.js';

/** How often the server looks whether the morning's look is due. */
const LOOK_EVERY_MS = 60_000;
/** Days the forecast may waver, in its day or in and out of short, and still mean one shortage. */
const WAVERS_DAYS = 7;

export interface AheadPushDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
  readonly forTenant: ForTenant;
  readonly pushDelivery: PushDeliveryDeps;
  readonly now: () => number;
}

/** A shortage as a morning saw it: the first day short, and that morning. */
export interface SeenShortage {
  readonly shortOn: string;
  readonly seenOn: string;
}

/** Whether today's shortage is the one seen before, not one further on. */
export function isSameShortage(before: SeenShortage | null, now: SeenShortage): boolean {
  return (
    before !== null &&
    daysFrom(before.seenOn, now.seenOn) <= WAVERS_DAYS &&
    daysFrom(before.shortOn, now.shortOn) <= WAVERS_DAYS
  );
}

/** Claims the business's morning and looks: whether there is a shortage to tell. */
async function newlyShort(
  db: TenantDb,
  tenantId: string,
  day: string,
  now: number,
): Promise<boolean> {
  // Claimed first, so a restart or a second server never tells twice.
  const claimed = await db
    .insertInto('aheadPushes')
    .values({ tenantId, lookedOn: day })
    .onConflict((oc) =>
      oc.column('tenantId').doUpdateSet({ lookedOn: day }).where('aheadPushes.lookedOn', '<', day),
    )
    .returning(['shortOn', 'seenOn'])
    .executeTakeFirst();
  if (claimed === undefined) return false;
  const stores = await db.selectFrom('stores').select('id').execute();
  if (stores.length === 0) return false;
  const { forecast } = await countAhead(db, {
    tenantId,
    storeIds: stores.map((store) => store.id),
    now,
    whole: true,
  });
  if (!forecast.ready || forecast.short === null) return false;
  const seen: SeenShortage = { shortOn: forecast.short.day, seenOn: day };
  await db.updateTable('aheadPushes').set(seen).where('tenantId', '=', tenantId).execute();
  const { shortOn, seenOn } = claimed;
  return !isSameShortage(shortOn === null || seenOn === null ? null : { shortOn, seenOn }, seen);
}

/** Looks at every business whose morning is due; one's trouble never stops the others. */
export async function sendDueShortages(deps: AheadPushDeps): Promise<void> {
  const now = deps.now();
  const day = runoutDueDay(now);
  if (day === null) return;
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      if (await deps.forTenant(tenantId, (db) => newlyShort(db, tenantId, day, now))) {
        await sendShortageAhead(deps.pushDelivery, { tenantId });
      }
    } catch (error) {
      console.error('shortage push failed', { tenantId, day, error });
    }
  }
}

/** Looks every minute until stopped; one look at a time. */
export function startAheadPush(deps: AheadPushDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendDueShortages(deps)
      .catch((error: unknown) => console.error('shortage push failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
