// Records the server writes itself, signed by the business's system device, right after it accepts
// a push (apps/server sync/system-writes.ts). Each follow-up names the record an accepted op may
// change (its subject) and what the server then writes for it. Every subject is judged once per
// push, after all of the push's ops, so two ops on one servisan never write the same money twice.
//
// - A supplier delivery is priced from its bill at the cost the receiving devices may not hold,
//   whichever reaches the server first: the delivery after its bill, or the bill (entered offline)
//   after the delivery. A Kiriman arrival is priced at the sender's average, when it arrives or
//   once the sender's part gets a price (owner decision 2026-12-08), or at the harga kirim a Gudang's
//   owner sets for a line that arrived with no price. Only a missing price is filled.
// - A stock movement of an item that is or ever was Titip jual is given the owner the item had when
//   the movement arrived, by the order of the server's own log, so no phone clock decides whether a
//   sold piece is owed to a supplier (inventory consignment.ts `judgedOwner`).
// - A servisan whose phone was let go of (Lepas HP) is charged the DP the store keeps, so it counts
//   as income instead of standing forever as money paid ahead.
// - A servisan whose phone was lost (HP hilang) is charged nothing: a charge a handover signed before
//   it is taken off, so the customer owes nothing and its DP is owed back.
// - A servisan done for another store of the business (Servis di luar) says there what it came to: the
//   bill is told again when it changes after the handover, and taken back when the phone is in the
//   store again or lost.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { judgedOwner } from './inventory/consignment.js';
import {
  FROZEN_SEND_KINDS,
  INVENTORY_COST_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  INVENTORY_OWNER_ENTITY,
} from './inventory/constants.js';
import {
  unfrozenSendsFrom,
  unpricedArrivalsFrom,
  unpricedArrivalsOf,
} from './inventory/transfers/sources.js';
import { MONEY_ENTRY_ENTITY, MONEY_OP, SYSTEM_ACCOUNT } from './money/constants.js';
import { PURCHASING_OP } from './purchasing/constants.js';
import { billDeliveries } from './purchasing/stock-source.js';
import { REPAIR_OP, REPAIR_STORE_JOB_ENTITY } from './repair/constants.js';
import { REPAIR_DOCUMENT_KIND, closedChargeWrite } from './repair/money-document.js';
import { ticketBilled } from './repair/rules.js';
import type { RepairDatabase } from './repair/schema.js';
import { storeJobSaid } from './repair/store-jobs.js';

/** The signed-core content of a record the server writes; a null entity id takes a new one. */
export interface SystemWrite {
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly schemaVersion: number;
  readonly payload: Record<string, unknown>;
}

/** A record a follow-up may write for, in the store that holds it. */
export interface FollowUpSubject {
  readonly storeId: string;
  readonly subject: string;
}

export interface SystemFollowUp {
  readonly name: string;
  /**
   * The records this accepted op may leave needing a write, each in its store. The server asks it
   * of its own writes too, so a write that leaves another record needing one (a delivery priced from
   * its bill, then the Kiriman that took its parts on) is followed up in the same push.
   */
  subjectsOf(db: Kysely<never>, op: SignedOperation): Promise<readonly FollowUpSubject[]>;
  /** What to write for that record now, or null when it needs nothing. */
  write(
    db: Kysely<never>,
    scope: { readonly tenantId: string; readonly storeId: string },
    subject: string,
  ): Promise<SystemWrite | null>;
}

/** The ops that change what the bills say an order's deliveries cost. */
const BILL_OPS: ReadonlySet<string> = new Set([
  PURCHASING_OP.billRecorded,
  PURCHASING_OP.billEdited,
  PURCHASING_OP.billVoided,
]);
/** The ops that give a part a cost in a store, which its Kiriman arrivals elsewhere come in at. */
const COST_OPS: ReadonlySet<string> = new Set([
  INVENTORY_OP.stockCosted,
  INVENTORY_OP.openingCostSet,
]);

