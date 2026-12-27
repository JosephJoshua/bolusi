// The supplier return rules, run on the device before saving and on the server before accepting a
// push.
//
// - A return is sent by whoever buys for the store or holds "Retur ke supplier"; settling it
//   stays with the second.
// - A return names a supplier of this business, parts on its list (each once) and why they go back.
//   When it names an order, that order is this store's, placed, and from the same supplier. Its
//   number is the recording device's own (shared/device-number.ts). Its parts leave stock in the
//   same save (`inventory.stock_returned`, checked against it by stock.ts).
// - A settlement settles only parts still out on a return of this store, never more than are out:
//   two owners settling the same parts offline, the later one is refused. Out means parts that
//   really left stock for it (`inventory.stock_returned`), so a return recorded without them
//   brings nothing back and credits nothing.
// - A return recorded by mistake is cancelled whole, with why, by whoever settles returns, while
//   the supplier answered none of it. All its parts come back in the same way refused ones do.
// - Parts are settled as credited only by whoever records the store's bills: credit is money. The
//   credit note follows in the same save under the settlement's id.
// - A credit note names a supplier, and a standing bill of theirs when it lowers one. For a return
//   it names that return, which is this store's and the same supplier's, and follows the credited
//   settlement it shares an id with, by the same person. So the credit rides on the settlement's
//   check of what is still out: two owners crediting the same parts offline, the later settlement
//   is refused and so is its credit.
import type { SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import type { OpRule, OpRuleContext } from '@bolusi/core';
import { requireReversed, requireVoidReason } from '../../inventory/rules.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import {
  PURCHASING_CREDIT_ENTITY,
  PURCHASING_ORDER_ENTITY,
  PURCHASING_PERMISSION,
  PURCHASING_RETURN_ENTITY,
  PURCHASING_RETURN_SETTLEMENT_ENTITY,
  RETURN_SEND_PERMISSIONS,
  bringsStock,
  type ReturnOutcome,
} from '../constants.js';
import { storeBalances } from '../payments/balances.js';
import { requireBill } from '../payments/rules.js';
import {
  PURCHASING_REFUSALS,
  alreadyRecorded,
  requireItems,
  requireOrder,
  requireSupplier,
} from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';
import { requireDeviceNumber } from '../../shared/device-number.js';
import type { ReturnSent, ReturnSettled, SupplierCredited } from './applier.js';
import { answeredPieces, loadReturnState, type ReturnState } from './state.js';
import { returnStage, returnStepRefusal, type ReturnStep } from './machine.js';

type Rule = OpRule<PurchasingDatabase>;
type Db = Parameters<Rule>[1]['db'];

const { refuse } = PURCHASING_REFUSALS;

function payloadOf<T>(op: SignedOperation): T {
  return op.payload as unknown as T;
}

/**
 * Sending a return, and noting how it travels, is for whoever buys for the store or holds "Retur
 * ke supplier" (`RETURN_SEND_PERMISSIONS`, owner decision 2026-12-16). The op types declare a
 * permission both hold; this is the check that decides, on the device and on the server.
 */
export async function requireMaySendReturn(
  op: SignedOperation,
  holdsPermission: OpRuleContext<unknown>['holdsPermission'],
): Promise<void> {
  for (const permissionId of RETURN_SEND_PERMISSIONS) {
    if (await holdsPermission(op.userId, permissionId)) return;
  }
  throw refuse('returnSendNotAllowed', {
    code: 'PERMISSION_DENIED',
    details: { permissionId: PURCHASING_PERMISSION.buy, issue: 'buys or returns parts' },
  });
}

/** The return, in the op's store. */
export async function requireReturn(
  db: Db,
  op: SignedOperation,
  returnId: string,
): Promise<ReturnState> {
  const state = await loadReturnState(db, op.tenantId, returnId);
  if (state === undefined || state.storeId !== (op.storeId ?? '')) {
    throw refuse('returnNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_RETURN_ENTITY, entityId: returnId },
    });
  }
  return state;
}

