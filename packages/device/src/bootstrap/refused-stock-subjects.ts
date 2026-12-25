// Names what a refused stock or supplier change was about, for the sync problems list: "Kiriman
// TR-K7Q-0018 · LCD Redmi 9". The refusal took back what the change recorded, so its own signed op
// is read first, then the records it points to.
import type { ClientDatabase } from '@bolusi/db-client';
import { inventoryModule } from '@bolusi/modules';
import * as inventory from '@bolusi/modules/inventory';
import * as purchasing from '@bolusi/modules/purchasing';
import type { Kysely } from 'kysely';

import type { RejectedSubjectReaders } from './sync-status-reads.js';

type Db = Kysely<ClientDatabase>;
type Payload = Readonly<Record<string, unknown>>;

/** A signed op's payload, or null when it does not parse. */
export function payloadOf(signedCoreJcs: string): Payload | null {
  try {
    const { payload } = JSON.parse(signedCoreJcs) as { readonly payload?: unknown };
    return typeof payload === 'object' && payload !== null ? (payload as Payload) : null;
  } catch {
    return null;
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The numbered records a change can be about: the payload field its number is under, and its words. */
const NUMBERED = [
  ['transferNumber', inventory.refusedTransferSubject],
  ['opnameNumber', inventory.refusedOpnameSubject],
  ['orderNumber', purchasing.refusedOrderSubject],
  ['billNumber', purchasing.refusedBillSubject],
  ['returnNumber', purchasing.refusedReturnSubject],
] as const;

function numbered(payload: Payload): string | null {
  for (const [field, words] of NUMBERED) {
    const number = text(payload[field]);
    if (number !== null) return words(number);
  }
  return null;
}

/** The records a payload points to, the closest first: what it is part of before whom it is with. */
const POINTERS = ['transferId', 'returnId', 'billId', 'orderId', 'opnameId'] as const;

/** Each record's words by id: read from the device, else from the op that made it. */
async function documentsById(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (ids.length === 0) return found;
  const keep = (
    rows: readonly { readonly id: string | null; readonly number: string }[],
    words: (number: string) => string,
  ): void => {
    for (const row of rows) if (row.id !== null) found.set(row.id, words(row.number));
  };
  const [transfers, opnames, orders, bills, returns, made] = await Promise.all([
    db
      .selectFrom('inventoryTransfers')
      .select(['id', 'transferNumber as number'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('inventoryOpnames')
      .select(['id', 'opnameNumber as number'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('purchasingOrders')
      .select(['id', 'orderNumber as number'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('purchasingBills')
      .select(['id', 'billNumber as number'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('purchasingReturns')
      .select(['id', 'returnNumber as number'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('operations')
      .select(['entityId', 'signedCoreJcs'])
      .where('entityId', 'in', ids)
      .execute(),
  ]);
  for (const row of made) {
    const words = numbered(payloadOf(row.signedCoreJcs) ?? {});
    if (words !== null) found.set(row.entityId, words);
  }
  keep(transfers, inventory.refusedTransferSubject);
  keep(opnames, inventory.refusedOpnameSubject);
  keep(orders, purchasing.refusedOrderSubject);
  keep(bills, purchasing.refusedBillSubject);
  keep(returns, purchasing.refusedReturnSubject);
  return found;
}

/** What a record that is only part of another belongs to (an arrival, a delivery, a settlement). */
async function parentsOf(db: Db, ids: readonly string[]): Promise<Map<string, string>> {
  const [arrivals, receipts, settlements] = await Promise.all([
    db
      .selectFrom('inventoryTransferArrivals')
      .select(['id', 'transferId as parent'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('purchasingReceipts')
      .select(['id', 'orderId as parent'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('purchasingReturnSettlements')
      .select(['id', 'returnId as parent'])
      .where('id', 'in', ids)
      .execute(),
  ]);
  return new Map(
    [...arrivals, ...receipts, ...settlements].flatMap((row) =>
      row.id === null || row.parent === null ? [] : [[row.id, row.parent] as const],
    ),
  );
}

/** The parts a payload is about: its own item, or each on its lines, with the name when it says it. */
function partsOf(
  payload: Payload,
): readonly { readonly id: string; readonly name: string | null }[] {
  const lines = Array.isArray(payload['lines']) ? (payload['lines'] as unknown[]) : [payload];
  const parts = new Map<string, string | null>();
  for (const line of lines) {
    if (typeof line !== 'object' || line === null) continue;
    const id = text((line as Payload)['itemId']);
    if (id !== null && !parts.has(id)) parts.set(id, text((line as Payload)['name']));
  }
  return [...parts].map(([id, name]) => ({ id, name }));
}

/** The document a movement of stock names: what the part came in, went out or was used for. */
function movedFor(payload: Payload): string | null {
  for (const field of ['source', 'sink', 'use']) {
    const target = payload[field];
    if (typeof target === 'object' && target !== null) return text((target as Payload)['label']);
  }
  return null;
}

async function namesById(
  db: Db,
  table: 'inventoryItems' | 'purchasingSuppliers',
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.selectFrom(table).select(['id', 'name']).where('id', 'in', ids).execute();
  return new Map(rows.flatMap((row) => (row.id === null ? [] : [[row.id, row.name] as const])));
}

function readerOf(entityType: string): RejectedSubjectReaders[string] {
  return async (db, entityIds) => {
    const rows = await db
      .selectFrom('operations')
      .select(['entityId', 'signedCoreJcs'])
      .where('entityType', '=', entityType)
      .where('entityId', 'in', entityIds)
      .where('syncStatus', '=', 'rejected')
      .orderBy('timestampMs')
      .execute();
    const ops = rows.map((row) => ({
      id: row.entityId,
      payload: payloadOf(row.signedCoreJcs) ?? {},
    }));
    const parents = await parentsOf(db, entityIds);
    // A change of a record points to what it is part of, else to itself.
    const pointers = ({ id, payload }: (typeof ops)[number]): readonly string[] =>
      [...POINTERS.map((field) => text(payload[field])), parents.get(id) ?? null, id].filter(
        (one): one is string => one !== null,
      );
    const supplierOf = ({ id, payload }: (typeof ops)[number]) => text(payload['supplierId']) ?? id;
    const [documents, items, suppliers] = await Promise.all([
      documentsById(db, [...new Set(ops.flatMap(pointers))]),
      namesById(db, 'inventoryItems', [
        ...new Set(ops.flatMap((op) => [op.id, ...partsOf(op.payload).map((part) => part.id)])),
      ]),
      namesById(db, 'purchasingSuppliers', [...new Set(ops.map(supplierOf))]),
    ]);
    const subjects = new Map<string, string>();
    for (const op of ops) {
      const document =
        numbered(op.payload) ??
        pointers(op).flatMap((id) => documents.get(id) ?? [])[0] ??
        movedFor(op.payload);
      const named = partsOf(op.payload).flatMap((part) => part.name ?? items.get(part.id) ?? []);
      const own = items.get(op.id) ?? text(op.payload['name']);
      const parts = named.length > 0 ? named : own === null ? [] : [own];
      const subject = [
        document ?? suppliers.get(supplierOf(op)) ?? null,
        parts.length === 0 ? null : inventory.refusedItemsSubject(parts),
      ]
        .filter((one) => one !== null)
        .join(' · ');
      if (subject !== '') subjects.set(op.id, subject);
    }
    return subjects;
  };
}

/** Every record stock and supplier changes are made on. */
export const STOCK_REJECTED_SUBJECTS: RejectedSubjectReaders = Object.fromEntries(
  [inventoryModule, purchasing.purchasingModule]
    .flatMap((module) => Object.values(module.operations))
    .map(({ entityType }) => [entityType, readerOf(entityType)]),
);
