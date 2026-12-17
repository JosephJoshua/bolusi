// Titip jual visits (product-scope.md, "Supplier warranty claims and Titip jual", 2026-12-16): a
// supplier leaves pieces at a store ("Terima barang titip jual"), or collects unsold ones ("Ambil
// kembali"). Neither is a purchase: there is no bill and no buy price. What the store owes comes
// from the pieces that are gone, at their payout then (inventory consignment-owed.ts).
//
// Each visit is one record with its stock movements beside it, and stands only with them. The
// stock rules ask this module whether a movement is as its visit lists it (`consignmentReceiptSource`,
// `consignmentReturnSink`), and whether a supplier is one of the business's (`supplierConsignor`).
//
// - Every item on a visit is that supplier's Titip jual when the visit is judged.
// - Pieces go back from the place the line names, stock or Rusak, never more than it held.
// - Who: whoever counts deliveries in (`inventory.receive`), for both.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import {
  entityUnit,
  type OperationDeclaration,
  type OperationUnit,
  type OpRule,
  type ProjectionApplier,
  type ProjectionTableManifest,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { zUuidV7 } from '@bolusi/schemas';

import type { ConsignorTarget } from '../../inventory/consignment.js';
import {
  INVENTORY_PERMISSION,
  MAX_MOVEMENT_QTY,
  STOCK_PLACES,
  type StockPlace,
} from '../../inventory/constants.js';
import { ownershipRefusal } from '../../inventory/ownership-machine.js';
import { inStockUnit, payloadLines, requireOutOfStock } from '../../inventory/rules.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import type { StockSourceTarget } from '../../inventory/stock-source.js';
import { zOptionalPayloadText } from '../../shared/optional-text.js';
import {
  MAX_ORDER_LINES,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_NAME,
  PURCHASING_CONSIGNMENT_ENTITY,
  PURCHASING_OP,
} from '../constants.js';
import { PURCHASING_REFUSALS, alreadyRecorded, requireSupplier } from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';

type Rule = OpRule<PurchasingDatabase>;
type Db = Parameters<Rule>[1]['db'];

const { refuse } = PURCHASING_REFUSALS;

/** How a visit reads in an item's stock history: the supplier's name, as far as a label goes. */
export const MAX_CONSIGNMENT_LABEL = 60;
export function consignmentLabel(supplierName: string): string {
  return supplierName.trim().slice(0, MAX_CONSIGNMENT_LABEL);
}

const zQty = z.number().int().min(1).max(MAX_MOVEMENT_QTY);
const zLabel = z.string().trim().min(1).max(Math.min(MAX_CONSIGNMENT_LABEL, MAX_SUPPLIER_NAME));

/** Each item once. */
const distinctItems = (lines: readonly { readonly itemId: string }[]) =>
  new Set(lines.map((line) => line.itemId)).size === lines.length;
/** Each item once per place: unsold pieces from the shelf, damaged ones from Rusak. */
const distinctPlaces = (lines: readonly { readonly itemId: string; readonly place: string }[]) =>
  new Set(lines.map((line) => `${line.itemId}:${line.place}`)).size === lines.length;

export const consignmentReceivedPayload = z
  .object({
    supplierId: zUuidV7,
    label: zLabel,
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
    lines: z
      .array(z.object({ itemId: zUuidV7, qty: zQty }).strict())
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine(distinctItems, { message: 'an item twice' }),
  })
  .strict();

export const consignmentTakenBackPayload = z
  .object({
    supplierId: zUuidV7,
    label: zLabel,
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
    lines: z
      .array(z.object({ itemId: zUuidV7, qty: zQty, place: z.enum(STOCK_PLACES) }).strict())
      .min(1)
      .max(MAX_ORDER_LINES)
      .refine(distinctPlaces, { message: 'an item twice from one place' }),
  })
  .strict();

type Received = z.infer<typeof consignmentReceivedPayload>;
type TakenBack = z.infer<typeof consignmentTakenBackPayload>;

/** `in`: left at the store. `out`: taken back by the supplier. */
export const CONSIGNMENT_DIRECTIONS = ['in', 'out'] as const;
export type ConsignmentDirection = (typeof CONSIGNMENT_DIRECTIONS)[number];

export const purchasingConsignmentMovesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    supplier_id: 'text',
    direction: 'text',
    label: 'text',
    note: 'text',
    user_id: 'text',
    at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_CONSIGNMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const purchasingConsignmentMoveLinesTable: ProjectionTableManifest = {
  columns: {
    move_id: 'text',
    position: 'integer',
    tenant_id: 'text',
    item_id: 'text',
    qty: 'integer',
    place: 'text',
  },
  primaryKey: ['move_id', 'position'],
  entityType: PURCHASING_CONSIGNMENT_ENTITY,
  entityIdColumn: 'move_id',
  projectionVersion: 1,
};

function moveApplier(direction: ConsignmentDirection): ProjectionApplier<PurchasingDatabase> {
  return async (db, op) => {
    const payload = op.payload as Received | TakenBack;
    await db
      .insertInto('purchasingConsignmentMoves')
      .values({
        id: op.entityId,
        tenantId: op.tenantId,
        storeId: op.storeId ?? '',
        supplierId: payload.supplierId,
        direction,
        label: payload.label,
        note: payload.note,
        userId: op.userId,
        at: op.timestamp,
      })
      .execute();
    await db
      .insertInto('purchasingConsignmentMoveLines')
      .values(
        payload.lines.map((line, position) => ({
          moveId: op.entityId,
          position,
          tenantId: op.tenantId,
          itemId: line.itemId,
          qty: line.qty,
          place: 'place' in line ? line.place : 'stock',
        })),
      )
      .execute();
  };
}

