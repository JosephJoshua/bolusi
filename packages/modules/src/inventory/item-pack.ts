// "Satuan beli": how a part comes from the supplier, such as a "Dus" of 12. Stock, sales and
// counts stay in pieces; a nota or an order may be written in packs, each worth `size` pieces
// (owner decision 2026-12-11: buy by the box, sell by the piece). One pack per part, changed or
// taken off by whoever keeps the part list; a nota already written keeps the size it was written at.
import { z } from 'zod';

import type {
  CommandContext,
  CommandHandlerResult,
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
} from '@bolusi/core';

import { INVENTORY_ITEM_ENTITY, INVENTORY_OP, INVENTORY_PERMISSION } from './constants.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import type { InventoryDatabase } from './schema.js';

const { refuse } = INVENTORY_REFUSALS;

/** A pack holds at least two pieces; a lorry-load is not a pack. */
export const MAX_PACK_SIZE = 10_000;
export const MAX_PACK_NAME = 20;
/** The names stores use, offered first; any other may be typed. */
export const PACK_NAMES = ['Dus', 'Pak', 'Box', 'Lusin', 'Kodi'] as const;

export const zPackSize = z.number().int().min(2).max(MAX_PACK_SIZE);

export const zItemPack = z
  .object({ name: z.string().trim().min(1).max(MAX_PACK_NAME), size: zPackSize })
  .strict();
export type ItemPack = z.infer<typeof zItemPack>;

/** The part is the entity; null takes its pack off. */
export const itemPackSetPayload = z.object({ pack: zItemPack.nullable() }).strict();
type ItemPackSetPayload = z.infer<typeof itemPackSetPayload>;

const itemPackSetRule: OpRule<InventoryDatabase> = async (op, { db }) => {
  const part = await db
    .selectFrom('inventoryItems')
    .select(['id'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (part === undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: op.entityId },
    });
  }
};

const itemPackSetApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const { pack } = op.payload as ItemPackSetPayload;
  await db
    .updateTable('inventoryItems')
    .set({ packName: pack?.name ?? null, packSize: pack?.size ?? null })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

export const ITEM_PACK_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<InventoryDatabase>>
> = {
  [INVENTORY_OP.itemPackSet]: {
    schemaVersion: 1,
    payload: itemPackSetPayload,
    scope: 'tenant',
    reversal: 'Reversed by setting the earlier pack again, or none.',
    apply: itemPackSetApplier,
    rule: itemPackSetRule,
    permission: INVENTORY_PERMISSION.manageItems,
    read: INVENTORY_PERMISSION.read,
    entityType: INVENTORY_ITEM_ENTITY,
  },
};

export const setItemPackInput = z
  .object({ itemId: z.string().min(1), pack: zItemPack.nullable() })
  .strict();
export type SetItemPackInput = z.input<typeof setItemPackInput>;

export function setItemPackHandler(
  input: z.output<typeof setItemPackInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<null>> {
  return Promise.resolve({
    ops: [
      ctx.op({
        type: INVENTORY_OP.itemPackSet,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: input.itemId,
        payload: { pack: input.pack },
      }),
    ],
    result: null,
  });
}

/** A part's pack as its row stores it: both columns set, or none. */
export function packOf(row: {
  readonly packName: string | null;
  readonly packSize: number | string | null;
}): ItemPack | null {
  return row.packName === null || row.packSize === null
    ? null
    : { name: row.packName, size: Number(row.packSize) };
}
