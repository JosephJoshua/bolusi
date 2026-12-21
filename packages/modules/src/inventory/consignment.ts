// Titip jual (product-scope.md, "Supplier warranty claims and Titip jual", 2026-12-16): goods a
// supplier leaves at the store, paid only when they are gone. An item is the business's own or one
// supplier's Titip jual, never both.
//
// Two records, one per reader (architecture.md: a table is read with one permission):
// - whose goods the item is, on the item itself, for everyone who reads stock: the badge at the
//   counter, and the stock rules that keep bought goods and Titip jual apart (rules.ts
//   `requireOwnership`);
// - the terms, each kept with when it took effect: that supplier and what a piece pays them
//   ("harga setor"). A payout is a cost, so the terms are read only with "Lihat harga beli". A new
//   payout counts from when it is set: every piece is owed at the payout in force when it left
//   (cost.ts).
//
// One command writes both, and they stand only together. An item changes hands only while the
// business holds none of it, in any store, in Rusak or on a Kiriman: pieces already here would
// otherwise turn from bought to owed, or the other way, with nothing booked.
//
// Whose goods each stock movement was is the server's word, never a phone clock's: after it accepts
// a movement of an item that is or ever was Titip jual, the server records the owner the item had
// when that movement arrived (`inventory.stock_owned`, `stockOwnedFollowUp`), by the order of its
// own log. The fold (cost.ts) owes by that record; a term's time only picks the payout, so new terms
// must be later than the item's last ones and than every movement not yet given an owner.
import { z } from 'zod';

import {
  entityUnit,
  type CommandContext,
  type CommandHandlerResult,
  type OperationDeclaration,
  type OpRule,
  type OpRuleContext,
  type ProjectionApplier,
  type ProjectionTableManifest,
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { zUuidV7 } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { chunks } from '../shared/chunks.js';
import {
  INVENTORY_CONSIGNMENT_ENTITY,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_OWNER_ENTITY,
  INVENTORY_PERMISSION,
  MAX_UNIT_COST,
  placeQty,
  STOCK_PLACES,
  type StockPlace,
} from './constants.js';
import type { ConsignmentTerm } from './cost.js';
import { ownershipRefusal } from './ownership-machine.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import type { InventoryDatabase } from './schema.js';
import { loadTransferStates } from './transfers/state.js';

type Rule = OpRule<InventoryDatabase>;
type Db = Parameters<Rule>[1]['db'];

const { refuse } = INVENTORY_REFUSALS;

/**
 * Who says a supplier can leave goods: the module that keeps suppliers (purchasing), wired at the
 * composition root as the stock sources are. Refuses unless `supplierId` is one of this business's.
 */
export interface ConsignorTarget {
  check(input: {
    readonly op: SignedOperation;
    readonly supplierId: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the owning module types its tables
    readonly db: OpRuleContext<any>['db'];
  }): Promise<void>;
  /**
   * The suppliers this device holds, to pick one from and to name whose goods an item is. Empty
   * where the device holds none: the item then reads "Titip jual" with no name.
   */
  list(input: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the owning module types its tables
    readonly db: QueryContext<any>['db'];
    readonly tenantId: string;
  }): Promise<readonly ConsignorRow[]>;
}

