// A linked number that stops sending, for whatever reason WhatsApp gives, is told to whoever can
// link it again: its own person, or the main owners for a store's number. Unlinking it in Bolusi
// tells nobody, since an owner did that.
import type { TenantDb } from '@bolusi/db-server';

import { sendNumberDown, type PushDeliveryDeps } from '../push/fanout.js';

/** Someone told once is not told again for a day, however often the link comes and goes. */
const TOLD_FOR_MS = 24 * 60 * 60_000;

export interface NumberDown {
  readonly userId: string | null;
  /** The stores it speaks for. */
  readonly storeIds: readonly string[];
}

/**
 * Runs `change`, and answers whom to tell when it left a number that worked no longer working; null
 * otherwise. The row is held, so two reports at once tell once.
 */
export async function wentDown(
  db: TenantDb,
  connectionId: string,
  now: number,
  change: () => Promise<unknown>,
): Promise<NumberDown | null> {
  const read = () =>
    db
      .selectFrom('whatsappConnections')
      .select(['healthy', 'toldDownAt', 'userId', 'storeId'])
      .where('id', '=', connectionId);
  const before = await read().forUpdate().executeTakeFirst();
  await change();
  if (before === undefined || !before.healthy) return null;
  if ((await read().executeTakeFirst())?.healthy !== false) return null;
  if (before.toldDownAt !== null && Number(before.toldDownAt) > now - TOLD_FOR_MS) return null;
  const { userId, storeId } = before;
  const storeIds =
    storeId !== null
      ? [storeId]
      : (
          await db
            .selectFrom('whatsappPersonalStores')
            .select('storeId')
            .where('connectionId', '=', connectionId)
            .orderBy('storeId')
            .execute()
        ).map((row) => row.storeId);
  if (storeIds.length === 0) return null;
  await db
    .updateTable('whatsappConnections')
    .set({ toldDownAt: now })
    .where('id', '=', connectionId)
    .execute();
  return { userId, storeIds };
}

/** Tells it, after the change is saved. Never fails what found it out. */
export async function tellDown(
  deps: { readonly pushDelivery: PushDeliveryDeps },
  tenantId: string,
  down: NumberDown | null,
): Promise<void> {
  const [storeId] = down?.storeIds ?? [];
  if (down === null || storeId === undefined) return;
  await sendNumberDown(deps.pushDelivery, { tenantId, storeId, userId: down.userId });
}