/** Every item named is this supplier's Titip jual, by the judging side's records. */
async function requireConsignedBy(
  db: Db,
  op: SignedOperation,
  supplierId: string,
  step: 'consignIn' | 'takeBack',
  itemIds: readonly string[],
): Promise<void> {
  const rows = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select(['id', 'consignmentSupplierId'])
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', [...itemIds])
    .execute();
  const owner = new Map(rows.map((row) => [row.id, row.consignmentSupplierId]));
  const other = itemIds.find(
    (id) => ownershipRefusal(owner.get(id) ?? null, { step, supplierId }) !== null,
  );
  if (other !== undefined) {
    throw refuse('notConsignedHere', {
      code: 'VALIDATION_FAILED',
      details: { entityType: 'inventory_item', entityId: other },
    });
  }
}

const consignmentMoveRule =
  (step: 'consignIn' | 'takeBack'): Rule =>
  async (op, { db }) => {
    const taken = await db
      .selectFrom('purchasingConsignmentMoves')
      .select('id')
      .where('id', '=', op.entityId)
      .executeTakeFirst();
    if (taken !== undefined) throw alreadyRecorded('moveId');
    const payload = op.payload as Received | TakenBack;
    await requireSupplier(db, op, payload.supplierId);
    await requireConsignedBy(
      db,
      op,
      payload.supplierId,
      step,
      payload.lines.map((line) => line.itemId),
    );
  };

/** A take-back stands only with every one of its lines out of stock. */
const takenBackUnit: OperationUnit = {
  ...entityUnit('close'),
  async whole(op, db) {
    const { lines } = op.payload as TakenBack;
    await requireOutOfStock(db, op, { kind: 'consignment_return', id: op.entityId }, lines);
  },
};

const I = INVENTORY_PERMISSION;

export const CONSIGNMENT_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<PurchasingDatabase>>
> = {
  [PURCHASING_OP.consignmentReceived]: {
    schemaVersion: 1,
    // Closes its pieces coming into stock (inventory.stock_received), and stands only with each line.
    unit: inStockUnit('consignment_receipt', payloadLines),
    payload: consignmentReceivedPayload,
    reversal: 'Pieces received by mistake go back with purchasing.consignment_taken_back.',
    apply: moveApplier('in'),
    rule: consignmentMoveRule('consignIn'),
    permission: I.receive,
    read: I.receive,
    entityType: PURCHASING_CONSIGNMENT_ENTITY,
  },
  [PURCHASING_OP.consignmentTakenBack]: {
    schemaVersion: 1,
    // Closes its pieces leaving stock (inventory.stock_taken_back).
    unit: takenBackUnit,
    payload: consignmentTakenBackPayload,
    reversal: 'Pieces taken back by mistake are received again as Titip jual.',
    apply: moveApplier('out'),
    rule: consignmentMoveRule('takeBack'),
    permission: I.receive,
    read: I.receive,
    entityType: PURCHASING_CONSIGNMENT_ENTITY,
  },
};

function mismatch(): Error {
  return refuse('consignmentMismatch', {
    code: 'VALIDATION_FAILED',
    details: { field: 'qty', issue: 'not as the Titip jual visit lists it' },
  });
}

/** The visit's line for a movement: this item (and place), this quantity, by the same person. */
function visitLine(direction: ConsignmentDirection): StockSourceTarget['check'] {
  return async (input) => {
    const { op, sourceId, itemId, qty } = input;
    const place: StockPlace = (op.payload as { place?: StockPlace }).place ?? 'stock';
    const row = await (input.db as Kysely<PurchasingDatabase>)
      .selectFrom('purchasingConsignmentMoves as m')
      .leftJoin('purchasingConsignmentMoveLines as l', (join) =>
        join.onRef('l.moveId', '=', 'm.id').on('l.itemId', '=', itemId).on('l.place', '=', place),
      )
      .select(['m.label', 'm.userId', 'l.qty'])
      .where('m.id', '=', sourceId)
      .where('m.tenantId', '=', op.tenantId)
      .where('m.storeId', '=', op.storeId ?? '')
      .where('m.direction', '=', direction)
      .executeTakeFirst();
    if (
      row === undefined ||
      row.qty === null ||
      Number(row.qty) !== qty ||
      row.userId !== op.userId
    ) {
      throw mismatch();
    }
    return { label: row.label };
  };
}

/** Titip jual pieces coming in, as their visit lists them. */
export const consignmentReceiptSource: StockSourceTarget = { check: visitLine('in') };
/** Titip jual pieces going back to their supplier, as their visit lists them. */
export const consignmentReturnSink: StockSourceTarget = { check: visitLine('out') };

/** An item is made Titip jual only of a supplier this business keeps. */
export const supplierConsignor: ConsignorTarget = {
  async check({ op, supplierId, db }) {
    await requireSupplier(db as Db, op, supplierId);
  },
  async list({ db, tenantId }) {
    const rows = await (db as Kysely<PurchasingDatabase>)
      .selectFrom('purchasingSuppliers')
      .select(['id', 'name', 'archived'])
      .where('tenantId', '=', tenantId)
      .orderBy('name')
      .orderBy('id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      archived: Number(row.archived) === 1,
    }));
  },
};
