// The supplier claim commands: set warranty days, and note how a return travels. Whether each may
// be recorded is its ops' rules (operations.ts), run here before saving and on the server on push.
import { z } from 'zod';

import type { CommandContext, CommandHandlerResult } from '@bolusi/core';
import { zMediaRef } from '@bolusi/schemas';

import type { OpDraft } from '../../inventory/commands.js';
import { zCategoryId } from '../../money/categories.js';
import { moveCashHandler } from '../../money/commands.js';
import { CASH_ACCOUNT } from '../../money/constants.js';
import { zOptionalText } from '../../shared/optional-text.js';
import {
  MAX_COURIER,
  MAX_PAYMENT,
  MAX_RESI,
  PURCHASING_ITEM_WARRANTY_ENTITY,
  PURCHASING_OP,
  PURCHASING_RETURN_SHIPPING_ENTITY,
  PURCHASING_RETURN_TRACKING_ENTITY,
  PURCHASING_SUPPLIER_ENTITY,
} from '../constants.js';
import { MAX_WARRANTY_DAYS } from './claimable.js';

const zDays = z.number().int().min(1).max(MAX_WARRANTY_DAYS).nullable();

export const setSupplierWarrantyInput = z
  .object({ supplierId: z.string().min(1), days: zDays })
  .strict();
export type SetSupplierWarrantyInput = z.input<typeof setSupplierWarrantyInput>;

/** "Garansi supplier": how many days a supplier answers for what it delivers, or none. */
export function setSupplierWarrantyHandler(
  input: z.output<typeof setSupplierWarrantyInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ supplierId: string }> {
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.supplierWarrantySet,
        entityType: PURCHASING_SUPPLIER_ENTITY,
        entityId: input.supplierId,
        payload: { days: input.days },
      }),
    ],
    result: { supplierId: input.supplierId },
  };
}

export const setItemWarrantyInput = z.object({ itemId: z.string().min(1), days: zDays }).strict();
export type SetItemWarrantyInput = z.input<typeof setItemWarrantyInput>;

/** A part's own days, which win over its supplier's; none puts it back to the supplier's. */
export function setItemWarrantyHandler(
  input: z.output<typeof setItemWarrantyInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ itemId: string }> {
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.itemWarrantySet,
        entityType: PURCHASING_ITEM_WARRANTY_ENTITY,
        entityId: input.itemId,
        payload: { days: input.days },
      }),
    ],
    result: { itemId: input.itemId },
  };
}

export const noteReturnShippingInput = z
  .object({
    returnId: z.string().min(1),
    courier: zOptionalText(MAX_COURIER),
    resi: zOptionalText(MAX_RESI),
    /** The resi's photo; the proof of the shipping cost when one is paid. */
    photo: zMediaRef.nullable().default(null),
    /** Whether the courier, resi and photo are noted: only while the parts are out. */
    track: z.boolean().default(true),
    /** Shipping paid from a drawer now; null when none is, or it was paid before. */
    paid: z
      .object({
        amount: z.number().int().min(1).max(MAX_PAYMENT),
        drawer: z.string().min(1).max(60).default(CASH_ACCOUNT),
        /** The store cost's reason in Kas, naming the return. */
        reason: z.string().trim().min(1).max(300),
        category: zCategoryId.nullable().default(null),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()
  .refine((input) => input.track || input.paid !== null, {
    message: 'nothing to note',
    path: ['track'],
  })
  .refine((input) => input.paid === null || input.photo !== null, {
    message: 'a paid shipping cost carries the photo of its resi',
    path: ['photo'],
  });
export type NoteReturnShippingInput = z.input<typeof noteReturnShippingInput>;

/**
 * Note a return's courier and resi, and pay its shipping from a drawer when asked. The cost is a
 * store cost in Kas, made by Kas's own command, so the drawer's book, its limit, the owner's
 * approval and the photo all apply as for any other; the return's record follows it under its id.
 */
export async function noteReturnShippingHandler(
  input: z.output<typeof noteReturnShippingInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ returnId: string; entryId: string | null }>> {
  const ops: OpDraft[] = input.track
    ? [
        ctx.op({
          type: PURCHASING_OP.returnTracked,
          entityType: PURCHASING_RETURN_TRACKING_ENTITY,
          entityId: input.returnId,
          payload: { courier: input.courier, resi: input.resi, photo: input.photo },
        }),
      ]
    : [];
  let entryId: string | null = null;
  if (input.paid !== null) {
    const cost = await moveCashHandler(
      {
        kind: 'expense',
        amount: input.paid.amount,
        reason: input.paid.reason,
        account: null,
        drawer: input.paid.drawer,
        category: input.paid.category,
        receipt: input.photo,
        recurring: null,
        shippingOfReturn: input.returnId,
      },
      ctx,
    );
    entryId = cost.ops[0]!.entityId;
    ops.push(
      ...cost.ops,
      ctx.op({
        type: PURCHASING_OP.returnShippingPaid,
        entityType: PURCHASING_RETURN_SHIPPING_ENTITY,
        entityId: entryId,
        payload: {
          returnId: input.returnId,
          amount: input.paid.amount,
          drawer: input.paid.drawer,
        },
      }),
    );
  }
  return { ops, result: { returnId: input.returnId, entryId } };
}
