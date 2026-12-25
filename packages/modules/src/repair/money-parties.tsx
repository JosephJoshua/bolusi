// Who each money record is with, asked of the module that knows: Kas keeps an amount and a record's
// id, never a name (money/payouts.ts). Each read is held to the reader's own permission, so whoever
// may not see a kasbon or a supplier's bill sees no name for it; it is not asked for either, since a
// refused read is written down as an attempt.
import type { ModulePort } from '@bolusi/core';

import { DEPOSIT_DOCUMENT_KIND } from '../money/constants.js';
import type { MoneyParty, PartyEntry } from '../money/kas.js';
import { PAY_PERMISSION } from '../pay/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';
import { SUPPLIER_RECORD_KIND } from '../purchasing/everywhere.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND } from '../sales/constants.js';
import type { SalesPort } from '../sales/runtime.js';
import { PERSON_RECORD_KIND } from '../screen-kit/record-opener.js';
import { chunks } from '../shared/chunks.js';
import { CUSTOMER_RECORD_KIND } from './everywhere.js';
import type { repairModule } from './manifest.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { RepairRuntime } from './runtime.js';

type Documents = readonly { readonly kind: string; readonly id: string }[];
type Parties = Map<string, MoneyParty>;

const idsOf = (documents: Documents, kind: string): string[] => [
  ...new Set(documents.filter((one) => one.kind === kind).map((one) => one.id)),
];

/**
 * Who each servisan is for, by id: the Kas lists name the customer, not only the servisan number
 * money records carry (their labels never hold a name). Someone who cannot read repairs gets none.
 */
export async function servisanCustomers(
  port: ModulePort<typeof repairModule>,
  documents: Documents,
): Promise<ReadonlyMap<string, string>> {
  const names = new Map<string, string>();
  for (const page of chunks(idsOf(documents, REPAIR_DOCUMENT_KIND), SERVISAN_PAGE)) {
    const result = await port
      .query('listTickets', { filter: { ids: page }, limit: page.length })
      .catch(() => null);
    if (result === null) return names;
    for (const row of result.rows) names.set(row.id, row.customerName);
  }
  return names;
}
const SERVISAN_PAGE = 100;

/** The customers of the sales among `documents`; a sale to nobody named has none. */
async function saleCustomers(port: SalesPort, documents: Documents): Promise<Parties> {
  const found: Parties = new Map();
  for (const saleIds of chunks(idsOf(documents, SALES_DOCUMENT_KIND))) {
    const page = await port.query('saleBuyers', { saleIds }).catch(() => null);
    for (const { saleId, name } of page?.rows ?? []) found.set(saleId, { name, record: null });
  }
  return found;
}

/** Whose each deposit among `documents` is ("Titipan"): the document is the customer. */
async function depositCustomers(port: SalesPort, documents: Documents): Promise<Parties> {
  const found: Parties = new Map();
  for (const customerId of idsOf(documents, DEPOSIT_DOCUMENT_KIND)) {
    const row = (await port.query('customer', { customerId }).catch(() => null))?.rows[0];
    if (row === undefined) continue;
    found.set(customerId, {
      name: row.name,
      record: { kind: CUSTOMER_RECORD_KIND, id: customerId },
    });
  }
  return found;
}

/** Whose each bon from before Bolusi among `documents` is. */
async function openingBonCustomers(port: SalesPort, documents: Documents): Promise<Parties> {
  const found: Parties = new Map();
  for (const bonIds of chunks(idsOf(documents, OPENING_BON_DOCUMENT_KIND))) {
    const page = await port.query('openingBonCustomers', { bonIds }).catch(() => null);
    for (const { bonId, customerId, name } of page?.rows ?? []) {
      found.set(bonId, { name, record: { kind: CUSTOMER_RECORD_KIND, id: customerId } });
    }
  }
  return found;
}

/** The customer of each document, by the document's id. */
export async function documentCustomers(
  repair: RepairRuntime,
  documents: Documents,
): Promise<ReadonlyMap<string, MoneyParty>> {
  const { sales } = repair;
  return new Map([
    ...[...(await servisanCustomers(repair, documents))].map(
      ([id, name]) => [id, { name, record: null }] as const,
    ),
    ...(sales === undefined
      ? []
      : [
          ...(await saleCustomers(sales, documents)),
          ...(await depositCustomers(sales, documents)),
          ...(await openingBonCustomers(sales, documents)),
        ]),
  ]);
}

