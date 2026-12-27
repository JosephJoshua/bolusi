// The supplier return commands: send parts back to a supplier, and record what came of them. Each
// writes the return's own record and, in the same save, the stock it moves (inventory's movement
// ops), so stock never moves without its return saying so. Whether each may be recorded is its
// ops' rules, run here before saving and on the server on push.
import { z } from 'zod';

import { DomainError, type CommandContext, type CommandHandlerResult } from '@bolusi/core';

import { receiptReversedOp, stockReceivedOp, type OpDraft } from '../../inventory/commands.js';
import {
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  STOCK_PLACES,
} from '../../inventory/constants.js';
import { getItemQuery } from '../../inventory/queries.js';
import { zOptionalText } from '../../shared/optional-text.js';
import {
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  MAX_RETURN_REASON,
  PURCHASING_CREDIT_ENTITY,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
  PURCHASING_RETURN_ENTITY,
  PURCHASING_RETURN_SETTLEMENT_ENTITY,
  RETURN_ANSWERS,
  bringsStock,
  type StockOutcome,
} from '../constants.js';
import { requireStandingAnswer, requireUnanswered } from './rules.js';
import { answerStock } from './state.js';
import { getReturnQuery, nextReturnNumberQuery, type ReturnDetailRow } from './queries.js';

function invalid(field: string, issue: string): DomainError {
  return new DomainError('VALIDATION_FAILED', { field, issue });
}

/** Lines with a quantity, each part once. */
function counted<T extends { readonly itemId: string; readonly qty: number }>(lines: readonly T[]) {
  const kept = lines.filter((line) => line.qty > 0);
  if (kept.length === 0) throw invalid('lines', 'nothing to record');
  if (new Set(kept.map((line) => line.itemId)).size !== kept.length) {
    throw invalid('lines', 'a part twice');
  }
  return kept;
}

// ── send ───────────────────────────────────────────────────────────────────────────────────────

export const sendReturnInput = z
  .object({
    supplierId: z.string().min(1),
    /** The order the parts came on, when known. */
    orderId: z.string().min(1).nullable().default(null),
    reason: z.string().trim().min(1).max(MAX_RETURN_REASON),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().min(1),
            qty: z.number().int().min(0).max(MAX_LINE_QTY),
            /** Where the parts are kept now: good stock, or Rusak. */
            place: z.enum(STOCK_PLACES).default('rusak'),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES),
  })
  .strict();

/**
 * Send parts back to a supplier: they leave the store's stock (or Rusak) at once and wait with the
 * supplier until the return is settled. Never more than the place holds here.
 */
export async function sendReturnHandler(
  input: z.output<typeof sendReturnInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ returnId: string; returnNumber: string }>> {
  const lines = [];
  for (const line of counted(input.lines)) {
    const item = (await ctx.query(getItemQuery, { itemId: line.itemId })).rows[0];
    if (item === undefined) {
      throw new DomainError('ENTITY_NOT_FOUND', {
        entityType: 'inventory_item',
        entityId: line.itemId,
      });
    }
    const held = line.place === 'rusak' ? item.rusak : item.onHand;
    if (line.qty > held) throw invalid('lines', `at most ${String(Math.max(0, held))} here`);
    lines.push({
      itemId: line.itemId,
      name: item.name.slice(0, 200),
      qty: line.qty,
      place: line.place,
    });
  }
  const { returnNumber } = (await ctx.query(nextReturnNumberQuery, { deviceId: ctx.deviceId }))
    .rows[0]!;
  const returnId = ctx.newId();
  const sink = { kind: 'supplier_return' as const, id: returnId, label: returnNumber };
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.returnSent,
        entityType: PURCHASING_RETURN_ENTITY,
        entityId: returnId,
        payload: {
          returnNumber,
          supplierId: input.supplierId,
          orderId: input.orderId,
          reason: input.reason,
          lines,
        },
      }),
      ...lines.map((line): OpDraft =>
        ctx.op({
          type: INVENTORY_OP.stockReturned,
          entityType: INVENTORY_MOVEMENT_ENTITY,
          entityId: ctx.newId(),
          payload: { itemId: line.itemId, qty: line.qty, place: line.place, sink },
        }),
      ),
    ],
    result: { returnId, returnNumber },
  };
}

