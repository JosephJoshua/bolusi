// The shop's barcode for a part with none (barcode-label.ts `shopBarcode`), recorded as its first
// label is printed at a Gudang. The code is worked out from the part's id, so the server takes no
// other: nobody picks it, and two PCs printing the same part offline record the same code.
import { z } from 'zod';

import type {
  CommandContext,
  CommandHandlerResult,
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { MAX_LABEL_PARTS, shopBarcode } from './barcode-label.js';
import { INVENTORY_ITEM_ENTITY, INVENTORY_OP, INVENTORY_PERMISSION } from './constants.js';
import { getItemQuery } from './queries.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import type { InventoryDatabase } from './schema.js';

const { refuse } = INVENTORY_REFUSALS;

/** The part is the entity; the code is the shop's for it. */
export const barcodeAssignedPayload = z
  .object({ barcode: z.string().regex(/^20\d{14}$/) })
  .strict();

function codeOf(op: SignedOperation | { readonly payload: unknown }): string {
  return (op.payload as { barcode: string }).barcode;
}

const barcodeAssignedRule: OpRule<InventoryDatabase> = async (op, { db }) => {
  if (codeOf(op) !== shopBarcode(op.entityId)) {
    throw refuse('barcodeNotShops', {
      code: 'VALIDATION_FAILED',
      details: { field: 'barcode', issue: 'not the shop code of this part' },
    });
  }
  const part = await db
    .selectFrom('inventoryItems')
    .select(['barcode'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (part === undefined) {
    throw refuse('itemNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_ITEM_ENTITY, entityId: op.entityId },
    });
  }
  // The same code twice (two PCs offline) is fine; a factory code typed in meanwhile stands.
  if (part.barcode !== null && part.barcode !== codeOf(op)) {
    throw refuse('hasBarcode', {
      code: 'VALIDATION_FAILED',
      details: { field: 'barcode', issue: 'the part has a barcode' },
    });
  }
};

const barcodeAssignedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  await db
    .updateTable('inventoryItems')
    .set({ barcode: codeOf(op), updatedBy: op.userId, updatedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('barcode', 'is', null)
    .execute();
};

/** Labels are a Gudang's: a shop's parts come labelled from it, or with a factory code. */
const GUDANGS = ['warehouse', 'warehouse_only'] as const;

export const BARCODE_OPERATIONS: Readonly<Record<string, OperationDeclaration<InventoryDatabase>>> =
  {
    [INVENTORY_OP.barcodeAssigned]: {
      schemaVersion: 1,
      payload: barcodeAssignedPayload,
      scope: 'tenant',
      reversal: 'Final: labels carrying the code are already on the parts.',
      apply: barcodeAssignedApplier,
      rule: barcodeAssignedRule,
      // Whoever takes delivered parts into stock labels them.
      permission: INVENTORY_PERMISSION.receive,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_ITEM_ENTITY,
      places: GUDANGS,
    },
  };

export const assignBarcodesInput = z
  .object({ itemIds: z.array(z.string().min(1)).min(1).max(MAX_LABEL_PARTS) })
  .strict();
export type AssignBarcodesInput = z.input<typeof assignBarcodesInput>;

/** Gives the shop's code to each of these parts that has no barcode; the rest are left as they are. */
export async function assignBarcodesHandler(
  input: z.output<typeof assignBarcodesInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ assigned: number }>> {
  const ops = [];
  for (const itemId of new Set(input.itemIds)) {
    const part = (await ctx.query(getItemQuery, { itemId })).rows[0];
    if (part === undefined || part.barcode !== null) continue;
    ops.push(
      ctx.op({
        type: INVENTORY_OP.barcodeAssigned,
        entityType: INVENTORY_ITEM_ENTITY,
        entityId: itemId,
        payload: { barcode: shopBarcode(itemId) },
      }),
    );
  }
  return { ops, result: { assigned: ops.length } };
}