/** The most records one read asks another module about. */
const PARTY_PAGE = 200;

/** Suppliers and Gudangs, by the payment's id. */
async function supplierParties(repair: RepairRuntime, ids: readonly string[]): Promise<Parties> {
  const { purchasing } = repair;
  const found: Parties = new Map();
  if (purchasing?.hasPermission(PURCHASING_PERMISSION.bills) !== true || ids.length === 0) {
    return found;
  }
  const rows = (
    await Promise.all(
      chunks(ids, PARTY_PAGE).map((page) =>
        purchasing.query('paymentParties', { ids: page }).catch(() => null),
      ),
    )
  ).flatMap((page) => page?.rows ?? []);
  const gudangs = rows.some((row) => row.kind === 'gudang')
    ? await purchasing.gudangs().catch(() => [])
    : [];
  for (const row of rows) {
    if (row.kind === 'supplier' && row.name !== null) {
      found.set(row.id, {
        name: row.name,
        record: { kind: SUPPLIER_RECORD_KIND, id: row.partyId },
      });
    }
    // A Gudang is a store of the business: nothing here opens it.
    const gudang = gudangs.find((one) => row.kind === 'gudang' && one.id === row.partyId);
    if (gudang !== undefined) found.set(row.id, { name: gudang.name, record: null });
  }
  return found;
}

/** Whose each kasbon, repayment and pay record is, by its id. */
async function payParties(repair: RepairRuntime, entries: readonly PartyEntry[]): Promise<Parties> {
  const { pay } = repair;
  const found: Parties = new Map();
  if (pay === undefined) return found;
  const of = (...kinds: PartyEntry['kind'][]): string[][] =>
    chunks(
      entries.filter((entry) => kinds.includes(entry.kind)).map((entry) => entry.id),
      PARTY_PAGE,
    );
  const pages = await Promise.all(
    [
      ...(pay.hasPermission(PAY_PERMISSION.advances)
        ? of('kasbon_granted', 'kasbon_settled').map((ids) => pay.query('kasbonPeople', { ids }))
        : []),
      ...(pay.hasPermission(PAY_PERMISSION.read)
        ? of('salary_paid').map((ids) => pay.query('paidPeople', { ids }))
        : []),
    ].map((page) => page.catch(() => null)),
  );
  for (const { id, userId, name } of pages.flatMap((page) => page?.rows ?? [])) {
    if (name !== null) found.set(id, { name, record: { kind: PERSON_RECORD_KIND, id: userId } });
  }
  return found;
}

/** The outside technician a store cost paid, with the servisan it was for. */
async function outsideParties(repair: RepairRuntime, ids: readonly string[]): Promise<Parties> {
  const found: Parties = new Map();
  for (const entryIds of chunks(ids, PARTY_PAGE)) {
    const page = await repair.query('outsidePayments', { entryIds }).catch(() => null);
    for (const row of page?.rows ?? []) {
      found.set(row.entryId, {
        name: row.technician,
        record: { kind: REPAIR_DOCUMENT_KIND, id: row.ticketId, label: row.ticketNumber },
      });
    }
  }
  return found;
}

/** Who each record's money came from or went to (`MoneyRuntime.partiesOf`). */
export async function moneyParties(
  repair: RepairRuntime,
  entries: readonly PartyEntry[],
): Promise<ReadonlyMap<string, MoneyParty>> {
  const idsWhere = (is: (entry: PartyEntry) => boolean): string[] =>
    entries.filter(is).map((entry) => entry.id);
  const [customers, suppliers, people, outside] = await Promise.all([
    documentCustomers(
      repair,
      entries.flatMap(({ documentKind: kind, documentId: id }) =>
        kind === null || id === null ? [] : [{ kind, id }],
      ),
    ),
    supplierParties(
      repair,
      idsWhere(({ kind }) => ['supplier_paid', 'supplier_refunded', 'gudang_paid'].includes(kind)),
    ),
    payParties(repair, entries),
    outsideParties(
      repair,
      idsWhere(
        (entry) => entry.kind === 'cash_moved' && (entry.subKind ?? 'expense') === 'expense',
      ),
    ),
  ]);
  return new Map([
    ...entries.flatMap(({ id, documentId }) => {
      const customer = documentId === null ? undefined : customers.get(documentId);
      return customer === undefined ? [] : [[id, customer] as const];
    }),
    ...suppliers,
    ...people,
    ...outside,
  ]);
}
