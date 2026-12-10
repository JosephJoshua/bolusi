// What the servisan module offers the one search: tickets (by number, customer, device, IMEI) and
// the store's customers (by name or number), each opened where it lives.
import { formatPhone, joinFactsWhole } from '@bolusi/i18n';

import type { SearchSource } from '../screen-kit/everywhere.js';
import { ticketStatus } from './flows.js';
import { tn } from './i18n.js';
import { statusLabel } from './labels.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { RepairRuntime } from './runtime.js';

/** A customer hit: opened on their Pelanggan page. */
export const CUSTOMER_RECORD_KIND = 'repair.customer' as const;

export function repairSearchSources(
  runtime: RepairRuntime,
  { customers }: { readonly customers: boolean },
): readonly SearchSource[] {
  const tickets: SearchSource = {
    key: 'repair.tickets',
    title: tn('repair.everywhere.tickets'),
    find: async (text) =>
      (await runtime.query('searchTickets', { text, limit: 5 })).rows.map((row) => ({
        kind: REPAIR_DOCUMENT_KIND,
        id: row.id,
        at: row.createdAt,
        title: row.ticketNumber,
        detail: joinFactsWhole(
          [
            row.customerName,
            `${row.deviceBrand} ${row.deviceModel}`.trim(),
            statusLabel(ticketStatus(row)),
          ].filter((part) => part !== ''),
        ),
      })),
  };
  const people: SearchSource = {
    key: 'repair.customers',
    title: tn('repair.everywhere.customers'),
    find: async (text) =>
      (await runtime.query('searchCustomers', { text, limit: 5 })).rows.map((row) => ({
        kind: CUSTOMER_RECORD_KIND,
        id: row.id,
        at: row.createdAt,
        title: row.name,
        detail: row.phone === null ? null : formatPhone(row.phone),
      })),
  };
  return customers ? [tickets, people] : [tickets];
}