export function stockPricingFollowUp(
  cost: (
    db: Kysely<never>,
    scope: { readonly tenantId: string; readonly storeId: string },
    movementId: string,
  ) => Promise<{ itemId: string; unitCost: number; totalCost: number | null } | null>,
): SystemFollowUp {
  const movements = (rows: readonly { storeId: string; movementId: string }[]) =>
    rows.map((row) => ({ storeId: row.storeId, subject: row.movementId }));
  return {
    name: 'stock-pricing',
    async subjectsOf(db, op) {
      if (op.storeId === null) return [];
      if (op.type === INVENTORY_OP.stockReceived) {
        return [{ storeId: op.storeId, subject: op.entityId }];
      }
      // A Kiriman's or a return's parts leaving: their cost is frozen as they leave.
      if (op.type === INVENTORY_OP.stockSent || op.type === INVENTORY_OP.stockReturned) {
        const { sink } = op.payload as { readonly sink: { readonly kind: string } };
        return FROZEN_SEND_KINDS.includes(sink.kind)
          ? [{ storeId: op.storeId, subject: op.entityId }]
          : [];
      }
      // A bill prices the deliveries of its order, over a price typed at receiving.
      if (BILL_OPS.has(op.type)) {
        return movements(await billDeliveries(db, op.tenantId, op.entityId));
      }
      // A part priced in a store prices its arrivals elsewhere that still wait for the sender's cost,
      // and a delivery priced by hand after its bill goes back to the bill's price.
      if (COST_OPS.has(op.type)) {
        const { itemId } = op.payload as { readonly itemId: string };
        const sender = { tenantId: op.tenantId, storeId: op.storeId, itemId };
        // Its Kiriman sends that left with no average are frozen first, then their arrivals priced.
        const arrivals = movements([
          ...(await unfrozenSendsFrom(db, sender)),
          ...(await unpricedArrivalsFrom(db, sender)),
        ]);
        return op.type === INVENTORY_OP.stockCosted
          ? [{ storeId: op.storeId, subject: op.entityId }, ...arrivals]
          : arrivals;
      }
      // A Gudang owner's harga kirim prices that line's arrivals that came in with no price.
      if (op.type === INVENTORY_OP.transferPriced) {
        const { itemId } = op.payload as { readonly itemId: string };
        return movements(
          await unpricedArrivalsOf(db, { tenantId: op.tenantId, transferId: op.entityId, itemId }),
        );
      }
      return [];
    },
    async write(db, scope, movementId) {
      const price = await cost(db, scope, movementId);
      if (price === null) return null;
      return {
        type: INVENTORY_OP.stockCosted,
        entityType: INVENTORY_COST_ENTITY,
        entityId: movementId,
        schemaVersion: 2,
        payload: { itemId: price.itemId, unitCost: price.unitCost, totalCost: price.totalCost },
      };
    },
  };
}

/** Whose goods each accepted stock movement was, recorded once the push that brought it is judged. */
export const stockOwnedFollowUp: SystemFollowUp = {
  name: 'stock-owner',
  subjectsOf(_db, op) {
    return Promise.resolve(
      op.storeId !== null && op.entityType === INVENTORY_MOVEMENT_ENTITY
        ? [{ storeId: op.storeId, subject: op.entityId }]
        : [],
    );
  },
  async write(db, scope, movementId) {
    const owner = await judgedOwner(db as never, scope, movementId);
    if (owner === undefined) return null;
    return {
      type: INVENTORY_OP.stockOwned,
      entityType: INVENTORY_OWNER_ENTITY,
      entityId: movementId,
      schemaVersion: 1,
      payload: { itemId: owner.itemId, supplierId: owner.supplierId },
    };
  },
};

