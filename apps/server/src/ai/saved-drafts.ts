// Work Tanya AI filled in that was saved since (docs/ai.md, "Drafted actions"): a record keeps the id
// of the draft it was filled in as. Saved work is not let go of in the chat but cancelled where it
// stands, and the answer says where, by the app's own words.
import type { TenantDb } from '@bolusi/db-server';
import { ti } from '@bolusi/modules/inventory';
import { MONEY_APPROVAL_KIND, tm } from '@bolusi/modules/money';
import { tp } from '@bolusi/modules/purchasing';
import { pricesForModels, tn } from '@bolusi/modules/repair';
import { loadPrices, priceKey } from '@bolusi/modules/sales';
import type { AiDraft, RepairPricesDraft, SalesPricesDraft } from '@bolusi/schemas';
import { ta } from '@bolusi/modules/approvals';

import { appWords } from './app-reads.js';
import type { AskPerson } from './tool-kit.js';

/** Work saved for a store: a message is not, and each one asked for is written anew. */
export type StoreDraft = Exclude<AiDraft, { kind: 'repair.message' }>;

export interface FilledIn {
  /** What its record is known by (`draftIdOf`). */
  readonly id: string;
  readonly draft: StoreDraft;
}

type Who = Pick<AskPerson, 'tenantId' | 'userId' | 'storeId'>;

/** Whether this cost waits for an owner's yes, or has it and is not taken out yet. */
async function isAsked(db: TenantDb, { userId }: Who, id: string): Promise<boolean> {
  const mine = await db
    .selectFrom('approvalRequests')
    .select('inputJson')
    .where('kind', '=', MONEY_APPROVAL_KIND.cashOut)
    .where('requestedBy', '=', userId)
    .where('status', 'in', ['waiting', 'approved'])
    .where('inputJson', 'like', `%${id}%`)
    .execute();
  return mine.length > 0;
}

/** Whether every price is what the draft makes it. */
async function repairPricesStand(
  db: TenantDb,
  { tenantId, storeId }: Who,
  draft: RepairPricesDraft,
): Promise<boolean> {
  const of = { tenantId, storeId: draft.store?.id ?? storeId };
  for (const row of draft.rows) {
    const now = (await pricesForModels({ db: db as never, ...of }, row.models, row.typeId)).find(
      (one) => (row.priceId === null ? one.grade === row.gradeId : one.id === row.priceId),
    );
    if ((draft.of === 'business' ? now?.listAmount : now?.amount) !== row.afterRp) return false;
  }
  return true;
}

async function goodsPricesStand(
  db: TenantDb,
  { tenantId, storeId }: Who,
  draft: SalesPricesDraft,
): Promise<boolean> {
  const { list, store } = await loadPrices(
    db as never,
    { tenantId, storeId: draft.of === 'store' ? (draft.store?.id ?? storeId) : null },
    draft.rows.map((row) => row.itemId),
  );
  return draft.rows.every((row) => {
    const key = priceKey(row.productId ?? row.itemId, row.categoryId);
    return (store.get(key) ?? list.get(key)) === row.afterRp;
  });
}

/** What to say of work that is saved and still stands; null while it can be let go of here. */
export async function savedSaid(
  db: TenantDb,
  who: Who,
  { id, draft }: FilledIn,
): Promise<string | null> {
  appWords();
  switch (draft.kind) {
    case 'money.cost': {
      const entry = await db
        .selectFrom('moneyEntries')
        .select('voidedAt')
        .where('id', '=', id)
        .executeTakeFirst();
      if (entry !== undefined) {
        return entry.voidedAt === null
          ? `Biaya ini sudah tersimpan. Untuk membatalkannya, buka Kas, pilih catatannya, lalu tekan "${tm('money.history.void')}".`
          : null;
      }
      return (await isAsked(db, who, id))
        ? `Biaya ini sudah dimintakan persetujuan. Untuk membatalkannya, buka permintaannya, lalu tekan "${ta('approvals.action.withdraw')}".`
        : null;
    }
    case 'purchasing.order': {
      const order = await db
        .selectFrom('purchasingOrders')
        .select('cancelledAt')
        .where('id', '=', id)
        .executeTakeFirst();
      return order?.cancelledAt === null
        ? `Pesanan ini sudah tersimpan. Untuk membatalkannya, buka pesanannya di Belanja, lalu tekan "${tp('purchasing.action.cancel')}".`
        : null;
    }
    case 'inventory.transfer': {
      const sent = await db
        .selectFrom('inventoryTransfers')
        .select('cancelledAt')
        .where('id', '=', id)
        .executeTakeFirst();
      return sent?.cancelledAt === null
        ? `Barang ini sudah dikirim. Selama belum diterima, buka kirimannya di Barang, lalu tekan "${ti('inventory.transfer.action.cancel')}".`
        : null;
    }
    case 'repair.intake': {
      const ticket = await db
        .selectFrom('repairTickets')
        .select('cancelledAt')
        .where('id', '=', id)
        .executeTakeFirst();
      return ticket?.cancelledAt === null
        ? `Servisan ini sudah tersimpan. Untuk membatalkannya, buka servisannya, lalu tekan "${tn('repair.action.cancel')}".`
        : null;
    }
    case 'chat.task': {
      const message = await db
        .selectFrom('chatMessages')
        .select('deletedAt')
        .where('id', '=', id)
        .where('authorId', '=', who.userId)
        .executeTakeFirst();
      return message?.deletedAt === null
        ? 'Tugas ini sudah terkirim. Untuk membatalkannya, hapus pesannya di Chat.'
        : null;
    }
    case 'assistant.reminder': {
      const reminder = await db
        .selectFrom('aiReminders')
        .select('id')
        .where('turnId', '=', id)
        .where('userId', '=', who.userId)
        .where('active', '=', true)
        .executeTakeFirst();
      return reminder === undefined
        ? null
        : 'Pengingat ini sudah aktif. Matikan atau hapus di "Pengingat" di halaman ini.';
    }
    case 'repair.prices':
    case 'sales.prices': {
      const stands =
        draft.kind === 'repair.prices'
          ? await repairPricesStand(db, who, draft)
          : await goodsPricesStand(db, who, draft);
      return stands
        ? 'Harga ini sudah tersimpan. Sebutkan harga yang Anda mau, nanti saya siapkan perubahannya.'
        : null;
    }
  }
}
