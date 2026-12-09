// Records the server writes itself, signed by the business's system device, right after it accepts
// a push (apps/server sync/system-writes.ts). Each follow-up names the record an accepted op may
// change (its subject) and what the server then writes for it. Every subject is judged once per
// push, after all of the push's ops, so two ops on one servisan never write the same money twice.
//
// - A supplier delivery counted in after its bill, or a Kiriman arrival, is priced at the cost the
//   receiving devices may not hold (owner decision 2026-12-08).
// - A servisan whose phone was let go of (Lepas HP) is charged the DP the store keeps, so it counts
//   as income instead of standing forever as money paid ahead.
// - A servisan whose phone was lost (HP hilang) is charged nothing: a charge a handover signed before
//   it is taken off, so the customer owes nothing and its DP is owed back.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { INVENTORY_COST_ENTITY, INVENTORY_OP } from './inventory/constants.js';
import { MONEY_ENTRY_ENTITY, MONEY_OP, SYSTEM_ACCOUNT } from './money/constants.js';
import { REPAIR_OP } from './repair/constants.js';
import { REPAIR_DOCUMENT_KIND, closedChargeWrite } from './repair/money-document.js';

/** The signed-core content of a record the server writes; a null entity id takes a new one. */
export interface SystemWrite {
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly schemaVersion: number;
  readonly payload: Record<string, unknown>;
}

export interface SystemFollowUp {
  readonly name: string;
  /** The record this accepted op may leave needing a write, or null. */
  subjectOf(db: Kysely<never>, op: SignedOperation): Promise<string | null>;
  /** What to write for that record now, or null when it needs nothing. */
  write(
    db: Kysely<never>,
    scope: { readonly tenantId: string; readonly storeId: string },
    subject: string,
  ): Promise<SystemWrite | null>;
}

export function stockPricingFollowUp(
  cost: (
    db: Kysely<never>,
    scope: { readonly tenantId: string; readonly storeId: string },
    movementId: string,
  ) => Promise<{ itemId: string; unitCost: number } | null>,
): SystemFollowUp {
  return {
    name: 'stock-pricing',
    subjectOf: (_db, op) =>
      Promise.resolve(op.type === INVENTORY_OP.stockReceived ? op.entityId : null),
    async write(db, scope, movementId) {
      const price = await cost(db, scope, movementId);
      if (price === null) return null;
      return {
        type: INVENTORY_OP.stockCosted,
        entityType: INVENTORY_COST_ENTITY,
        entityId: movementId,
        schemaVersion: 1,
        payload: { itemId: price.itemId, unitCost: price.unitCost },
      };
    },
  };
}

/** The ops that can change what a closed servisan (Lepas HP) keeps of its DP. */
const DOCUMENT_MONEY_OPS: ReadonlySet<string> = new Set([
  MONEY_OP.paymentReceived,
  MONEY_OP.refundPaid,
]);

export const closedChargeFollowUp: SystemFollowUp = {
  name: 'closed-charge',
  async subjectOf(db, op) {
    if (op.type === REPAIR_OP.deviceReleased || op.type === REPAIR_OP.deviceLost) {
      return op.entityId;
    }
    if (DOCUMENT_MONEY_OPS.has(op.type)) {
      const document = (op.payload as { document?: { kind?: string; id?: string } }).document;
      return document?.kind === REPAIR_DOCUMENT_KIND ? (document.id ?? null) : null;
    }
    if (op.type === MONEY_OP.paymentVoided) {
      const entry = await (
        db as unknown as Kysely<{
          moneyEntries: { id: string; documentKind: string | null; documentId: string | null };
        }>
      )
        .selectFrom('moneyEntries')
        .select(['documentKind', 'documentId'])
        .where('id', '=', op.entityId)
        .executeTakeFirst();
      return entry?.documentKind === REPAIR_DOCUMENT_KIND ? entry.documentId : null;
    }
    return null;
  },
  async write(db, scope, ticketId) {
    const write = await closedChargeWrite(db, { ...scope, documentId: ticketId });
    if (write === null) return null;
    return write.kind === 'charge'
      ? {
          type: MONEY_OP.chargeRecorded,
          entityType: MONEY_ENTRY_ENTITY,
          entityId: null,
          schemaVersion: 1,
          payload: {
            document: write.document,
            amount: write.amount,
            account: SYSTEM_ACCOUNT.keptDepositRevenue,
          },
        }
      : {
          type: MONEY_OP.chargeReduced,
          entityType: MONEY_ENTRY_ENTITY,
          entityId: null,
          schemaVersion: 1,
          payload: {
            document: write.document,
            amount: write.amount,
            reason: REDUCTION_REASON[write.reason],
          },
        };
  },
};

/** The reason the server's reduction carries: an owner gave the kept DP back, or the phone was lost. */
export const REDUCTION_REASON = {
  keptDepositReturned: 'DP dikembalikan setelah HP dilepas',
  deviceLost: 'Tagihan dibatalkan karena HP hilang',
} as const;