/** Refuses `step` when the return's stage does not allow it (machine.ts). */
export function requireReturnStep(state: ReturnState, step: ReturnStep): void {
  const open = state.lines.reduce((sum, line) => sum + Math.max(0, line.open), 0);
  const refusal = returnStepRefusal(returnStage({ open }), step);
  if (refusal === null) return;
  throw refuse(refusal, {
    code: 'INVALID_TRANSITION',
    details: { entityType: PURCHASING_RETURN_ENTITY, entityId: state.id },
  });
}

/** How many of each part really left stock for a return: its `sent` movements. */
async function leftFor(
  db: Db,
  op: SignedOperation,
  returnId: string,
): Promise<Map<string, number>> {
  const rows = await (db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select(['itemId', (eb) => eb.fn.sum<number | string>('qty').as('qty')])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('useId', '=', returnId)
    .where('kind', '=', 'sent')
    .groupBy('itemId')
    .execute();
  // Parts leaving are negative movements.
  return new Map(rows.map((row) => [row.itemId, -Number(row.qty)]));
}

export const returnSentRule: Rule = async (op, { db, holdsPermission }) => {
  await requireMaySendReturn(op, holdsPermission);
  const taken = await db
    .selectFrom('purchasingReturns')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('returnId');
  const payload = payloadOf<ReturnSent>(op);
  await requireSupplier(db, op, payload.supplierId);
  await requireItems(
    db,
    op,
    payload.lines.map((line) => line.itemId),
  );
  if (payload.orderId !== null) {
    const order = await requireOrder(db, op, payload.orderId);
    if (order.status === 'draft') {
      throw refuse('orderNotPlaced', {
        details: { entityType: PURCHASING_ORDER_ENTITY, entityId: payload.orderId },
        message: `order ${order.orderNumber} is still a draft`,
      });
    }
    const { supplierId } = await db
      .selectFrom('purchasingOrders')
      .select('supplierId')
      .where('id', '=', payload.orderId)
      .where('tenantId', '=', op.tenantId)
      .executeTakeFirstOrThrow();
    if (supplierId !== payload.supplierId) {
      throw refuse('orderOtherSupplier', {
        code: 'VALIDATION_FAILED',
        details: { field: 'orderId', issue: 'ordered from another supplier' },
      });
    }
  }
  await requireDeviceNumber(db, op, {
    number: payload.returnNumber,
    prefix: 'RT-',
    table: 'purchasing_returns',
    column: 'return_number',
    notThisDevice: () =>
      refuse('returnNumberNotThisDevice', {
        code: 'VALIDATION_FAILED',
        details: { field: 'returnNumber', issue: 'not minted by this device' },
        message: `return number ${payload.returnNumber} does not belong to device ${op.deviceId}`,
      }),
    used: () =>
      refuse('returnNumberUsed', {
        code: 'VALIDATION_FAILED',
        details: { field: 'returnNumber', issue: 'already used' },
        message: `return number ${payload.returnNumber} is already used by this device`,
      }),
  });
};

/** Refuses cancelling a return twice, or one a supplier answered any of: the goods were there. */
export function requireUnanswered(
  returnId: string,
  lines: readonly Pick<ReturnState['lines'][number], 'open' | 'sent' | 'cancelled'>[],
): void {
  if (lines.every((line) => line.open === line.sent)) return;
  throw refuse(lines.some((line) => line.cancelled > 0) ? 'returnCancelled' : 'returnAnswered', {
    code: 'INVALID_TRANSITION',
    details: { entityType: PURCHASING_RETURN_ENTITY, entityId: returnId },
  });
}

/** A return is cancelled whole, with why. */
function requireWholeReturn(state: ReturnState, payload: ReturnSettled): void {
  requireUnanswered(state.id, state.lines);
  const qty = new Map(payload.lines.map((line) => [line.itemId, line.qty]));
  if (
    payload.note === null ||
    payload.lines.length !== state.lines.length ||
    state.lines.some((line) => qty.get(line.itemId) !== line.sent)
  ) {
    throw refuse('cancelIncomplete', {
      code: 'VALIDATION_FAILED',
      details: { field: 'lines', issue: 'cancelled whole and with a reason' },
    });
  }
}

/** The op's answer, if an owner already undid it. */
function undoneAnswer(db: Db, op: SignedOperation) {
  return db
    .selectFrom('purchasingReturnUndone')
    .select('storeId')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
}

export const returnSettledRule: Rule = async (op, { db, holdsPermission }) => {
  const taken = await db
    .selectFrom('purchasingReturnSettlements')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined || (await undoneAnswer(db, op)) !== undefined) {
    throw alreadyRecorded('settlementId');
  }
  const payload = payloadOf<ReturnSettled>(op);
  const state = await requireReturn(db, op, payload.returnId);
  if (payload.outcome === 'cancelled') requireWholeReturn(state, payload);
  requireReturnStep(state, 'settle');
  const left = await leftFor(db, op, payload.returnId);
  for (const line of payload.lines) {
    const out = state.lines.find((candidate) => candidate.itemId === line.itemId);
    if (out === undefined) {
      throw refuse('notOnReturn', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: 'a part the return does not hold' },
      });
    }
    const settled = answeredPieces(out);
    const open = Math.min(out.open, (left.get(line.itemId) ?? 0) - settled);
    if (line.qty > open) {
      throw refuse('moreThanOut', {
        code: 'VALIDATION_FAILED',
        details: { field: 'lines', issue: `only ${String(Math.max(0, open))} still out` },
      });
    }
  }
  // Closing pieces without the store being owed for them is a call on money, like a credit note.
  if (bringsStock(payload.outcome)) return;
  if (!(await holdsPermission(op.userId, PURCHASING_PERMISSION.bills))) {
    throw refuse('creditNotAllowed', {
      code: 'PERMISSION_DENIED',
      details: { permissionId: PURCHASING_PERMISSION.bills, issue: 'credit is money' },
    });
  }
};

