// The bill commands: record a supplier's nota as this store's bill, correct it, or void one entered by
// mistake. Whether each may be recorded is its op's rule (bills/rules.ts), run here before saving
// and on the server on push. What is paid on a bill is money's, not the bill's.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import {
  MAX_BILL_CHARGES,
  MAX_LINE_NAME,
  MAX_LINE_PIECES,
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_PURCHASING_NOTE,
  MAX_SUPPLIER_REF,
  MAX_UNIT_PRICE,
  PURCHASING_BILL_ENTITY,
  PURCHASING_OP,
} from '../constants.js';
import { zOptionalText } from '../../shared/optional-text.js';
import {
  billItemsQuery,
  billsWithRefQuery,
  getBillQuery,
  nextBillNumberQuery,
  type BillDetailRow,
} from './queries.js';
import { MAX_UNIT_COST } from '../../inventory/constants.js';
import { zItemPack } from '../../inventory/item-pack.js';
import { landedCosts, orderBillsQuery, priceDeliveriesOps, type LandedBill } from './landed.js';
import { zBillDay } from './operations.js';

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue });
}

const zBillDetails = z
  .object({
    supplierId: z.string().min(1),
    /** The order this nota bills, or null for one bought without an order in the app. */
    orderId: z.string().min(1).nullable().default(null),
    supplierRef: zOptionalText(MAX_SUPPLIER_REF),
    billedOn: zBillDay,
    /** When it must be paid ("tempo"); null when it is paid at once or in advance. */
    dueOn: zBillDay.nullable().default(null),
    /** Ongkir and other charges on the nota, whole rupiah. */
    charges: z.number().int().min(0).max(MAX_BILL_CHARGES).default(0),
    /** A discount taken off the whole nota, whole rupiah. */
    discount: z.number().int().min(0).max(MAX_BILL_CHARGES).default(0),
    note: zOptionalText(MAX_PURCHASING_NOTE),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().min(1),
            qty: z.number().int().min(1).max(MAX_LINE_QTY),
            unitPrice: z.number().int().min(0).max(MAX_UNIT_PRICE),
            /** The part's "Satuan beli" when `qty` counts packs; null for pieces. */
            pack: zItemPack.nullable().default(null),
          })
          .strict()
          .refine((line) => line.qty * (line.pack?.size ?? 1) <= MAX_LINE_PIECES, {
            message: 'too many pieces',
          }),
      )
      .min(1)
      .max(MAX_ORDER_LINES),
  })
  .strict();

type BillInput = z.output<typeof zBillDetails>;

/** The details as the op carries them: each part once, named as the parts list names it now. */
async function billPayload(ctx: CommandContext, input: BillInput) {
  if (input.dueOn !== null && input.dueOn < input.billedOn) {
    throw invalid('dueOn', 'due before the bill date');
  }
  const { lines } = input;
  if (new Set(lines.map((line) => line.itemId)).size !== lines.length) {
    throw invalid('lines', 'a part twice');
  }
  // The discount comes off the parts, so no part ends up costing less than nothing.
  if (input.discount > lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0)) {
    throw invalid('discount', 'discount above the parts');
  }
  // What a part comes to with its share of the charges must fit a stock price.
  const landed = landedCosts([{ charges: input.charges, discount: input.discount, lines }]);
  if ([...landed.values()].some((cost) => cost > MAX_UNIT_COST)) {
    throw invalid('charges', 'a part costs more than a stock price can be');
  }
  const items = new Map(
    (await ctx.query(billItemsQuery, { itemIds: lines.map((line) => line.itemId) })).rows.map(
      (row) => [row.id, row],
    ),
  );
  return {
    supplierId: input.supplierId,
    orderId: input.orderId,
    supplierRef: input.supplierRef,
    billedOn: input.billedOn,
    dueOn: input.dueOn,
    charges: input.charges,
    discount: input.discount,
    note: input.note,
    // A part taken off the list since is still billed: it was bought before.
    lines: lines.map((line) => {
      const item = items.get(line.itemId);
      if (item === undefined) {
        throw new DomainError('ENTITY_NOT_FOUND', {
          entityType: 'inventory_item',
          entityId: line.itemId,
        });
      }
      const { pack, ...rest } = line;
      return {
        ...rest,
        name: item.name.slice(0, MAX_LINE_NAME),
        ...(pack === null ? {} : { pack }),
      };
    }),
  };
}

/**
 * The same supplier's nota number on another standing bill is the same nota entered twice, which
 * would be owed and paid twice.
 */
async function requireNewNota(
  ctx: CommandContext,
  input: Pick<BillInput, 'supplierId' | 'supplierRef'>,
  billId: string | null,
): Promise<void> {
  if (input.supplierRef === null) return;
  const same = (
    await ctx.query(billsWithRefQuery, {
      supplierId: input.supplierId,
      supplierRef: input.supplierRef,
    })
  ).rows;
  if (same.some((bill) => bill.id !== billId)) {
    throw invalid('supplierRef', 'already recorded');
  }
}

/**
 * The deliveries' prices once this bill stands as `next` (or is withdrawn, for null): every bill
 * for its order counts, the one being changed as it will be.
 */
async function repriceOps(
  ctx: CommandContext,
  orderId: string | null,
  billId: string | null,
  next: LandedBill | null,
) {
  if (orderId === null) return [];
  const others = (await ctx.query(orderBillsQuery, { orderId, except: billId })).rows;
  return priceDeliveriesOps(ctx, orderId, next === null ? others : [...others, next]);
}