// ── settle ─────────────────────────────────────────────────────────────────────────────────────

export const settleReturnInput = z
  .object({
    returnId: z.string().min(1),
    outcome: z.enum(RETURN_ANSWERS),
    lines: z
      .array(
        z
          .object({ itemId: z.string().min(1), qty: z.number().int().min(0).max(MAX_LINE_QTY) })
          .strict(),
      )
      .min(1)
      .max(MAX_ORDER_LINES),
    note: zOptionalText(MAX_PURCHASING_NOTE),
    /** For `credited`: the supplier's credit note. */
    credit: z
      .object({
        amount: z.number().int().min(1).max(MAX_PAYMENT),
        /** The bill it lowers, or null to hold as the supplier's credit. */
        billId: z.string().min(1).nullable().default(null),
        reference: zOptionalText(MAX_PAYMENT_REFERENCE),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict();

async function loadReturn(ctx: CommandContext, returnId: string): Promise<ReturnDetailRow> {
  const found = (await ctx.query(getReturnQuery, { returnId })).rows[0];
  if (found === undefined) {
    throw new DomainError('ENTITY_NOT_FOUND', {
      entityType: PURCHASING_RETURN_ENTITY,
      entityId: returnId,
    });
  }
  return found;
}

/**
 * Record what came of some of a return's parts. A replacement comes into stock; refused parts go
 * back where they were kept; credited parts close with the supplier's credit note, which lowers a
 * bill or is held as the supplier's credit (only for whoever records the store's bills).
 */
export async function settleReturnHandler(
  input: z.output<typeof settleReturnInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ settlementId: string }>> {
  const found = await loadReturn(ctx, input.returnId);
  const lines = counted(input.lines);
  for (const line of lines) {
    const out = found.lines.find((candidate) => candidate.itemId === line.itemId);
    if (out === undefined) throw invalid('lines', 'not on this return');
    if (line.qty > out.open) throw invalid('lines', `at most ${String(out.open)} still out`);
  }
  const credited = input.outcome === 'credited';
  if (credited !== (input.credit !== null)) {
    throw invalid('credit', credited ? 'the credit note is missing' : 'only for credited parts');
  }
  if (
    !bringsStock(input.outcome) &&
    !ctx.colleagueHasPermission(ctx.userId, PURCHASING_PERMISSION.bills)
  ) {
    throw new DomainError('PERMISSION_DENIED', { permissionId: PURCHASING_PERMISSION.bills });
  }
  const settlementId = ctx.newId();
  const ops: OpDraft[] = [];
  ops.push(
    ctx.op({
      type: PURCHASING_OP.returnSettled,
      entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
      entityId: settlementId,
      payload: {
        returnId: found.id,
        outcome: input.outcome,
        note: input.note,
        lines: lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
      },
    }),
  );
  if (input.credit !== null) {
    // After the settlement, whose check of what is still out the credit's rule rides on.
    ops.push(
      ctx.op({
        type: PURCHASING_OP.supplierCredited,
        entityType: PURCHASING_CREDIT_ENTITY,
        entityId: settlementId,
        payload: {
          supplierId: found.supplierId,
          billId: input.credit.billId,
          returnId: found.id,
          amount: input.credit.amount,
          reference: input.credit.reference,
          note: input.note,
        },
      }),
    );
  }
  if (bringsStock(input.outcome)) {
    ops.push(...stockBack(ctx, found, settlementId, input.outcome, lines));
  }
  return { ops, result: { settlementId } };
}

/** What an outcome brings into the store. */
function stockBack(
  ctx: CommandContext,
  found: ReturnDetailRow,
  settlementId: string,
  outcome: StockOutcome,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
): OpDraft[] {
  return answerStock(outcome, lines, found.lines).map(({ kind, ...line }) =>
    stockReceivedOp(ctx, {
      ...line,
      source: { kind, id: settlementId, label: found.returnNumber },
    }),
  );
}

export const cancelReturnInput = z
  .object({
    returnId: z.string().min(1),
    reason: z.string().trim().min(1).max(MAX_RETURN_REASON),
  })
  .strict();

/**
 * Cancel a return recorded by mistake, whose goods never went to the supplier: all of it is back
 * where it was kept, at what it left at, and the return stays in the list as cancelled.
 */
export async function cancelReturnHandler(
  input: z.output<typeof cancelReturnInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ settlementId: string }>> {
  const found = await loadReturn(ctx, input.returnId);
  requireUnanswered(found.id, found.lines);
  const lines = found.lines.map((line) => ({ itemId: line.itemId, qty: line.sent }));
  const settlementId = ctx.newId();
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.returnSettled,
        entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
        entityId: settlementId,
        payload: { returnId: found.id, outcome: 'cancelled', note: input.reason, lines },
      }),
      ...stockBack(ctx, found, settlementId, 'cancelled', lines),
    ],
    result: { settlementId },
  };
}