export const supplierCreditedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('purchasingCredits')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('creditId');
  const payload = payloadOf<SupplierCredited>(op);
  await requireSupplier(db, op, payload.supplierId);
  if (payload.billId !== null) await requireBill(ctx, op, payload.billId, payload.supplierId);
  if (payload.returnId === null) return;
  const state = await requireReturn(db, op, payload.returnId);
  if (state.supplierId !== payload.supplierId) {
    throw refuse('returnOtherSupplier', {
      code: 'VALIDATION_FAILED',
      details: { field: 'returnId', issue: "another supplier's return" },
    });
  }
  const settlement = await db
    .selectFrom('purchasingReturnSettlements')
    .select(['returnId', 'outcome', 'userId'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (
    settlement?.returnId !== payload.returnId ||
    settlement.outcome !== 'credited' ||
    settlement.userId !== op.userId
  ) {
    throw refuse('creditMissing', {
      code: 'VALIDATION_FAILED',
      details: { entityType: PURCHASING_CREDIT_ENTITY, entityId: op.entityId },
      message: `return ${state.returnNumber} has no credited settlement for this credit note`,
    });
  }
};

/**
 * A credit note's settlement voided with it (owner decision 2026-12-11): only a credited one of this
 * store. Replaced or refused parts moved stock: `returnAnswerVoidedRule` undoes those.
 */
export const returnSettlementVoidedRule: Rule = async (op, { db }) => {
  const settlement = await db
    .selectFrom('purchasingReturnSettlements')
    .select(['outcome', 'storeId'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (settlement === undefined || settlement.storeId !== (op.storeId ?? '')) {
    // Its result went with the credit when the credit was voided: say that, not "not found".
    const credit = await db
      .selectFrom('purchasingCredits')
      .select(['storeId', 'voidedAt'])
      .where('id', '=', op.entityId)
      .where('tenantId', '=', op.tenantId)
      .executeTakeFirst();
    if (credit !== undefined && credit.storeId === (op.storeId ?? '') && credit.voidedAt !== null) {
      throw refuse('creditVoided', {
        code: 'VALIDATION_FAILED',
        details: { entityType: PURCHASING_CREDIT_ENTITY, entityId: op.entityId },
      });
    }
    throw refuse('creditNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_CREDIT_ENTITY, entityId: op.entityId },
    });
  }
  if (settlement.outcome !== 'credited') {
    throw refuse('settlementNotCredit', {
      code: 'VALIDATION_FAILED',
      details: { field: 'outcome', issue: `a ${settlement.outcome} settlement has no credit` },
    });
  }
};

/** Refuses undoing an answer that is not here, was undone already, or is a credit note's. */
export function requireStandingAnswer(
  settlementId: string,
  answer: { readonly outcome: string } | undefined,
  undone: boolean,
): asserts answer is { readonly outcome: Exclude<ReturnOutcome, 'credited' | 'cancelled'> } {
  if (undone) {
    throw refuse('answerUndone', {
      code: 'VALIDATION_FAILED',
      details: { field: 'settlementId', issue: 'already undone' },
    });
  }
  if (answer === undefined) {
    throw refuse('answerNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY, entityId: settlementId },
    });
  }
  if (answer.outcome === 'cancelled') {
    throw refuse('returnCancelled', {
      code: 'VALIDATION_FAILED',
      details: { field: 'outcome', issue: 'the return was cancelled' },
    });
  }
  if (answer.outcome === 'credited') {
    throw refuse('answerIsCredit', {
      code: 'VALIDATION_FAILED',
      details: { field: 'outcome', issue: 'undone with its credit note' },
    });
  }
}

/**
 * An answer entered wrong (Diganti for Ditolak, 3 for 2) is undone by an owner, once, with why,
 * after the parts it brought in were taken back out of stock. A credited one goes with its credit
 * note instead.
 */
export const returnAnswerVoidedRule: Rule = async (op, { db }) => {
  requireVoidReason(op);
  const answer = await db
    .selectFrom('purchasingReturnSettlements')
    .select(['outcome', 'at'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .executeTakeFirst();
  const undone = await undoneAnswer(db, op);
  requireStandingAnswer(op.entityId, answer, undone?.storeId === (op.storeId ?? ''));
  // Changes are read in the order of their clocks: an undo dated before its answer would find
  // nothing to undo, and leave the answer standing with its parts gone.
  if (op.timestamp <= Number(answer.at)) {
    throw refuse('answerBackdated', {
      code: 'VALIDATION_FAILED',
      details: { field: 'timestamp', issue: 'before the answer it undoes' },
    });
  }
  const unbilled = payloadOf<{ readonly unbilled?: true }>(op).unbilled === true;
  if (unbilled !== (answer.outcome === 'unbilled')) {
    throw refuse('answerNotFound', {
      code: 'VALIDATION_FAILED',
      details: { field: 'unbilled', issue: `the answer is ${answer.outcome}` },
    });
  }
  // It brought nothing in, so nothing leaves again.
  if (unbilled) return;
  const lines = await db
    .selectFrom('purchasingReturnSettlementLines')
    .select(['itemId', 'qty'])
    .where('tenantId', '=', op.tenantId)
    .where('settlementId', '=', op.entityId)
    .execute();
  await requireReversed(
    db as unknown as Kysely<InventoryDatabase>,
    op,
    lines.map((line) => ({ itemId: line.itemId, qty: Number(line.qty) })),
  );
};

/**
 * A credit note entered wrong is voided by whoever records the bills, with why, while the supplier
 * has not given its money back: voiding one already refunded would leave the store's credit with
 * them below nothing. A bill it lowered owes that much again.
 */
export const supplierCreditVoidedRule: Rule = async (op, { db }) => {
  const credit = await db
    .selectFrom('purchasingCredits')
    .select(['supplierId', 'storeId', 'voidedAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (credit === undefined || credit.storeId !== (op.storeId ?? '')) {
    throw refuse('creditNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: PURCHASING_CREDIT_ENTITY, entityId: op.entityId },
    });
  }
  if (credit.voidedAt !== null) {
    throw refuse('creditVoided', {
      code: 'VALIDATION_FAILED',
      details: { entityType: PURCHASING_CREDIT_ENTITY, entityId: op.entityId },
    });
  }
  const after = await storeBalances(
    { db, tenantId: op.tenantId, storeId: op.storeId ?? '' },
    [credit.supplierId],
    { withoutCredit: op.entityId },
  );
  if ((after.creditLeft.get(credit.supplierId) ?? 0) < 0) {
    throw refuse('creditRefunded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'creditId', issue: 'the supplier already gave this credit back' },
    });
  }
};