async function loadBill(ctx: CommandContext, billId: string): Promise<BillDetailRow> {
  const bill = (await ctx.query(getBillQuery, { billId })).rows[0];
  if (bill === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_BILL_ENTITY,
      entityId: billId,
    });
  }
  if (bill.status === 'void') throw invalid('billId', 'bill is void');
  return bill;
}

export const recordBillInput = zBillDetails;
export type RecordBillInput = z.input<typeof recordBillInput>;

export async function recordBillHandler(
  input: z.output<typeof recordBillInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ billId: string; billNumber: string }>> {
  const payload = await billPayload(ctx, input);
  await requireNewNota(ctx, input, null);
  const { billNumber } = (await ctx.query(nextBillNumberQuery, { deviceId: ctx.deviceId }))
    .rows[0]!;
  const billId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.billRecorded,
        entityType: PURCHASING_BILL_ENTITY,
        entityId: billId,
        payload: { ...payload, billNumber },
      }),
      ...(await repriceOps(ctx, payload.orderId, null, payload)),
    ],
    result: { billId, billNumber },
  };
}

export const recordOpeningBillInput = z
  .object({
    supplierId: z.string().min(1),
    /** The supplier's own nota number, when the nota has one. */
    supplierRef: zOptionalText(MAX_SUPPLIER_REF),
    billedOn: zBillDay,
    dueOn: zBillDay.nullable().default(null),
    /** What is still owed on it, whole rupiah. */
    amount: z.number().int().min(1).max(MAX_BILL_CHARGES),
    note: zOptionalText(MAX_PURCHASING_NOTE),
  })
  .strict();
export type RecordOpeningBillInput = z.input<typeof recordOpeningBillInput>;

/**
 * A nota the store still owed the supplier when it started on Bolusi: owed and paid like any bill,
 * with no parts, since they are already counted in the store's stock.
 */
export async function recordOpeningBillHandler(
  input: z.output<typeof recordOpeningBillInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ billId: string; billNumber: string }>> {
  if (input.dueOn !== null && input.dueOn < input.billedOn) {
    throw invalid('dueOn', 'due before the bill date');
  }
  await requireNewNota(ctx, input, null);
  const { billNumber } = (await ctx.query(nextBillNumberQuery, { deviceId: ctx.deviceId }))
    .rows[0]!;
  const billId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.openingBillRecorded,
        entityType: PURCHASING_BILL_ENTITY,
        entityId: billId,
        payload: {
          supplierId: input.supplierId,
          supplierRef: input.supplierRef,
          billedOn: input.billedOn,
          dueOn: input.dueOn,
          amount: input.amount,
          note: input.note,
          billNumber,
        },
      }),
    ],
    result: { billId, billNumber },
  };
}

export const editBillInput = zBillDetails.extend({ billId: z.string().min(1) }).strict();
export type EditBillInput = z.input<typeof editBillInput>;

export async function editBillHandler(
  input: z.output<typeof editBillInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ billId: string }>> {
  const bill = await loadBill(ctx, input.billId);
  if (bill.lines.length === 0) throw invalid('billId', 'owed before Bolusi: void it instead');
  const payload = await billPayload(ctx, input);
  const unchanged =
    bill.supplierId === payload.supplierId &&
    bill.orderId === payload.orderId &&
    bill.supplierRef === payload.supplierRef &&
    bill.billedOn === payload.billedOn &&
    bill.dueOn === payload.dueOn &&
    bill.charges === payload.charges &&
    bill.discount === payload.discount &&
    bill.note === payload.note &&
    bill.lines.length === payload.lines.length &&
    bill.lines.every((line, i) => {
      const next = payload.lines[i]!;
      return (
        line.itemId === next.itemId &&
        line.qty === next.qty &&
        line.unitPrice === next.unitPrice &&
        line.pack?.size === next.pack?.size &&
        line.pack?.name === next.pack?.name
      );
    });
  if (unchanged) throw invalid('lines', 'nothing changed');
  await requireNewNota(ctx, input, bill.id);
  // Moved to another order, the old order's deliveries go back to what its other bills say.
  const left =
    bill.orderId !== null && bill.orderId !== payload.orderId
      ? await repriceOps(ctx, bill.orderId, bill.id, null)
      : [];
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.billEdited,
        entityType: PURCHASING_BILL_ENTITY,
        entityId: bill.id,
        payload,
      }),
      ...left,
      ...(await repriceOps(ctx, payload.orderId, bill.id, payload)),
    ],
    result: { billId: bill.id },
  };
}

export const voidBillInput = z
  .object({
    billId: z.string().min(1),
    /** Why it is withdrawn: a void bill stays in the history with it. */
    reason: z.string().trim().min(1).max(MAX_PURCHASING_NOTE),
  })
  .strict();
export type VoidBillInput = z.input<typeof voidBillInput>;

export async function voidBillHandler(
  input: z.output<typeof voidBillInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ billId: string }>> {
  const bill = await loadBill(ctx, input.billId);
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.billVoided,
        entityType: PURCHASING_BILL_ENTITY,
        entityId: bill.id,
        payload: { reason: input.reason },
      }),
      ...(await repriceOps(ctx, bill.orderId, bill.id, null)),
    ],
    result: { billId: bill.id },
  };
}