export interface ConsignorRow {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

/**
 * The suppliers an item can be Titip jual of, and the names of those it already is. Suppliers are
 * read with "Terima barang" (purchasing's supplier records), so nobody else is told a name.
 */
export function consignorsQuery(consignors: ConsignorTarget) {
  return {
    name: 'consignors',
    permission: INVENTORY_PERMISSION.read,
    input: z.object({}).strict(),
    handler: async (
      _input: Record<string, never>,
      qctx: QueryContext<InventoryDatabase>,
    ): Promise<QueryPage<ConsignorRow>> => ({
      rows: qctx.hasPermission(INVENTORY_PERMISSION.receive)
        ? await consignors.list({ db: qctx.db, tenantId: qctx.tenantId })
        : [],
      nextCursor: null,
    }),
  } as const;
}

/** The item is the entity. The supplier whose Titip jual it is; null makes it the business's own. */
export const itemConsignedPayload = z.object({ supplierId: zUuidV7.nullable() }).strict();

/** What a piece pays the supplier: at least a rupiah, as a buy price. */
export const zPayout = z.number().int().min(1).max(MAX_UNIT_COST);

/**
 * The item is the entity. The terms from now on: the supplier and the payout a piece, or both null
 * once the item is the business's own.
 */
export const consignmentPricedPayload = z
  .object({ supplierId: zUuidV7.nullable(), payout: zPayout.nullable() })
  .strict()
  .refine((terms) => (terms.supplierId === null) === (terms.payout === null), {
    message: 'a supplier and a payout come together',
  });

export const inventoryConsignmentTermsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    item_id: 'text',
    supplier_id: 'text',
    payout: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_CONSIGNMENT_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

const itemConsignedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const { supplierId } = op.payload as z.infer<typeof itemConsignedPayload>;
  await db
    .updateTable('inventoryItems')
    .set({ consignmentSupplierId: supplierId })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/** Each change is a row of its own, in force from the op's time, whatever order the ops fold in. */
const consignmentPricedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const terms = op.payload as z.infer<typeof consignmentPricedPayload>;
  await db
    .insertInto('inventoryConsignmentTerms')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      itemId: op.entityId,
      supplierId: terms.supplierId,
      payout: terms.payout,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

/**
 * Whether the business holds any piece of an item by the judging side's records: on a shelf or in
 * Rusak of any store (each place from its latest count on, as stock is read), or on a Kiriman not
 * yet accounted for. Stock below zero counts as held: it is not settled yet.
 */
export async function businessHolds(db: Db, tenantId: string, itemId: string): Promise<boolean> {
  const rows = await db
    .selectFrom('inventoryMovements')
    .select(['id', 'storeId', 'kind', 'qty', 'place', 'fromPlace', 'counted', 'at'])
    .where('tenantId', '=', tenantId)
    .where('itemId', '=', itemId)
    .execute();
  const ordered = rows
    .map((row) => ({ ...row, at: Number(row.at), qty: Number(row.qty) }))
    .sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at - b.at));
  const held = new Map<string, number>();
  for (const row of ordered) {
    for (const place of STOCK_PLACES) {
      const key = `${row.storeId}:${place}`;
      if (row.kind === 'counted') {
        if (row.place === place)
          held.set(key, Number(row.counted ?? (held.get(key) ?? 0) + row.qty));
      } else {
        held.set(
          key,
          (held.get(key) ?? 0) +
            placeQty(
              { qty: row.qty, place: row.place, fromPlace: row.fromPlace },
              place as StockPlace,
            ),
        );
      }
    }
  }
  if ([...held.values()].some((qty) => qty !== 0)) return true;
  const onTransfers = await db
    .selectFrom('inventoryTransferLines')
    .select('transferId')
    .distinct()
    .where('tenantId', '=', tenantId)
    .where('itemId', '=', itemId)
    .execute();
  const transfers = await loadTransferStates(
    db,
    tenantId,
    onTransfers.map((row) => row.transferId),
  );
  return [...transfers.values()].some((transfer) =>
    transfer.lines.some((line) => line.itemId === itemId && line.missing !== 0),
  );
}

async function itemOf(db: Db, op: SignedOperation) {
  const item = await db
    .selectFrom('inventoryItems as i')
    .leftJoin('inventoryCategories as c', 'c.id', 'i.categoryId')
    .select(['i.id', 'i.consignmentSupplierId', 'c.service'])
    .where('i.id', '=', op.entityId)
    .where('i.tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (item === undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: op.entityId },
    });
  }
  return item;
}

function itemConsignedRule(consignors: ConsignorTarget): Rule {
  return async (op, { db }) => {
    const { supplierId } = op.payload as z.infer<typeof itemConsignedPayload>;
    const item = await itemOf(db, op);
    const move = (holdsNone: boolean) =>
      ownershipRefusal(item.consignmentSupplierId, { step: 'switch', to: supplierId, holdsNone });
    // Named again with new terms (a new payout): nothing changes hands.
    if (move(false) === null) return;
    if (Number(item.service ?? 0) === 1) {
      throw refuse('serviceNoStock', {
        code: 'VALIDATION_FAILED',
        details: { entityType: INVENTORY_ITEM_ENTITY, entityId: op.entityId },
      });
    }
    if (supplierId !== null) await consignors.check({ op, supplierId, db });
    // Only the judging side's records say whether the business holds any (a device sees one store).
    const refusal = move(!(await businessHolds(db, op.tenantId, op.entityId)));
    if (refusal !== null) {
      throw refuse(refusal, {
        code: 'INVALID_TRANSITION',
        details: { entityType: INVENTORY_ITEM_ENTITY, entityId: op.entityId },
      });
    }
  };
}

/**
 * The terms name the supplier the item is now filed under, by the change recorded just before.
 * Their time picks the payout a piece is owed at, so it is later than the item's last terms (a
 * backdated payout would change what pieces already gone are owed at) and than every movement the
 * server has not given an owner yet (those read by the terms at their time until it has).
 */
