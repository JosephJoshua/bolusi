// The morning run-out push (smart reordering, owner decision 2026-12-16): at opening (08:00 WIT),
// once per business per day, each store's reorder plan (the same one Barang shows, reorder-plan.ts)
// is read on the server, and whoever buys for a store is told when one of its parts will run out
// before a new order could arrive. A part is told once when it becomes at risk: it is kept in
// `inventory_runout_parts` while it stays at risk and dropped once it is not, so a part that comes
// back to risk later is told again. The push names the store only, never a part or a number.
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import {
  gudangsOf,
  reorderPlan,
  transferSupplies,
  type ReorderRow,
} from '@bolusi/modules/inventory';
import { REORDER_SUPPLIES } from '@bolusi/modules';
import { storeClock, storeDayOf } from '@bolusi/schemas';

import type { AuthDirectory } from '../auth/directory.js';

import { sendReorderNeeded, type PushDeliveryDeps } from './fanout.js';

/** The store hour the morning push goes out from. */
export const RUNOUT_PUSH_HOUR = 8;

/** How often the server looks whether the morning push is due. */
const LOOK_EVERY_MS = 60_000;

export interface RunoutPushDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
  readonly forTenant: ForTenant;
  readonly pushDelivery: PushDeliveryDeps;
  readonly now: () => number;
}

/** The store day whose morning push is due at `now`, or null before opening. */
export function runoutDueDay(now: number): string | null {
  return storeClock(now).hours >= RUNOUT_PUSH_HOUR ? storeDayOf(now) : null;
}

/**
 * A part that will run out before a new order could arrive: still to order (not all on a draft or
 * on its way), and its stock lasts fewer days than a supply takes. One already out counts.
 */
export function runsOutFirst(row: ReorderRow): boolean {
  return row.needed && row.qty > 0 && row.daysLeft !== null && row.daysLeft < row.arrival.days;
}

/** The stores of one business whose parts are newly at risk this morning; the told list is kept. */
export async function newlyAtRisk(
  db: TenantDb,
  tenantId: string,
  now: number,
): Promise<readonly string[]> {
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'kind'])
    .where('closedAt', 'is', null)
    .execute();
  const told = await db.selectFrom('inventoryRunoutParts').select(['storeId', 'itemId']).execute();
  const gudangs = gudangsOf(stores);
  const out: string[] = [];
  for (const store of stores) {
    const plan = await reorderPlan(
      {
        db: db as never,
        tenantId,
        storeId: store.id,
        gudangs,
      },
      { now, supplies: [transferSupplies, ...REORDER_SUPPLIES] },
    );
    const atRisk = new Set([...plan.values()].filter(runsOutFirst).map((row) => row.itemId));
    const before = new Set(told.filter((row) => row.storeId === store.id).map((row) => row.itemId));
    const gone = [...before].filter((itemId) => !atRisk.has(itemId));
    const fresh = [...atRisk].filter((itemId) => !before.has(itemId));
    if (gone.length > 0) {
      await db
        .deleteFrom('inventoryRunoutParts')
        .where('storeId', '=', store.id)
        .where('itemId', 'in', gone)
        .execute();
    }
    if (fresh.length > 0) {
      await db
        .insertInto('inventoryRunoutParts')
        .values(fresh.map((itemId) => ({ storeId: store.id, itemId, tenantId, toldAt: now })))
        .onConflict((oc) => oc.columns(['storeId', 'itemId']).doNothing())
        .execute();
      out.push(store.id);
    }
  }
  return out;
}

/**
 * Tells every business whose morning is due and not yet told. Each day is claimed first, so a
 * restart or a second server never tells twice; one business's trouble never stops the others.
 */
export async function sendDueRunouts(deps: RunoutPushDeps): Promise<void> {
  const now = deps.now();
  const day = runoutDueDay(now);
  if (day === null) return;
  for (const tenantId of await deps.authDirectory.findEveningTenants()) {
    try {
      const stores = await deps.forTenant(tenantId, async (db) => {
        const claimed = await db
          .insertInto('inventoryRunoutDays')
          .values({ tenantId, day, sentAt: now })
          .onConflict((oc) => oc.columns(['tenantId', 'day']).doNothing())
          .returning('day')
          .executeTakeFirst();
        return claimed === undefined ? [] : newlyAtRisk(db, tenantId, now);
      });
      for (const storeId of stores) {
        await sendReorderNeeded(deps.pushDelivery, { tenantId, storeId });
      }
    } catch (error) {
      console.error('run-out push failed', { tenantId, day, error });
    }
  }
}

/** Looks every minute until stopped; one look at a time. */
export function startRunoutPush(deps: RunoutPushDeps, everyMs = LOOK_EVERY_MS): () => void {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    sendDueRunouts(deps)
      .catch((error: unknown) => console.error('run-out push failed', error))
      .finally(() => {
        running = false;
      });
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
