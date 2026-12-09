// Money a supplier gave back ("Terima uang dari supplier", owner decision 2026-12-09): the store's
// credit with them, paid out in cash or by transfer into one of the store's drawers or bank
// accounts. It lowers that credit (balances.ts). Into a drawer it shows in Kas as money coming in;
// into a bank account it goes to the owners' book (money payout-book.ts), as a bank supplier
// payment does, so store devices never hold it.
//
// One command records both sides as one unit (core op-units.ts): money's side first
// (`money.supplier_refunded`, or `money.owner_supplier_refunded` for a bank), under the refund's id,
// then this record, whose rule requires it exactly. The rule holds it
// to the credit the store still has with the supplier, judged on the server's own records, so two
// devices offline never take the same credit twice. The owner's decision, as paying a supplier is.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import {
  entityUnit,
  type CommandContext,
  type CommandHandlerResult,
  type OpRule,
  type OperationDeclaration,
  type ProjectionApplier,
  type ProjectionOperation,
  type ProjectionTableManifest,
} from '@bolusi/core';
import { zUuidV7, type SignedOperation } from '@bolusi/schemas';

import { MONEY_ENTRY_ENTITY } from '../../money/constants.js';
import { payoutBookOps } from '../../money/payout-book.js';
import type { MoneyPayoutSource } from '../../money/payouts.js';
import { payoutEntryMatches } from '../../money/rules.js';
import type { MoneyDatabase } from '../../money/schema.js';
import { zOptionalPayloadText, zOptionalText } from '../../shared/optional-text.js';
import {
  MAX_PAYMENT,
  MAX_PAYMENT_REFERENCE,
  MAX_PURCHASING_NOTE,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
  PURCHASING_REFUND_ENTITY,
} from '../constants.js';
import { PURCHASING_REFUSALS, alreadyRecorded, requireSupplier } from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';
import { storeBalances } from './balances.js';
import { requireSource } from './rules.js';

type Rule = OpRule<PurchasingDatabase>;
type Applier = ProjectionApplier<PurchasingDatabase>;

const { refuse } = PURCHASING_REFUSALS;

/** Into the drawer or a store bank account: never the owner's own money, which Kas does not hold. */
export const zRefundAccount = z.union([
  z.literal('cash'),
  z.string().regex(/^account:[0-9a-f-]{36}$/),
]);

export const supplierRefundedPayload = z
  .object({
    supplierId: zUuidV7,
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    account: zRefundAccount,
    reference: zOptionalPayloadText(MAX_PAYMENT_REFERENCE),
    note: zOptionalPayloadText(MAX_PURCHASING_NOTE),
  })
  .strict();
type RefundDetails = z.infer<typeof supplierRefundedPayload>;

export const purchasingRefundsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    supplier_id: 'text',
    amount: 'integer',
    account: 'text',
    reference: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_REFUND_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const supplierRefundedApplier: Applier = async (db, op: ProjectionOperation) => {
  const payload = op.payload as unknown as RefundDetails;
  await db
    .insertInto('purchasingRefunds')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      // Store-scoped, so the store is always stamped.
      storeId: op.storeId ?? '',
      supplierId: payload.supplierId,
      amount: payload.amount,
      account: payload.account,
      reference: payload.reference,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
    })
    .execute();
};

/** The credit the store still has with a supplier, by the judging side's records. */
export async function creditWith(
  db: Kysely<PurchasingDatabase>,
  op: Pick<SignedOperation, 'tenantId' | 'storeId'>,
  supplierId: string,
): Promise<number> {
  const { credit } = await storeBalances({ db, tenantId: op.tenantId, storeId: op.storeId ?? '' }, [
    supplierId,
  ]);
  return credit.get(supplierId) ?? 0;
}

export const supplierRefundedRule: Rule = async (op, ctx) => {
  const { db } = ctx;
  const taken = await db
    .selectFrom('purchasingRefunds')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('refundId');
  const payload = op.payload as unknown as RefundDetails;
  await requireSupplier(db, op, payload.supplierId);
  await requireSource(ctx, op, payload.account);
  const credit = await creditWith(db, op, payload.supplierId);
  if (payload.amount > credit) {
    throw refuse('aboveCredit', {
      code: 'VALIDATION_FAILED',
      details: { field: 'amount', issue: `at most ${String(credit)}` },
    });
  }
  const moneyDb = db as unknown as Kysely<MoneyDatabase>;
  const money = {
    kind: 'supplier_refunded' as const,
    amount: payload.amount,
    account: payload.account,
  };
  if (!(await payoutEntryMatches(moneyDb, op, money))) {
    throw refuse('moneyNotRecorded', {
      code: 'VALIDATION_FAILED',
      details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
    });
  }
};

export const REFUND_OPERATIONS: Readonly<Record<string, OperationDeclaration<PurchasingDatabase>>> =
  {
    [PURCHASING_OP.supplierRefunded]: {
      schemaVersion: 1,
      unit: entityUnit('close'),
      payload: supplierRefundedPayload,
      reversal:
        'Final: money that came back stays recorded; pay the supplier again if it was wrong.',
      apply: supplierRefundedApplier,
      rule: supplierRefundedRule,
      permission: PURCHASING_PERMISSION.paySuppliers,
      read: PURCHASING_PERMISSION.bills,
      entityType: PURCHASING_REFUND_ENTITY,
    },
  };

/** Money's side: only who pays suppliers records it, and it is never cancelled. */
export const supplierRefundPayout: MoneyPayoutSource = {
  permission: PURCHASING_PERMISSION.paySuppliers,
  voidPermission: PURCHASING_PERMISSION.paySuppliers,
  // Only the owners read the refund, so money into a bank stays off store devices too.
  ownerBook: true,
};

export const receiveSupplierRefundInput = z
  .object({
    supplierId: z.string().min(1),
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    account: zRefundAccount,
    reference: zOptionalText(MAX_PAYMENT_REFERENCE),
    note: zOptionalText(MAX_PURCHASING_NOTE),
  })
  .strict();
export type ReceiveSupplierRefundInput = z.input<typeof receiveSupplierRefundInput>;

/** "Terima uang dari supplier": the money's side first, then the refund that requires it. */
export async function receiveSupplierRefundHandler(
  input: z.output<typeof receiveSupplierRefundInput>,
  ctx: CommandContext,
): Promise<CommandHandlerResult<{ refundId: string }>> {
  const refundId = ctx.newId();
  // Into a drawer it shows in Kas; into a bank account only in the owners' book.
  const book = await payoutBookOps(ctx, 'supplier_refunded', input.account);
  return {
    ops: [
      ctx.op({
        type: book.record,
        entityType: book.entityType,
        entityId: refundId,
        payload: { amount: input.amount, account: input.account },
      }),
      ctx.op({
        type: PURCHASING_OP.supplierRefunded,
        entityType: PURCHASING_REFUND_ENTITY,
        entityId: refundId,
        payload: {
          supplierId: input.supplierId,
          amount: input.amount,
          account: input.account,
          reference: input.reference,
          note: input.note,
        },
      }),
    ],
    result: { refundId },
  };
}
