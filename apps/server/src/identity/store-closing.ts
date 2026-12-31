// Closing a store (owner decision 2026-12-27, "phones, stock and cash first"): what is still there,
// read by the app's own queries so it is what the screens show, and taking away a store that was
// made and never used.
import type { TenantDb } from '@bolusi/db-server';
import { approvalsModule, inventoryModule, moneyModule, purchasingModule } from '@bolusi/modules';
import { STOCK_PLACES, stockByPart } from '@bolusi/modules/inventory';
import { drawerTotal } from '@bolusi/modules/money';
import { repairModule } from '@bolusi/modules/repair';
import { storeDayBounds, type StoreClosingRes } from '@bolusi/schemas';
import { sql } from 'kysely';

import { readQuery } from '../ai/app-reads.js';
import type { ActingUser } from '../auth/acting-user.js';
import { businessWideMembers } from './stores.js';

const FOREIGN_KEY_VIOLATION = '23503';

/** What is still at `storeId`, for a main owner, whose reads every permission covers. */
export async function storeClosing(
  db: TenantDb,
  acting: Pick<ActingUser, 'userId' | 'tenantId'>,
  storeId: string,
  now: number,
): Promise<StoreClosingRes> {
  const { tenantId } = acting;
  const reader = {
    tenantId,
    storeId,
    userId: acting.userId,
    hasPermission: () => true,
    limitOf: () => null,
    rolesHeld: () => [],
  };
  const open = await db
    .selectFrom('stores')
    .select('id')
    .where('closedAt', 'is', null)
    .where('id', '!=', storeId)
    .limit(1)
    .execute();
  const devices = await db
    .selectFrom('devices')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('storeId', '=', storeId)
    .where('kind', '=', 'member')
    .where('status', '!=', 'revoked')
    .executeTakeFirstOrThrow();

  const { countTickets, listBookings } = repairModule.queries;
  const here = (await readQuery(db, countTickets, { filter: { location: 'in_store' } }, reader))
    .rows[0]!.count;
  // Phones another store sent here that nobody has taken in yet: on their way, or on the counter.
  const sentHere = await db
    .selectFrom('repairStoreJobs')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('toStoreId', '=', storeId)
    .where('takenAt', 'is', null)
    .where('closedAt', 'is', null)
    .where('lostAt', 'is', null)
    .executeTakeFirstOrThrow();
  const servisan = here + Number(sentHere.count);
  const bookings = (
    await readQuery(db, listBookings, { from: storeDayBounds(now).start }, reader)
  ).rows.filter((booking) => booking.cancelledAt === null && booking.arrivedAt === null).length;

  const stocked = new Set<string>();
  for (const place of STOCK_PLACES) {
    const parts = await stockByPart({ db: db as never, tenantId, storeId }, place).execute();
    for (const part of parts) if (Number(part.onHand) !== 0) stocked.add(part.itemId);
  }
  const transfers = (await readQuery(db, inventoryModule.queries.listTransfers, {}, reader)).rows
    .length;

  const opnames = (await readQuery(db, inventoryModule.queries.currentOpname, {}, reader)).rows
    .length;
  const { listOrders, listReturns } = purchasingModule.queries;
  const ordered = { filter: 'open' as const, stages: ['ordered', 'partial'] };
  const orders = (await readQuery(db, listOrders, ordered, reader)).rows.length;
  const returns = (await readQuery(db, listReturns, { filter: 'open' }, reader)).rows.length;
  const { approvalRequests } = approvalsModule.queries;
  const approvals = (await readQuery(db, approvalRequests, { now }, reader)).rows.length;
  const held = await db
    .selectFrom('heldOperations')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('storeId', '=', storeId)
    .where('status', 'in', ['waiting', 'deciding'])
    .executeTakeFirstOrThrow();

  const { drawers, depositsHeld, openBalances } = moneyModule.queries;
  let cash = 0;
  for (const drawer of (await readQuery(db, drawers, { includeInactive: true }, reader)).rows) {
    // Added up without their signs: a drawer below zero must not hide another's cash.
    cash += Math.abs(await drawerTotal(db as never, storeId, drawer.ref));
  }
  const deposits = (await readQuery(db, depositsHeld, {}, reader)).rows[0]!.total;
  const refunds = (await readQuery(db, openBalances, {}, reader)).rows
    .filter((row) => row.balance < 0)
    .reduce((sum, row) => sum - row.balance, 0);
  return {
    lastOpen: open.length === 0,
    neverUsed: await neverUsed(db, storeId),
    devices: Number(devices.count),
    servisan,
    bookings,
    items: stocked.size,
    transfers,
    cash,
    deposits,
    refunds,
    opnames,
    approvals,
    held: Number(held.count),
    orders,
    returns,
  };
}

/** Whether anything of what {@link storeClosing} read keeps the store open. */
export function keepsOpen(left: StoreClosingRes): boolean {
  return (
    left.lastOpen || Object.values(left).some((count) => typeof count === 'number' && count > 0)
  );
}

/** No record names it, no device was ever set up there, and only the main owners belong to it. */
async function neverUsed(db: TenantDb, storeId: string): Promise<boolean> {
  const everyStores = await businessWideMembers(db);
  const used = await Promise.all([
    db.selectFrom('operations').select('id').where('storeId', '=', storeId).limit(1).execute(),
    db.selectFrom('devices').select('id').where('storeId', '=', storeId).limit(1).execute(),
    db
      .selectFrom('userStores')
      .select('userId')
      .where('storeId', '=', storeId)
      .$if(everyStores.length > 0, (query) => query.where('userId', 'not in', [...everyStores]))
      .limit(1)
      .execute(),
    db
      .selectFrom('inventoryTransfers')
      .select('id')
      .where('toStoreId', '=', storeId)
      .limit(1)
      .execute(),
    // What people wrote in its chat; the lines the chat writes itself do not count.
    db
      .selectFrom('chatMessages as m')
      .innerJoin('chatConversations as c', 'c.id', 'm.conversationId')
      .select('m.id')
      .where('c.storeId', '=', storeId)
      .where('m.event', 'is', null)
      .limit(1)
      .execute(),
  ]);
  return used.every((rows) => rows.length === 0);
}

/**
 * Take away a store that was never used, with the memberships and the empty chat it was given.
 * False when a record elsewhere still names it: then it is there to close, not to take away.
 */
export async function removeStore(db: TenantDb, storeId: string): Promise<boolean> {
  await sql`SAVEPOINT remove_store`.execute(db);
  try {
    const chats = db.selectFrom('chatConversations').select('id').where('storeId', '=', storeId);
    await db.deleteFrom('chatMessages').where('conversationId', 'in', chats).execute();
    await db.deleteFrom('chatMembers').where('conversationId', 'in', chats).execute();
    await db.deleteFrom('chatConversations').where('storeId', '=', storeId).execute();
    await db.deleteFrom('repairReportLinks').where('storeId', '=', storeId).execute();
    await db.deleteFrom('userStores').where('storeId', '=', storeId).execute();
    await db.deleteFrom('userRoles').where('storeId', '=', storeId).execute();
    await db.deleteFrom('stores').where('id', '=', storeId).execute();
    return true;
  } catch (error) {
    if ((error as { readonly code?: unknown }).code !== FOREIGN_KEY_VIOLATION) throw error;
    await sql`ROLLBACK TO SAVEPOINT remove_store`.execute(db);
    return false;
  }
}
