// Goods for another store drafted in Tanya AI (docs/ai.md, "Drafted actions"): the model names the
// store from the list and each item in the person's words; the server finds the items in the
// business's own list. They leave the stock of the store it was filled in for, once the person sends.
import type { TenantDb } from '@bolusi/db-server';
import type { StockTransferDraft } from '@bolusi/schemas';

import { partsAsked, type AskedPart } from './order-draft.js';
import { ToolRefusal } from './tool-kit.js';

export interface StoreNamed {
  readonly id: string;
  readonly name: string;
}

/** The business's other stores, by name: where goods of this one can go. */
export async function otherStores(db: TenantDb, storeId: string): Promise<readonly StoreNamed[]> {
  return db
    .selectFrom('stores')
    .select(['id', 'name'])
    .where('id', '!=', storeId)
    .where('closedAt', 'is', null)
    .orderBy('name')
    .execute();
}

/**
 * The transfer as Kiriman's own form takes it, refused where the store or every item is unclear.
 * `readings`: the items of the list that one of those not filled in may be.
 */
export async function draftedTransfer(
  db: TenantDb,
  asked: { readonly toStoreId?: string | undefined; readonly lines: readonly AskedPart[] },
  stores: readonly StoreNamed[],
): Promise<{ readonly draft: StockTransferDraft; readonly readings: readonly string[] }> {
  const to = stores.find((store) => store.id === asked.toStoreId);
  if (to === undefined) {
    throw new ToolRefusal(
      stores.length === 0
        ? 'This business has no other store to send goods to.'
        : `Which store the goods go to is not clear. Ask back which of: ${stores.map((store) => store.name).join('; ')}.`,
    );
  }
  const { lines, unmatched, readings } = await partsAsked(
    db,
    asked.lines.filter((line) => line.qty > 0),
  );
  if (lines.length === 0) {
    throw new ToolRefusal(
      readings.length > 1
        ? `That may be any of these: ${readings.join('; ')}. Ask back which one.`
        : 'No item of the list has that name.',
    );
  }
  return {
    draft: {
      kind: 'inventory.transfer',
      toStoreId: to.id,
      toStoreName: to.name,
      lines,
      unmatched,
    },
    readings,
  };
}