export const undoReturnAnswerInput = z
  .object({
    returnId: z.string().min(1),
    settlementId: z.string().min(1),
    reason: z.string().trim().min(1).max(MAX_RETURN_REASON),
  })
  .strict();

/**
 * Undo an answer entered wrong, Diganti, Ditolak or Tidak ditagih (owners): what it brought in leaves stock (or
 * Rusak) again and the parts are out at the supplier, to be answered anew. The rules refuse it once
 * the parts moved on.
 */
export async function undoReturnAnswerHandler(
  input: z.output<typeof undoReturnAnswerInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ settlementId: string }>> {
  const found = await loadReturn(ctx, input.returnId);
  const answer = found.settlements.find((row) => row.id === input.settlementId);
  const undone = found.undone.some((row) => row.id === input.settlementId);
  requireStandingAnswer(input.settlementId, answer, undone);
  const unbilled = answer.outcome === 'unbilled';
  const lines = unbilled ? [] : answerStock(answer.outcome, answer.lines, found.lines);
  return {
    // The parts leave stock first: the undo requires them (rules requireReversed).
    ops: [
      ...lines.map(({ kind, ...line }) =>
        receiptReversedOp(ctx, {
          ...line,
          source: { kind, id: input.settlementId, label: found.returnNumber },
        }),
      ),
      ctx.op({
        type: PURCHASING_OP.returnAnswerVoided,
        entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
        entityId: input.settlementId,
        payload: { reason: input.reason, ...(unbilled ? { unbilled: true } : {}) },
      }),
    ],
    result: { settlementId: input.settlementId },
  };
}

export const voidSupplierCreditInput = z
  .object({ creditId: z.string().min(1), reason: z.string().trim().min(1).max(MAX_RETURN_REASON) })
  .strict();

/**
 * Void a credit note entered wrong (Rp 3.500.000 for 350.000), with why: the settlement it closed
 * parts with goes with it, so those parts are out at the supplier again and are settled anew with
 * the right credit. Refused once the supplier gave that credit back (returns/rules.ts).
 */
export function voidSupplierCreditHandler(
  input: z.output<typeof voidSupplierCreditInput>,
  ctx: CommandContext,
): CommandHandlerResult<{ creditId: string }> {
  const payload = { reason: input.reason };
  return {
    ops: [
      ctx.op({
        type: PURCHASING_OP.returnSettlementVoided,
        entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
        entityId: input.creditId,
        payload,
      }),
      ctx.op({
        type: PURCHASING_OP.supplierCreditVoided,
        entityType: PURCHASING_CREDIT_ENTITY,
        entityId: input.creditId,
        payload,
      }),
    ],
    result: { creditId: input.creditId },
  };
}
