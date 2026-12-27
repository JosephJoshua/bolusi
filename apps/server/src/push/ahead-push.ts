// The push for each expected shortage (docs/ai.md, "Perkiraan uang"; owner decision 2026-12-23): at
// opening (08:00 WIT), once per business per day, the forecast of the whole business is counted as
// the page counts it, and whoever may read it is told when the money is expected to run short. A
// shortage is told once, however long it stands and however its day moves a little (`isSameShortage`).
// The push says no day and no amount. Without enough records to estimate, nothing is told.
//
// The same morning's look tells whoever keeps every store's books that last month's PPh final is not
// recorded as paid: five days before it is due, and on the day itself. It also asks whoever did not
// clock out yesterday when they went home (not-clocked-out.ts).
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import { daysFrom } from '@bolusi/modules/money';
import { monthBefore, pphDueOn } from '@bolusi/schemas';

import type { AuthDirectory } from '../auth/directory.js';
import { countAhead } from '../reports/ahead.js';
import { taxPayments } from '../reports/tax.js';

import {
  sendNotClockedOut,
  sendShortageAhead,
  sendTaxDue,
  type PushDeliveryDeps,
} from './fanout.js';
import { notClockedOut, type NotClockedOut } from './not-clocked-out.js';
import { runoutDueDay } from './runout-push.js';

/** How often the server looks whether the morning's look is due. */
const LOOK_EVERY_MS = 60_000;
/** Days the forecast may waver, in its day or in and out of short, and still mean one shortage. */
const WAVERS_DAYS = 7;
/** Days before it is due that unpaid PPh final is first told. */
const TAX_SOON_DAYS = 5;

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

/** What a morning has to tell. */
interface Morning {
  readonly short: boolean;
  readonly taxDue: 'soon' | 'today' | null;
  /** Who did not clock out yesterday, by store. */
  readonly notClockedOut: readonly NotClockedOut[];
}

/** Whether last month's PPh final is still to pay, on the mornings that is told. */
async function taxDue(
  db: TenantDb,
  stores: readonly string[],
  day: string,
): Promise<Morning['taxDue']> {
  const month = monthBefore(day.slice(0, 7));
  const left = daysFrom(day, pphDueOn(month));
  if (left !== 0 && left !== TAX_SOON_DAYS) return null;
  const unpaid = (await taxPayments(db, stores, day, month)).some(
    (one) => one.month === month && one.paid === null,
  );
  return !unpaid ? null : left === 0 ? 'today' : 'soon';
}

/** Claims the business's morning and looks at it; null when it was looked at already. */
async function lookAt(
  db: TenantDb,
  tenantId: string,
  day: string,
  now: number,
): Promise<Morning | null> {
  // Claimed first, so a restart or a second server never tells twice.
  const claimed = await db
    .insertInto('aheadPushes')
    .values({ tenantId, lookedOn: day })
    .onConflict((oc) =>
      oc.column('tenantId').doUpdateSet({ lookedOn: day }).where('aheadPushes.lookedOn', '<', day),
    )
    .returning(['shortOn', 'seenOn'])
    .executeTakeFirst();
  if (claimed === undefined) return null;
  const stores = await db.selectFrom('stores').select('id').execute();
  if (stores.length === 0) return null;
  const storeIds = stores.map((store) => store.id);
  return {
    notClockedOut: await notClockedOut(db, { tenantId, storeIds, now }),
    taxDue: await taxDue(db, storeIds, day),
    short: await newlyShort(db, { tenantId, storeIds, day, now }, claimed),
  };
}

/** Whether a shortage is expected that was not told yet; what is seen is kept. */
async function newlyShort(
  db: TenantDb,
  {
    tenantId,
    storeIds,
    day,
    now,
  }: { tenantId: string; storeIds: readonly string[]; day: string; now: number },
  before: { readonly shortOn: string | null; readonly seenOn: string | null },
): Promise<boolean> {
  const { forecast } = await countAhead(db, {
    tenantId,
    storeIds,
    now,
    whole: true,
  });
  if (!forecast.ready || forecast.short === null) return false;
  const seen: SeenShortage = { shortOn: forecast.short.day, seenOn: day };
  await db.updateTable('aheadPushes').set(seen).where('tenantId', '=', tenantId).execute();
  const { shortOn, seenOn } = before;
  return !isSameShortage(shortOn === null || seenOn === null ? null : { shortOn, seenOn }, seen);
}

/** Looks at every business whose morning is due; one's trouble never stops the others. */
export async function sendDueMornings(deps: AheadPushDeps): Promise<void> {
  const now = deps.now();
  const day = runoutDueDay(now);
  if (day === null) return;
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      const morning = await deps.forTenant(tenantId, (db) => lookAt(db, tenantId, day, now));
      if (morning?.short === true) await sendShortageAhead(deps.pushDelivery, { tenantId });
      if (morning != null && morning.taxDue !== null) {
        await sendTaxDue(deps.pushDelivery, { tenantId, due: morning.taxDue });
      }
      for (const { storeId, userIds } of morning?.notClockedOut ?? []) {
        await sendNotClockedOut(deps.pushDelivery, { tenantId, storeId, userIds });
      }
    } catch (error) {
      console.error('morning push failed', { tenantId, day, error });
    }
  }
}

/** Looks every minute until stopped; one look at a time. */
export function startAheadPush(deps: AheadPushDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendDueMornings(deps)
      .catch((error: unknown) => console.error('morning push failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
