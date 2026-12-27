// A servisan as a money document: what the money module may charge for it (money/documents.ts).
//
// A servisan is charged once its outcome is settled: the agreed price of a repaired phone, or the
// fee of a cancelled one. Its price only counts what the customer agreed to, and lowering either
// needs an owner, so the charge inherits those rules. The charge stays readable after the phone
// went home, so a debt paid later can still have its overpayment handed back.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { SYSTEM_ACCOUNT, type RevenueAccount } from '../money/constants.js';
import { documentPaidIn, documentTotal } from '../money/rules.js';
import { REPAIR_OP, REPAIR_TICKET_ENTITY, CANCEL_KINDS } from './constants.js';
import type { RepairDatabase } from './schema.js';

/** The document kind money records name a servisan by. */
export const REPAIR_DOCUMENT_KIND = 'repair.ticket' as const;

function ticketQuery(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
) {
  return (db as unknown as Kysely<RepairDatabase>)
    .selectFrom('repairTickets')
    .select(['outcome', 'quoteTotal', 'cancelFee', 'location', 'ticketNumber', 'customerId'])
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

  // A phone lost (HP hilang) is charged nothing: its DP goes back through Kas. One let go of (Lepas
  // HP) is charged only the DP the store keeps, which the server charges itself (closedChargeWrite).
  // Either way a handover signed before it charges nothing.
  async charge(db, lookup) {
    const ticket = await ticketQuery(db, lookup);
    if (ticket === undefined || ticket.location === 'lost') return null;
    if (!released(ticket.location)) return ticketCharge(ticket);
    // Charged in full, before what an owner took off it since: what is left is the DP kept.
    const kept = Math.max(0, await keptDeposit(db, lookup));
    const reduced = await documentTotal(
      db as unknown as Parameters<typeof documentTotal>[0],
      lookup.storeId,
      { kind: REPAIR_DOCUMENT_KIND, id: lookup.documentId },
      'charge_reduced',
    );
    const amount = kept + reduced;
    return amount > 0 ? { amount, account: SYSTEM_ACCOUNT.keptDepositRevenue } : null;
  },

  chargeChangedBy: [
    ...CANCEL_KINDS,
    REPAIR_OP.cancelFeeChanged,
    REPAIR_OP.quoteChanged,
    REPAIR_OP.quoteCorrected,
  ],

  // A cancelled servisan takes no DP (the work ended), so what is paid on it is the handover's money,
  // perhaps taken on a phone that had not heard of the cancel: it is taken whole, as with no fee,
  // and what is beyond the fee is owed back.
  async price(db, lookup) {
    const ticket = await ticketQuery(db, lookup);
    if (ticket === undefined || ticket.outcome === 'cancelled') return 0;
    return ticketCharge(ticket)?.amount ?? Number(ticket.quoteTotal);
  },

  async calledOff(db, lookup) {
    return (await ticketQuery(db, lookup))?.outcome === 'cancelled';
  },

  // A lost phone is settled too: nothing is charged, so what was paid on it is owed back.
  async delivered(db, lookup) {
    const location = (await ticketQuery(db, lookup))?.location;
    return location === 'returned' || location === 'lost';
  },

  // A phone whose handover was taken back is in the store again: nobody owes for it until it goes
  // home, and then from that day. What was paid on it stays on the servisan.
  async owedSince(db, lookup, chargedAt) {
    if ((await ticketQuery(db, lookup))?.location === 'in_store') return null;
    const handed = await latestHandovers(db, lookup.storeId, [lookup.documentId]);
    return handed.get(lookup.documentId) ?? chargedAt;
  },

  // The phone's owner may pay its DP, its pickup and what they still owe on it from their deposit.
  async customer(db, lookup) {
    return (await ticketQuery(db, lookup))?.customerId ?? null;
  },
};

/** When each of these servisan last went home; one handed over again counts from then. */
export async function latestHandovers(
  db: { readonly selectFrom: unknown },
  storeId: string,
  ticketIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const at = new Map<string, number>();
  // In chunks: SQLite caps how many values one statement binds.
  for (let from = 0; from < ticketIds.length; from += 400) {
    const rows = await (db as unknown as Kysely<RepairDatabase>)
      .selectFrom('repairTicketEvents')
      .select((eb) => ['ticketId', eb.fn.max('at').as('at')])
      .where('storeId', '=', storeId)
      .where('ticketId', 'in', ticketIds.slice(from, from + 400))
      .where('kind', '=', REPAIR_OP.deviceReturned)
      .groupBy('ticketId')
      .execute();
    for (const row of rows) at.set(row.ticketId, Number(row.at));
  }
  return at;
}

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

/** A phone an owner let go of (Lepas HP): the store keeps its DP (owner decision 2026-12-01). */
function released(location: string): boolean {
  return location === 'released';
}

/** What the customer paid on a servisan that still counts, less what went back to them. */
async function keptDeposit(
  db: Kysely<never>,
  lookup: { storeId: string; documentId: string },
): Promise<number> {
  const document = { kind: REPAIR_DOCUMENT_KIND, id: lookup.documentId };
  const money = db as unknown as Parameters<typeof documentTotal>[0];
  return (
    (await documentPaidIn(money, lookup.storeId, document)) -
    (await documentTotal(money, lookup.storeId, document, 'refund_paid'))
  );
}

/** A money record the server writes itself, as `money.charge_recorded` or `money.charge_reduced`. */
export interface ClosedChargeWrite {
  readonly kind: 'charge' | 'reduce';
  readonly document: { kind: string; id: string; label: string };
  readonly amount: number;
  /** Why the charge goes down, for a reduction. */
  readonly reason: 'keptDepositReturned' | 'deviceLost';
}

/**
 * What the server writes so a closed servisan is charged exactly what it should be: one whose phone
 * was let go of (Lepas HP) the DP the store keeps, a charge for what was paid on it or a reduction
 * for what an owner gave back since; one whose phone was lost (HP hilang) nothing, so a charge a
 * handover signed before it is taken off and its DP is owed back. Null for any other servisan, or
 * when the charge already matches.
 */
export async function closedChargeWrite(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
): Promise<ClosedChargeWrite | null> {
  const ticket = await ticketQuery(db, lookup);
  if (ticket === undefined) return null;
  const lost = ticket.location === 'lost';
  if (!lost && !released(ticket.location)) return null;
  const document = {
    kind: REPAIR_DOCUMENT_KIND,
    id: lookup.documentId,
    label: ticket.ticketNumber,
  };
  const money = db as unknown as Parameters<typeof documentTotal>[0];
  const bill =
    (await documentTotal(money, lookup.storeId, document, 'charge_recorded')) -
    (await documentTotal(money, lookup.storeId, document, 'charge_reduced'));
  const target = lost ? 0 : Math.max(0, await keptDeposit(db, lookup));
  if (target === bill) return null;
  const reason = lost ? 'deviceLost' : 'keptDepositReturned';
  return target > bill
    ? { kind: 'charge', document, amount: target - bill, reason }
    : { kind: 'reduce', document, amount: bill - target, reason };
}