/** The ops that can change what a closed servisan (Lepas HP) keeps of its DP. */
const DOCUMENT_MONEY_OPS: ReadonlySet<string> = new Set([
  MONEY_OP.paymentReceived,
  MONEY_OP.refundPaid,
]);

/** The servisan a money op names, or null when it is about anything else. */
function servisanOf(op: SignedOperation): string | null {
  const document = (op.payload as { document?: { kind?: string; id?: string } }).document;
  return document?.kind === REPAIR_DOCUMENT_KIND ? (document.id ?? null) : null;
}

/** The servisan an accepted op may change the closed charge of (Lepas HP, HP hilang), or null. */
async function closedChargeSubject(db: Kysely<never>, op: SignedOperation): Promise<string | null> {
  if (op.type === REPAIR_OP.deviceReleased || op.type === REPAIR_OP.deviceLost) return op.entityId;
  if (DOCUMENT_MONEY_OPS.has(op.type)) return servisanOf(op);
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
}

export const closedChargeFollowUp: SystemFollowUp = {
  name: 'closed-charge',
  async subjectsOf(db, op) {
    const subject = await closedChargeSubject(db, op);
    return subject === null || op.storeId === null ? [] : [{ storeId: op.storeId, subject }];
  },
  async write(db, scope, ticketId) {
    const write = await closedChargeWrite(db, { ...scope, documentId: ticketId });
    if (write === null) return null;
    return write.kind === 'charge'
      ? {
          type: MONEY_OP.chargeRecorded,
          entityType: MONEY_ENTRY_ENTITY,
          entityId: null,
          schemaVersion: 2,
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

/** The ops that change whether a servisan's phone is handed over. */
const HANDOVER_OPS: ReadonlySet<string> = new Set([
  REPAIR_OP.deviceReturned,
  REPAIR_OP.handoverReversed,
  REPAIR_OP.deviceReleased,
  REPAIR_OP.deviceLost,
]);
/** The ops that change what a servisan bills. */
const BILLING_OPS: ReadonlySet<string> = new Set([MONEY_OP.chargeRecorded, MONEY_OP.chargeReduced]);

/**
 * What a servisan done for another of the business's stores tells that store, which owes what it
 * came to: whatever changed it (Kurangi tagihan, a new cancel fee, a handover taken back, a lost
 * phone), and whoever did it, the store that owes hears of it.
 */
export const storeJobFollowUp: SystemFollowUp = {
  name: 'store-job',
  subjectsOf(_db, op) {
    const subject = HANDOVER_OPS.has(op.type)
      ? op.entityId
      : BILLING_OPS.has(op.type)
        ? servisanOf(op)
        : null;
    return Promise.resolve(
      subject === null || op.storeId === null ? [] : [{ storeId: op.storeId, subject }],
    );
  },
  async write(db, scope, ticketId) {
    const read = db as unknown as Kysely<RepairDatabase>;
    const said = await storeJobSaid(read, { ...scope, ticketId });
    if (said === null) return null;
    const ticket = await read
      .selectFrom('repairTickets')
      .select(['outcome', 'location'])
      .where('id', '=', ticketId)
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .executeTakeFirst();
    if (ticket === undefined) return null;
    const job = { entityType: REPAIR_STORE_JOB_ENTITY, entityId: said.id, schemaVersion: 1 };
    if (ticket.location === 'returned') {
      const price = await ticketBilled(read, { ...scope, entityId: ticketId });
      const repaired = ticket.outcome === 'repaired';
      if (said.returned && said.price === price && said.repaired === repaired) return null;
      return {
        ...job,
        type: REPAIR_OP.storeJobReturned,
        payload: { fromStoreId: said.fromStoreId, price, repaired },
      };
    }
    const lost = ticket.location === 'lost';
    if (!said.returned && said.lost === lost) return null;
    return {
      ...job,
      type: REPAIR_OP.storeJobWithdrawn,
      payload: { fromStoreId: said.fromStoreId, lost },
    };
  },
};
