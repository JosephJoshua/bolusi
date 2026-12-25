// What a customer still owes on a phone they took home (Bayar nanti, bon), the same on the phone
// and the PC: how much, when it falls due, and the debt as Kas takes its payment. The screens only
// draw it and open Kas's own payment step.
import { formatDayInText } from '@bolusi/i18n';

import type { NamedBalance } from '../money/kas.js';
import { bonDueAt } from '../sales/customer-owed.js';
import { tsales } from '../sales/i18n.js';
import { owedAfterPickup } from './flows.js';
import { useHandoverBon } from './handover-payment.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { TicketDetailRow } from './queries.js';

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
  const bon = useHandoverBon(
    owing?.id ?? '',
    // A phone taken in for another store is billed to that store, never on a customer's bon.
    owing === null || owing.forStore !== null
      ? null
      : { id: owing.customerId, phone: owing.customerPhone, now },
  );
  if (owing === null) return null;
  const since = owing.returnedAt ?? owing.updatedAt;
  const due = bon === null ? null : bonDueAt(since, bon.bonDays);
  const overdue = due !== null && due <= now();
  return {
    balance: {
      documentKind: REPAIR_DOCUMENT_KIND,
      documentId: owing.id,
      documentLabel: owing.ticketNumber,
      customer: owing.customerName,
      balance: owed,
      since,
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