const consignmentPricedRule: Rule = async (op, { db }) => {
  const terms = op.payload as z.infer<typeof consignmentPricedPayload>;
  const item = await itemOf(db, op);
  const refusal = ownershipRefusal(item.consignmentSupplierId, {
    step: 'setPayout',
    supplierId: terms.supplierId,
  });
  if (refusal !== null) {
    throw refuse(refusal, {
      code: 'VALIDATION_FAILED',
      details: { field: 'supplierId', issue: "not the item's Titip jual supplier" },
    });
  }
  const last = await db
    .selectFrom('inventoryConsignmentTerms')
    .select((eb) => eb.fn.max('setAt').as('at'))
    .where('tenantId', '=', op.tenantId)
    .where('itemId', '=', op.entityId)
    .executeTakeFirst();
  const unowned = await db
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryMovementOwners as o', 'o.movementId', 'm.id')
    .select((eb) => eb.fn.max('m.at').as('at'))
    .where('m.tenantId', '=', op.tenantId)
    .where('m.itemId', '=', op.entityId)
    .where('o.movementId', 'is', null)
    .executeTakeFirst();
  const latest = Math.max(
    last?.at == null ? -1 : Number(last.at),
    unowned?.at == null ? -1 : Number(unowned.at),
  );
  if (op.timestamp <= latest) {
    throw refuse('consignmentBackdated', {
      code: 'VALIDATION_FAILED',
      details: { field: 'timestamp', issue: `after ${String(latest)}` },
    });
  }
};

// ── Whose goods each movement was ────────────────────────────────────────────────────────────

/** The movement is the entity. Whose goods it was when the server judged it; null for own. */
export const stockOwnedPayload = z
  .object({ itemId: zUuidV7, supplierId: zUuidV7.nullable() })
  .strict();

export const inventoryMovementOwnersTable: ProjectionTableManifest = {
  columns: {
    movement_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    item_id: 'text',
    supplier_id: 'text',
  },
  primaryKey: ['movement_id'],
  entityType: INVENTORY_OWNER_ENTITY,
  entityIdColumn: 'movement_id',
  projectionVersion: 1,
};

/** Recorded once: the rule refuses a second, and a replay changes nothing. */
const stockOwnedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const { itemId, supplierId } = op.payload as z.infer<typeof stockOwnedPayload>;
  await db
    .deleteFrom('inventoryMovementOwners')
    .where('movementId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
  await db
    .insertInto('inventoryMovementOwners')
    .values({
      movementId: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      itemId,
      supplierId,
    })
    .execute();
};

/** The server's op log in the order it accepted ops; a device has none. */
interface JudgedOpsDatabase {
  readonly operations: {
    readonly type: string;
    readonly tenantId: string;
    readonly entityType: string;
    readonly entityId: string;
    readonly payload: unknown;
    readonly serverSeq: string | number | bigint;
  };
}

/**
 * Whose goods movement `movementId` was when the server judged it, for the server to record: the
 * supplier named by the last `inventory.item_consigned` of its item that the server accepted
 * before the movement, or null (the business's own) when that named none or the item became Titip
 * jual only later. Undefined when there is nothing to record: no such movement here, an owner
 * already recorded, or an item that never was Titip jual (its movements are the business's own
 * with no record). Server-only: it reads the op log's own order, never a phone's clock.
 */
export async function judgedOwner(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the server's database
  db: Kysely<any>,
  scope: { readonly tenantId: string; readonly storeId: string },
  movementId: string,
): Promise<{ readonly itemId: string; readonly supplierId: string | null } | undefined> {
  const inventory = db as Kysely<InventoryDatabase>;
  const movement = await inventory
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryMovementOwners as o', 'o.movementId', 'm.id')
    .select(['m.itemId', 'o.movementId as owned'])
    .where('m.id', '=', movementId)
    .where('m.tenantId', '=', scope.tenantId)
    .where('m.storeId', '=', scope.storeId)
    .executeTakeFirst();
  if (movement === undefined || movement.owned !== null) return undefined;
  const log = db as Kysely<JudgedOpsDatabase>;
  const switches = log
    .selectFrom('operations')
    .where('tenantId', '=', scope.tenantId)
    .where('type', '=', INVENTORY_OP.itemConsigned)
    .where('entityId', '=', movement.itemId);
  // Terms are written with every change of hands: none means the item never was Titip jual.
  const ever = await inventory
    .selectFrom('inventoryConsignmentTerms')
    .select('id')
    .where('tenantId', '=', scope.tenantId)
    .where('itemId', '=', movement.itemId)
    .limit(1)
    .executeTakeFirst();
  if (ever === undefined) return undefined;
  const arrived = await log
    .selectFrom('operations')
    .select((eb) => eb.fn.min('serverSeq').as('serverSeq'))
    .where('tenantId', '=', scope.tenantId)
    .where('entityType', '=', INVENTORY_MOVEMENT_ENTITY)
    .where('entityId', '=', movementId)
    .executeTakeFirst();
  if (arrived?.serverSeq == null) return undefined;
  const before = await switches
    .select('payload')
    .where('serverSeq', '<', arrived.serverSeq)
    .orderBy('serverSeq', 'desc')
    .limit(1)
    .executeTakeFirst();
  const payload = before?.payload as { readonly supplierId?: string | null } | undefined;
  return { itemId: movement.itemId, supplierId: payload?.supplierId ?? null };
}

