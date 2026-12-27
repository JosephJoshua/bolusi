// Sale returns and warranty claims made in time by the phone's clock that reached the server after
// their deadline (shared/arrived-late.ts). The server flags them; Perlu dicek lists them with the
// deadline these give.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { warrantyDaysAt } from './warranty-days.js';
import { arrivedAfter, type ReceivedDatabase } from '../shared/arrived-late.js';
import { RETURN_DAYS, SALES_OP } from './constants.js';
import type { SaleReturnedPayload, WarrantyClaimedPayload } from './operations.js';
import { warrantyEnds } from './returns.js';
import { returnDaysFrom } from './sale-ledger.js';
import type { SalesDatabase } from './schema.js';

type Db = Kysely<SalesDatabase>;

async function soldOf(
  db: Db,
  tenantId: string,
  saleId: string,
): Promise<{ readonly soldAt: number; readonly storeId: string } | null> {
  const sale = await db
    .selectFrom('salesSales')
    .select(['soldAt', 'storeId'])
    .where('id', '=', saleId)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  return sale === undefined ? null : { soldAt: Number(sale.soldAt), storeId: sale.storeId };
}

/** The last moment a sale could be returned without the late-return permission. */
export async function returnDeadline(
  db: Db,
  tenantId: string,
  saleId: string,
): Promise<number | null> {
  const sold = await soldOf(db, tenantId, saleId);
  if (sold === null) return null;
  const from = await returnDaysFrom(
    db,
    { tenantId, storeId: sold.storeId },
    { id: saleId, soldAt: sold.soldAt },
  );
  return warrantyEnds(from, RETURN_DAYS);
}

/** The last moment of an item's warranty on a sale, by its category's days when it sold. */
export async function claimDeadline(
  db: Db,
  tenantId: string,
  saleId: string,
  itemId: string,
): Promise<number | null> {
  const sold = await soldOf(db, tenantId, saleId);
  if (sold === null) return null;
  const { soldAt } = sold;
  const item = await db
    .selectFrom('inventoryItems')
    .select('categoryId')
    .where('id', '=', itemId)
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  if (item?.categoryId == null) return null;
  const days =
    (await warrantyDaysAt(db, tenantId, [item.categoryId], soldAt)).get(item.categoryId) ?? 0;
  return days === 0 ? null : warrantyEnds(soldAt, days);
}

/** A return made within the return days that reached the server after them. */
export async function returnArrivedLate(
  db: Kysely<SalesDatabase & ReceivedDatabase>,
  op: SignedOperation,
): Promise<boolean> {
  if (op.type !== SALES_OP.saleReturned && op.type !== SALES_OP.saleExchanged) return false;
  const { saleId } = op.payload as unknown as SaleReturnedPayload;
  return arrivedAfter(
    db as unknown as Kysely<ReceivedDatabase>,
    op,
    await returnDeadline(db as unknown as Db, op.tenantId, saleId),
  );
}

/** A warranty claim made within the warranty that reached the server after it ended. */
export async function claimArrivedLate(
  db: Kysely<SalesDatabase & ReceivedDatabase>,
  op: SignedOperation,
): Promise<boolean> {
  if (op.type !== SALES_OP.warrantyClaimed) return false;
  const { saleId, itemId } = op.payload as unknown as WarrantyClaimedPayload;
  return arrivedAfter(
    db as unknown as Kysely<ReceivedDatabase>,
    op,
    await claimDeadline(db as unknown as Db, op.tenantId, saleId, itemId),
  );
}
