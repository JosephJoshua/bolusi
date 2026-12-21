// The Titip jual commands: count in what a supplier left ("Terima barang titip jual"), or hand back
// what did not sell ("Ambil kembali"). Each writes the visit and one stock movement per line; the
// rules (operations.ts, inventory rules.ts) decide whether they may be recorded.
import { z } from 'zod';

import {
  DomainError,
  type CommandContext,
  type CommandHandlerResult,
  type OpDraft,
} from '@bolusi/core';

import { stockReceivedOp, stockTakenBackOp } from '../../inventory/commands.js';
import { MAX_MOVEMENT_QTY, STOCK_PLACES } from '../../inventory/constants.js';
import { zOptionalText } from '../../shared/optional-text.js';
import {
  MAX_ORDER_LINES,
  MAX_PURCHASING_NOTE,
  PURCHASING_CONSIGNMENT_ENTITY,
  PURCHASING_OP,
  PURCHASING_SUPPLIER_ENTITY,
} from '../constants.js';
import { listSuppliersQuery } from '../queries.js';
import { consignmentLabel } from './operations.js';

const zQty = z.number().int().min(1).max(MAX_MOVEMENT_QTY);

export const receiveConsignmentInput = z
  .object({
    supplierId: z.string().min(1),
    note: zOptionalText(MAX_PURCHASING_NOTE),
    lines: z
      .array(z.object({ itemId: z.string().min(1), qty: zQty }).strict())
      .min(1)
      .max(MAX_ORDER_LINES),
  })
  .strict();
export type ReceiveConsignmentInput = z.input<typeof receiveConsignmentInput>;

export const takeBackConsignmentInput = z
  .object({
    supplierId: z.string().min(1),
    note: zOptionalText(MAX_PURCHASING_NOTE),
    lines: z
      .array(
        z.object({ itemId: z.string().min(1), qty: zQty, place: z.enum(STOCK_PLACES) }).strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES),
  })
  .strict();
export type TakeBackConsignmentInput = z.input<typeof takeBackConsignmentInput>;

/** How the visit reads in stock history: the supplier's name now. */
async function labelOf(ctx: CommandContext, supplierId: string): Promise<string> {
  const suppliers = await ctx.query(listSuppliersQuery, { text: '', includeArchived: true });
  const supplier = suppliers.rows.find((row) => row.id === supplierId);
  if (supplier === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_SUPPLIER_ENTITY,
      entityId: supplierId,
    });
  }
  return consignmentLabel(supplier.name);
}

export async function receiveConsignmentHandler(
  input: z.output<typeof receiveConsignmentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ moveId: string }>> {
  const label = await labelOf(ctx, input.supplierId);
  const moveId = ctx.newId();
  const source = { kind: 'consignment_receipt' as const, id: moveId, label };
  const ops: OpDraft[] = [
    ctx.op({
      type: PURCHASING_OP.consignmentReceived,
      entityType: PURCHASING_CONSIGNMENT_ENTITY,
      entityId: moveId,
      payload: { supplierId: input.supplierId, label, note: input.note, lines: input.lines },
    }),
    ...input.lines.map((line) => stockReceivedOp(ctx, { ...line, source })),
  ];
  return { ops, result: { moveId } };
}

export async function takeBackConsignmentHandler(
  input: z.output<typeof takeBackConsignmentInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ moveId: string }>> {
  const label = await labelOf(ctx, input.supplierId);
  const moveId = ctx.newId();
  const sink = { kind: 'consignment_return' as const, id: moveId, label };
  const ops: OpDraft[] = [
    ctx.op({
      type: PURCHASING_OP.consignmentTakenBack,
      entityType: PURCHASING_CONSIGNMENT_ENTITY,
      entityId: moveId,
      payload: { supplierId: input.supplierId, label, note: input.note, lines: input.lines },
    }),
    ...input.lines.map((line) => stockTakenBackOp(ctx, { ...line, sink })),
  ];
  return { ops, result: { moveId } };
}
