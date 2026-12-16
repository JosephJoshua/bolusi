// Pelanggan (owner decision 2026-12-09): the store's customers, one list for Servisan and Jual, and
// one customer's page. Customers are each store's own and live in the list Servisan keeps; this
// reads it beside what each bought here.
//
// - `customers`: every customer of this store with how many servisan and purchases they have and
//   when they last came; the screens search, sort and page it on the device.
// - `customer`: one customer with the terms they buy at and who last changed their details.
// - `customerSales`: what one customer bought here, newest first.
// - `customerBons`: the money documents a customer can owe on besides servisan, for their debts.
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zUuid } from '@bolusi/schemas';

import { DEPOSIT_DOCUMENT_KIND, SYSTEM_ACCOUNT } from '../money/constants.js';
import type { MoneyDatabase } from '../money/schema.js';
import { REPAIR_PERMISSION } from '../repair/constants.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND, SALES_PERMISSION } from './constants.js';
import { customerTermsHandler, type CustomerTermsRow } from './queries.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

/** `customerTerms` takes this many customers at once. */
const TERMS_BATCH = 500;

export interface CustomerListRow {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  /** The category they buy at; Umum's is the business's id. */
  readonly categoryId: string;
  /** Servisan they brought in here. */
  readonly repairs: number;
  /** Sales rung up to them here. */
  readonly purchases: number;
  /** Their last servisan or purchase here, else when they were added. */
  readonly lastAt: number;
  /** What they still owe on bon here. */
  readonly bonOwed: number;
  /** Everything they still owe here: bon and servisan taken home unpaid. */
  readonly owed: number;
  /** The bon limit in force for them, to say when they owe past it. */
  readonly bonLimit: number;
  /** What they left with the store as a deposit and have not spent or taken back. */
  readonly deposit: number;
}

async function termsOf(qctx: Qctx, ids: readonly string[]): Promise<Map<string, CustomerTermsRow>> {
  const terms = new Map<string, CustomerTermsRow>();
  for (let at = 0; at < ids.length; at += TERMS_BATCH) {
    const page = await customerTermsHandler({ customerIds: ids.slice(at, at + TERMS_BATCH) }, qctx);
    for (const row of page.rows) terms.set(row.customerId, row);
  }
  return terms;
}

/**
 * What each customer still owes on their servisan here: the receivable left on each servisan's
 * money document (taken home before it was paid in full). Read from the ledger, like bon.
 */
async function repairOwedOf(qctx: Qctx, storeId: string): Promise<ReadonlyMap<string, number>> {
  const db = qctx.db as unknown as Kysely<SalesDatabase & MoneyDatabase>;
  const rows = await db
    .selectFrom('moneyLines')
    .innerJoin('repairTickets', 'repairTickets.id', 'moneyLines.documentId')
    .select([
      'repairTickets.customerId as customerId',
      'moneyLines.documentId as documentId',
      sql<string | number>`COALESCE(SUM(money_lines.debit - money_lines.credit), 0)`.as('owed'),
    ])
    .where('moneyLines.storeId', '=', storeId)
    .where('moneyLines.account', '=', SYSTEM_ACCOUNT.receivable)
    .where('moneyLines.documentKind', '=', REPAIR_DOCUMENT_KIND)
    .where('repairTickets.tenantId', '=', qctx.tenantId)
    .groupBy(['repairTickets.customerId', 'moneyLines.documentId'])
    .execute();
  const owed = new Map<string, number>();
  // A DP paid ahead on a servisan still in work is money held, not a debt: only what is owed counts.
  for (const row of rows) {
    const amount = Number(row.owed);
    if (amount > 0) owed.set(row.customerId, (owed.get(row.customerId) ?? 0) + amount);
  }
  return owed;
}

export const customersInput = z.object({}).strict();

async function customersHandler(
  _input: z.output<typeof customersInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerListRow>> {
  const storeId = qctx.storeId ?? '';
  const customers = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'createdAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .execute();
  if (customers.length === 0) return { rows: [], nextCursor: null };
  const repairs = new Map(
    (
      await qctx.db
        .selectFrom('repairTickets')
        .select((eb) => [
          'customerId',
          eb.fn.countAll<number>().as('n'),
          eb.fn.max('createdAt').as('last'),
        ])
        .where('tenantId', '=', qctx.tenantId)
        .where('storeId', '=', storeId)
        .groupBy('customerId')
        .execute()
    ).map((row) => [row.customerId, { n: Number(row.n), last: Number(row.last) }]),
  );
  const purchases = new Map(
    (
      await qctx.db
        .selectFrom('salesSales')
        .select((eb) => [
          'customerId',
          eb.fn.countAll<number>().as('n'),
          eb.fn.max('soldAt').as('last'),
        ])
        .where('tenantId', '=', qctx.tenantId)
        .where('storeId', '=', storeId)
        .where('customerId', 'is not', null)
        .where('cancelledAt', 'is', null)
        .groupBy('customerId')
        .execute()
    ).map((row) => [row.customerId ?? '', { n: Number(row.n), last: Number(row.last) }]),
  );
  const terms = await termsOf(
    qctx,
    customers.map((row) => row.id),
  );
  const repairOwed = await repairOwedOf(qctx, storeId);
  const rows = customers.map((row): CustomerListRow => {
    const repair = repairs.get(row.id);
    const sale = purchases.get(row.id);
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      categoryId: terms.get(row.id)?.categoryId ?? qctx.tenantId,
      repairs: repair?.n ?? 0,
      purchases: sale?.n ?? 0,
      lastAt: Math.max(Number(row.createdAt), repair?.last ?? 0, sale?.last ?? 0),
      bonOwed: terms.get(row.id)?.bonOwed ?? 0,
      owed: (terms.get(row.id)?.bonOwed ?? 0) + (repairOwed.get(row.id) ?? 0),
      bonLimit: terms.get(row.id)?.bonLimit ?? 0,
      deposit: terms.get(row.id)?.deposit ?? 0,
    };
  });
  // The ones seen last come first.
  rows.sort((a, b) => b.lastAt - a.lastAt || a.id.localeCompare(b.id));
  return { rows, nextCursor: null };
}