/**
 * Only the server says whose goods a movement was, once, and only as its own log reads
 * (`judgedOwner`): a device that could write it would choose what a sold piece owes.
 */
const stockOwnedRule: Rule = async (op, ctx) => {
  const payload = op.payload as z.infer<typeof stockOwnedPayload>;
  const expected =
    ctx.bySystem === true
      ? await judgedOwner(
          ctx.db as never,
          { tenantId: op.tenantId, storeId: op.storeId ?? '' },
          op.entityId,
        )
      : undefined;
  if (
    expected === undefined ||
    expected.itemId !== payload.itemId ||
    expected.supplierId !== payload.supplierId
  ) {
    throw refuse('ownerNotYours', {
      code: 'PERMISSION_DENIED',
      details: {
        permissionId: INVENTORY_PERMISSION.setConsignment,
        issue: 'the server records it',
      },
    });
  }
};

export function consignmentOperations(
  consignors: ConsignorTarget,
): Readonly<Record<string, OperationDeclaration<InventoryDatabase>>> {
  return {
    [INVENTORY_OP.itemConsigned]: {
      schemaVersion: 1,
      // Whose goods it is and on what terms stand only together.
      unit: entityUnit('part'),
      payload: itemConsignedPayload,
      scope: 'tenant',
      reversal:
        'Reversed by another inventory.item_consigned, while the business holds none of it.',
      apply: itemConsignedApplier,
      rule: itemConsignedRule(consignors),
      permission: INVENTORY_PERMISSION.setConsignment,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_ITEM_ENTITY,
    },
    [INVENTORY_OP.consignmentPriced]: {
      schemaVersion: 1,
      unit: entityUnit('close'),
      payload: consignmentPricedPayload,
      scope: 'tenant',
      reversal: 'A later inventory.consignment_priced sets the payout from then on; history stays.',
      apply: consignmentPricedApplier,
      rule: consignmentPricedRule,
      permission: INVENTORY_PERMISSION.setConsignment,
      // A payout is a cost: only devices whose people read costs hold it.
      read: INVENTORY_PERMISSION.readCost,
      entityType: INVENTORY_CONSIGNMENT_ENTITY,
    },
    [INVENTORY_OP.stockOwned]: {
      schemaVersion: 1,
      payload: stockOwnedPayload,
      reversal: 'Final: whose goods a movement was when the server judged it does not change.',
      apply: stockOwnedApplier,
      rule: stockOwnedRule,
      // Written by the server alone (the rule); nobody is granted it by holding this.
      permission: INVENTORY_PERMISSION.setConsignment,
      // Whose goods an item is shows to everyone who reads stock, as the item's own record does.
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_OWNER_ENTITY,
    },
  };
}

export const setConsignmentInput = z
  .object({
    itemId: z.string().min(1),
    /** The supplier and the payout a piece, or null for the business's own. */
    terms: z
      .object({ supplierId: z.string().min(1), payout: zPayout })
      .strict()
      .nullable(),
  })
  .strict();
export type SetConsignmentInput = z.input<typeof setConsignmentInput>;

/** Make an item a supplier's Titip jual, change its payout, or make it the business's own again. */
export function setConsignmentHandler(
  input: z.output<typeof setConsignmentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  const supplierId = input.terms?.supplierId ?? null;
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.itemConsigned,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: input.itemId,
        payload: { supplierId },
      }),
      ctx.op({
        type: INVENTORY_OP.consignmentPriced,
        entityType: INVENTORY_CONSIGNMENT_ENTITY,
        entityId: input.itemId,
        payload: { supplierId, payout: input.terms?.payout ?? null },
      }),
    ],
    result: null,
  });
}

/** Every change of these items' terms, by item; an item that never was Titip jual has no entry. */
export async function consignmentTermsOf(
  db: ReadonlyProjectionDb<InventoryDatabase>,
  tenantId: string,
  itemIds: readonly string[],
): Promise<Map<string, ConsignmentTerm[]>> {
  const out = new Map<string, ConsignmentTerm[]>();
  for (const ids of chunks([...new Set(itemIds)])) {
    const rows = await db
      .selectFrom('inventoryConsignmentTerms')
      .select(['id', 'itemId', 'supplierId', 'payout', 'setAt'])
      .where('tenantId', '=', tenantId)
      .where('itemId', 'in', ids)
      .execute();
    for (const row of rows) {
      const list = out.get(row.itemId) ?? [];
      list.push({
        id: row.id,
        at: Number(row.setAt),
        supplierId: row.supplierId,
        payout: row.payout === null ? null : Number(row.payout),
      });
      out.set(row.itemId, list);
    }
  }
  return out;
}
