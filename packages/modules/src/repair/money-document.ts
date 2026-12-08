// A servisan as a money document: what the money module may charge for it (money/documents.ts).
//
// A servisan is charged once its outcome is settled: the agreed price of a repaired phone, or the
// fee of a cancelled one. Its price only counts what the customer agreed to, and lowering either
// needs an owner, so the charge inherits those rules. The charge stays readable after the phone
// went home, so a debt paid later can still have its overpayment handed back.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { SYSTEM_ACCOUNT, type RevenueAccount } from '../money/constants.js';
import { REPAIR_TICKET_ENTITY } from './constants.js';
import type { RepairDatabase } from './schema.js';

/** The document kind money records name a servisan by. */
export const REPAIR_DOCUMENT_KIND = 'repair.ticket' as const;

function ticketQuery(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
) {
  return (db as unknown as Kysely<RepairDatabase>)
    .selectFrom('repairTickets')
    .select(['outcome', 'quoteTotal', 'cancelFee', 'location'])
    .where('id', '=', lookup.documentId)
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .executeTakeFirst();
}

export const repairMoneyDocument: MoneyDocumentSource = {
  entityType: REPAIR_TICKET_ENTITY,

  async exists(db, lookup) {
    return (await ticketQuery(db, lookup)) !== undefined;
  },

  // A phone let go of (Lepas HP) or lost (HP hilang) is charged nothing, even by a handover signed before it was.
  async charge(db, lookup) {
    const ticket = await ticketQuery(db, lookup);
    return ticket === undefined || ticket.location === 'released' || ticket.location === 'lost'
      ? null
      : ticketCharge(ticket);
  },

  // A cancelled servisan takes no DP (the work ended), so what is paid on it is the handover's money,
  // perhaps taken on a phone that had not heard of the cancel: it is taken whole, as with no fee,
  // and what is beyond the fee is owed back.
  async price(db, lookup) {
    const ticket = await ticketQuery(db, lookup);
    if (ticket === undefined || ticket.outcome === 'cancelled') return 0;
    return ticketCharge(ticket)?.amount ?? Number(ticket.quoteTotal);
  },

  async delivered(db, lookup) {
    return (await ticketQuery(db, lookup))?.location === 'returned';
  },
};

/**
 * What a servisan charges and the revenue it counts as, once its outcome is settled: the price of a
 * repaired phone, the fee of a cancelled one; null while the work is open.
 */
export function ticketCharge(ticket: {
  readonly outcome: string;
  readonly quoteTotal: number | string;
  readonly cancelFee: number | string | null;
}): { amount: number; account: RevenueAccount } | null {
  if (ticket.outcome === 'repaired') {
    return { amount: Number(ticket.quoteTotal), account: SYSTEM_ACCOUNT.serviceRevenue };
  }
  if (ticket.outcome === 'cancelled') {
    return { amount: Number(ticket.cancelFee ?? 0), account: SYSTEM_ACCOUNT.cancelFeeRevenue };
  }
  return null;
}
