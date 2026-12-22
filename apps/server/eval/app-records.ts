// Pay, attendance, a request to approve, goods on their way and a stock count at one store, written
// straight into the server's tables: what Tanya AI reads as the app's own screens do. The eval's
// business and the server's tests both start from these.
import type { DB } from '@bolusi/db-server';
import type { Insertable } from 'kysely';

import { uuidv7 } from '../src/uuidv7.js';
import type { IdentityHarness } from '../test/helpers/identity-app.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface AppRecords {
  /** The first store keeps them; the second is sent the Kiriman. */
  readonly stores: readonly [string, string];
  readonly owner: string;
  /** Who asks an owner for the second person's kasbon. */
  readonly asker: string;
  /** Two paid at the first store: on time with kasbon, and late with days missed. */
  readonly staff: readonly [string, string];
  /** Goods on the Kiriman, the order, the return and the count. */
  readonly item: { readonly id: string; readonly name: string };
  readonly supplier: string;
  readonly now: number;
}

export const PAY = {
  salaries: [3_500_000, 3_000_000],
  kasbon: 500_000,
  installment: 250_000,
  /** What last month's payout paid the first. */
  paidLastMonth: 3_250_000,
  asked: 1_500_000,
} as const;

/** Adds the records, and gives back the stock movements among them. */
export async function seedAppRecords(
  db: IdentityHarness['idb']['db'],
  tenantId: string,
  at: AppRecords,
): Promise<Insertable<DB['inventoryMovements']>[]> {
  const id = (): string => uuidv7(at.now);
  const { owner, asker, item, now, supplier } = at;
  const [storeId, toStoreId] = at.stores;
  const [punctual, late] = at.staff;
  const here = { tenantId, storeId };
  const long = String(now - 60 * DAY_MS);
  /** 00.00 store time of the day `back` days ago. */
  const dayStart = (back: number): number =>
    Math.floor((now + 9 * HOUR_MS) / DAY_MS) * DAY_MS - 9 * HOUR_MS - back * DAY_MS;

  await db
    .insertInto('payTerms')
    .values(
      at.staff.map((userId, i) => ({
        ...here,
        id: id(),
        userId,
        salary: String(PAY.salaries[i]!),
        commissionPercent: null,
        setAt: long,
        setBy: owner,
      })),
    )
    .execute();
  await db
    .insertInto('payAdvances')
    .values({
      ...here,
      id: id(),
      userId: punctual,
      amount: String(PAY.kasbon),
      account: 'cash',
      reason: 'Biaya sekolah',
      installment: String(PAY.installment),
      createdAt: String(now - 10 * DAY_MS),
      createdBy: owner,
    })
    .execute();
  const lastMonth = new Date(dayStart(0) + 9 * HOUR_MS);
  lastMonth.setUTCDate(0);
  await db
    .insertInto('payPayouts')
    .values({
      ...here,
      id: id(),
      userId: punctual,
      month: lastMonth.toISOString().slice(0, 7),
      salary: String(PAY.salaries[0]),
      commission: '0',
      deduction: String(PAY.installment),
      paid: String(PAY.paidLastMonth),
      account: 'cash',
      createdAt: String(lastMonth.getTime()),
      createdBy: owner,
    })
    .execute();

  // The store opens at 08.00 and forgives ten minutes.
  await db
    .insertInto('payStoreAttendance')
    .values({ ...here, id: id(), startMinutes: 480, graceMinutes: 10, setAt: long, setBy: owner })
    .execute();
  const clock = (userId: string, back: number, kind: 'in' | 'out', minutes: number) => ({
    ...here,
    id: id(),
    userId,
    kind,
    at: String(dayStart(back) + minutes * 60_000),
    photoJson: '{}',
  });
  await db
    .insertInto('payAttendance')
    .values([
      // Today: one on time, the other forty minutes late.
      clock(punctual, 0, 'in', 475),
      clock(late, 0, 'in', 520),
      // Yesterday the second did not come; the day before they were late too.
      clock(punctual, 1, 'in', 478),
      clock(punctual, 1, 'out', 1_020),
      clock(punctual, 2, 'in', 478),
      clock(punctual, 2, 'out', 1_020),
      clock(late, 2, 'in', 535),
      clock(late, 2, 'out', 1_020),
    ])
    .execute();

  await db
    .insertInto('approvalRequests')
    .values({
      ...here,
      id: id(),
      kind: 'pay.advance',
      targetType: 'pay_employee',
      targetId: late,
      inputJson: JSON.stringify({
        userId: late,
        amount: PAY.asked,
        account: 'cash',
        reason: 'Biaya berobat',
        installment: PAY.asked,
      }),
      amount: String(PAY.asked),
      reason: 'Biaya berobat',
      basis: `${late}|0`,
      requestedBy: asker,
      requestedAt: String(now - 2 * HOUR_MS),
      status: 'waiting',
    })
    .execute();

  // Five sent to the other store three days ago; three have arrived.
  const [transferId, arrivalId] = [id(), id()];
  const sentAt = now - 3 * DAY_MS;
  await db
    .insertInto('inventoryTransfers')
    .values({
      ...here,
      id: transferId,
      toStoreId,
      transferNumber: 'KR-A1-0001',
      sentAt: String(sentAt),
      sentBy: owner,
    })
    .execute();
  const goods = { tenantId, itemId: item.id };
  await db
    .insertInto('inventoryTransferLines')
    .values({ ...goods, transferId, itemName: item.name, position: 0, qty: 5 })
    .execute();
  await db
    .insertInto('inventoryTransferArrivals')
    .values({
      id: arrivalId,
      tenantId,
      storeId: toStoreId,
      transferId,
      at: String(now - DAY_MS),
      userId: owner,
    })
    .execute();
  await db
    .insertInto('inventoryTransferArrivalLines')
    .values({ ...goods, transferId, arrivalId, position: 0, qty: 3 })
    .execute();
  const moved = { itemId: item.id, userId: owner, place: 'stock', useLabel: 'KR-A1-0001' };
  const movements = [
    {
      ...moved,
      ...here,
      id: id(),
      kind: 'sent',
      qty: -5,
      at: String(sentAt),
      useKind: 'transfer',
      useId: transferId,
    },
    {
      ...moved,
      id: id(),
      tenantId,
      storeId: toStoreId,
      kind: 'received',
      qty: 3,
      at: String(now - DAY_MS),
      useKind: 'transfer_arrival',
      useId: arrivalId,
    },
  ];
  await db.insertInto('inventoryMovements').values(movements).execute();

  // Ten on order, and two sent back to the same supplier.
  const [orderId, returnId] = [id(), id()];
  await db
    .insertInto('purchasingOrders')
    .values({
      ...here,
      id: orderId,
      orderNumber: 'PO-A1-0001',
      supplierId: supplier,
      status: 'ordered',
      createdAt: String(now - 4 * DAY_MS),
      createdBy: owner,
      orderedAt: String(now - 4 * DAY_MS),
      orderedBy: owner,
      updatedAt: String(now - 4 * DAY_MS),
    })
    .execute();
  await db
    .insertInto('purchasingOrderLines')
    .values({ ...goods, orderId, itemName: item.name, position: 0, qty: 10 })
    .execute();
  await db
    .insertInto('purchasingReturns')
    .values({
      ...here,
      id: returnId,
      returnNumber: 'RT-A1-0001',
      supplierId: supplier,
      reason: 'Layar bergaris',
      sentAt: String(now - 6 * DAY_MS),
      sentBy: owner,
    })
    .execute();
  await db
    .insertInto('purchasingReturnLines')
    .values({ ...goods, returnId, itemName: item.name, place: 'stock', qty: 2 })
    .execute();

  // A count sent in for approval, of the one item, two short of what stood in the books.
  const opnameId = id();
  const countedAt = now - 5 * DAY_MS;
  const books = await db
    .selectFrom('inventoryMovements')
    .select((eb) => eb.fn.sum<string>('qty').as('qty'))
    .where('storeId', '=', storeId)
    .where('itemId', '=', item.id)
    .where('at', '<=', String(countedAt))
    .executeTakeFirst();
  await db
    .insertInto('inventoryOpnames')
    .values({
      ...here,
      id: opnameId,
      opnameNumber: 'SO-A1-0001',
      stage: 'submitted',
      missingAsZero: 0,
      startedAt: String(countedAt - HOUR_MS),
      startedBy: owner,
      submittedAt: String(countedAt + HOUR_MS),
      submittedBy: owner,
    })
    .execute();
  await db
    .insertInto('inventoryOpnameCounts')
    .values({
      ...here,
      id: id(),
      opnameId,
      itemId: item.id,
      counted: Number(books?.qty ?? 0) - 2,
      countedAt: String(countedAt),
      at: String(countedAt),
      userId: owner,
    })
    .execute();
  return movements;
}
