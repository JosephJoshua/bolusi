// What a customer still owes on a phone they took home (Bayar nanti, bon), the same on the phone
// and the PC: how much, when it falls due, and the debt as Kas takes its payment. The screens only
// draw it and open Kas's own payment step.
import { formatDayInText } from '@bolusi/i18n';

import type { NamedBalance } from '../money/kas.js';
import { bonDueAt } from '../sales/bon-due.js';
import { tsales } from '../sales/i18n.js';
import { owedAfterPickup } from './flows.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { TicketDetailRow } from './queries.js';
import { useRepairQuery } from './runtime.js';

export interface TicketDebt {
  readonly balance: NamedBalance;
  /** "Jatuh tempo 27/12/2026" for a customer with a bon limit, else since when it is owed. */
  readonly detail: string;
  readonly overdue: boolean;
}

/** Null while nothing is owed after pickup, or until the servisan loads. */
export function useTicketDebt(
  ticket: TicketDetailRow | undefined,
  now: () => number,
): TicketDebt | null {
  const owed = ticket === undefined ? 0 : owedAfterPickup(ticket);
  const owing = ticket !== undefined && owed > 0 ? ticket : null;
  // A phone taken in for another store is billed to that store, never on a customer's bon.
  const customerId = owing === null || owing.forStore !== null ? null : owing.customerId;
  const ticketId = owing?.id ?? '';
  // Bon or an owner's one-off word, as it was at the handover, whatever the limit is today.
  const bon = useRepairQuery(
    async (rt): Promise<{ readonly days: number } | null> => {
      if (customerId === null || rt.sales === undefined) return null;
      // Someone who may not read Jual only sees since when it is owed.
      const { rows: bons } = await rt.sales
        .query('customerBons', { customerId })
        .catch(() => ({ rows: [] }));
      if (!bons.some((row) => row.documentId === ticketId)) return null;
      const terms = await rt.sales.query('handoverBon', { customerId, ticketId, now: now() });
      const days = terms.rows[0]?.bonDays;
      return days === undefined ? null : { days };
    },
    `ticketDebt:${ticketId}:${customerId ?? ''}`,
  );
  if (owing === null) return null;
  const since = owing.returnedAt ?? owing.updatedAt;
  const terms = bon.status === 'ready' ? bon.data : null;
  const due = terms === null ? null : bonDueAt(since, terms.days);
  const overdue = due !== null && due < now();
  return {
    balance: {
      documentKind: REPAIR_DOCUMENT_KIND,
      documentId: owing.id,
      documentLabel: owing.ticketNumber,
      customer: owing.customerName,
      balance: owed,
      since,
      // The customer owes here, so nothing waits to be given back.
      awaiting: null,
    },
    detail:
      due === null
        ? tsales('sales.customerList.since', { date: formatDayInText(since) })
        : tsales(overdue ? 'sales.customerList.overdue' : 'sales.customerList.due', {
            date: formatDayInText(due),
          }),
    overdue,
  };
}
