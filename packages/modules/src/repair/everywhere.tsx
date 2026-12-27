// What the servisan module offers the one search: tickets (by number, customer, device, IMEI) and
// the store's customers (by name or number), each opened where it lives.
import { formatPhone, joinFactsWhole } from '@bolusi/i18n';

import type { SearchHit, SearchSource } from '../screen-kit/everywhere.js';
import { plainNumber } from '../shared/record-number.js';
import { ticketStatus } from './flows.js';
import { tn } from './i18n.js';
import { statusLabel } from './labels.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { TicketSummaryRow } from './queries.js';
import type { RepairRuntime } from './runtime.js';
import { statusCodeInLink } from './status-link.js';

/** A customer hit: opened on their Pelanggan page. */
export const CUSTOMER_RECORD_KIND = 'repair.customer' as const;
/** A booking, opened on Janji. */
export const BOOKING_RECORD_KIND = 'repair.booking' as const;

function ticketHit(row: TicketSummaryRow): SearchHit {
  const facts = [
    row.customerName,
    `${row.deviceBrand} ${row.deviceModel}`.trim(),
    statusLabel(ticketStatus(row)),
  ].filter((part) => part !== '');
  return {
    kind: REPAIR_DOCUMENT_KIND,
    id: row.id,
    at: row.createdAt,
    title: row.ticketNumber,
    detail: joinFactsWhole(facts),
    facts,
  };
}

/**
 * One servisan by its id, as the search shows it: for a card in the chat. Null where this store
 * does not keep it; the read is refused, as every servisan read is, for someone who may not.
 */
export async function ticketCardHit(runtime: RepairRuntime, id: string): Promise<SearchHit | null> {
  const [row] = (await runtime.query('getTicket', { ticketId: id })).rows;
  return row === undefined ? null : ticketHit(row);
}

function customerHit(row: {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly createdAt: number;
}): SearchHit {
  return {
    kind: CUSTOMER_RECORD_KIND,
    id: row.id,
    at: row.createdAt,
    title: row.name,
    detail: row.phone === null ? null : formatPhone(row.phone),
  };
}

/**
 * One customer of this store by its id, as the search shows it: for a card in the chat. The read
 * throws for another store's customer and for someone who may not read customers.
 */
export async function customerCardHit(
  runtime: RepairRuntime,
  id: string,
): Promise<SearchHit | null> {
  const [row] = (await runtime.query('getCustomer', { customerId: id })).rows;
  return row === undefined ? null : customerHit(row);
}

/** The store's customers by name or number. */
export function customerSearchSources(runtime: RepairRuntime): readonly SearchSource[] {
  return [
    {
      key: 'repair.customers',
      title: tn('repair.everywhere.customers'),
      find: async (text) =>
        (await runtime.query('searchCustomers', { text, limit: 5 })).rows.map(customerHit),
    },
  ];
}

/** The store's servisan by number, customer, phone or IMEI. */
export function repairSearchSources(runtime: RepairRuntime): readonly SearchSource[] {
  return [
    {
      key: 'repair.tickets',
      title: tn('repair.everywhere.tickets'),
      find: async (text) =>
        (await runtime.query('searchTickets', { text, limit: 5 })).rows.map(ticketHit),
      byCode: async (code) => {
        const [ticket] = (await runtime.query('searchTickets', { text: code, limit: 1 })).rows;
        if (ticket === undefined) return null;
        const named =
          statusCodeInLink(code) !== null || plainNumber(ticket.ticketNumber) === plainNumber(code);
        return named ? ticketHit(ticket) : null;
      },
    },
  ];
}