export const customersQuery = {
  name: 'customers',
  permission: REPAIR_PERMISSION.read,
  input: customersInput,
  handler: customersHandler,
} as const;

export interface CustomerRow extends CustomerTermsRow {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly createdAt: number;
  /** Who last changed their name or number, and when; null when never changed. */
  readonly updatedBy: string | null;
  readonly updatedAt: number | null;
  /** The code of their standing order link; null while they have none. */
  readonly orderCode: string | null;
}

export const customerInput = z.object({ customerId: zUuid }).strict();

async function customerHandler(
  input: z.output<typeof customerInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerRow>> {
  const row = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('id', '=', input.customerId)
    .executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const terms = (await termsOf(qctx, [row.id])).get(row.id)!;
  const link = await qctx.db
    .selectFrom('salesOrderLinks')
    .select('code')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('customerId', '=', row.id)
    .executeTakeFirst();
  const changed = Number(row.updatedAt) !== Number(row.createdAt);
  return {
    rows: [
      {
        ...terms,
        id: row.id,
        name: row.name,
        phone: row.phone,
        createdAt: Number(row.createdAt),
        updatedBy: changed ? row.updatedBy : null,
        updatedAt: changed ? Number(row.updatedAt) : null,
        orderCode: link?.code ?? null,
      },
    ],
    nextCursor: null,
  };
}

export const customerQuery = {
  name: 'customer',
  permission: REPAIR_PERMISSION.read,
  input: customerInput,
  handler: customerHandler,
} as const;

export interface CustomerSaleRow {
  readonly id: string;
  readonly saleNumber: string;
  readonly total: number;
  readonly pieces: number;
  readonly soldAt: number;
  /** What was bought, in the order rung up: "Tempered glass A15, Casing A15". */
  readonly items: readonly string[];
}

export const customerSalesInput = z.object({ customerId: zUuid }).strict();

async function customerSalesHandler(
  input: z.output<typeof customerSalesInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerSaleRow>> {
  const storeId = qctx.storeId ?? '';
  const sales = await qctx.db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'total', 'pieces', 'soldAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', '=', input.customerId)
    .where('cancelledAt', 'is', null)
    .orderBy('soldAt', 'desc')
    .orderBy('id')
    .execute();
  if (sales.length === 0) return { rows: [], nextCursor: null };
  const items = new Map<string, string[]>();
  for (const line of await qctx.db
    .selectFrom('salesSaleLines')
    .select(['saleId', 'name'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where(
      'saleId',
      'in',
      sales.map((sale) => sale.id),
    )
    .orderBy('saleId')
    .orderBy('position')
    .execute()) {
    const names = items.get(line.saleId) ?? [];
    names.push(line.name);
    items.set(line.saleId, names);
  }
  return {
    rows: sales.map((sale) => ({
      id: sale.id,
      saleNumber: sale.saleNumber,
      total: Number(sale.total),
      pieces: Number(sale.pieces),
      soldAt: Number(sale.soldAt),
      items: items.get(sale.id) ?? [],
    })),
    nextCursor: null,
  };
}

export const customerSalesQuery = {
  name: 'customerSales',
  permission: SALES_PERMISSION.read,
  input: customerSalesInput,
  handler: customerSalesHandler,
} as const;

export interface CustomerBonRow {
  readonly documentKind: string;
  readonly documentId: string;
  /** A bon from before Bolusi falls due on the day the owner set; null for the others. */
  readonly dueOn: number | null;
}

/**
 * The money documents a customer of this store can owe on outside servisan: each of their sales
 * (bon), each bon from before Bolusi, and their Titipan (owed once two phones offline spent past
 * it). Kas's open balances are kept to these for their page and for "Lunasi bon".
 */
async function customerBonsHandler(
  input: z.output<typeof customerSalesInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerBonRow>> {
  const storeId = qctx.storeId ?? '';
  const sales = await qctx.db
    .selectFrom('salesSales')
    .select('id')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', '=', input.customerId)
    .execute();
  const opening = await qctx.db
    .selectFrom('salesOpeningBons')
    .select(['id', 'dueOn'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', '=', input.customerId)
    .execute();
  return {
    rows: [
      ...sales.map((sale) => ({
        documentKind: SALES_DOCUMENT_KIND,
        documentId: sale.id,
        dueOn: null,
      })),
      ...opening.map((bon) => ({
        documentKind: OPENING_BON_DOCUMENT_KIND,
        documentId: bon.id,
        dueOn: Number(bon.dueOn),
      })),
      { documentKind: DEPOSIT_DOCUMENT_KIND, documentId: input.customerId, dueOn: null },
    ],
    nextCursor: null,
  };
}

export const customerBonsQuery = {
  name: 'customerBons',
  permission: SALES_PERMISSION.read,
  input: customerSalesInput,
  handler: customerBonsHandler,
} as const;
