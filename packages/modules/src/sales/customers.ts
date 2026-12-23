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
import { zMediaRef, zUuid, type MediaRef } from '@bolusi/schemas';

import { DEPOSIT_DOCUMENT_KIND, SYSTEM_ACCOUNT } from '../money/constants.js';
import type { MoneyDatabase } from '../money/schema.js';
import { REPAIR_PERMISSION } from '../repair/constants.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { userNames } from '../shared/user-names.js';
import { OPENING_BON_DOCUMENT_KIND, SALES_DOCUMENT_KIND, SALES_PERMISSION } from './constants.js';
import type { JoinedRecord } from '../repair/queries.js';
import { customerRecords, underKept, type CustomerRecords } from '../shared/same-customer.js';
import { termsOfCustomers, type CustomerTermsRow } from './queries.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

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
  /** Their last servisan here, else when they were added: for who may not read sales. */
  readonly lastRepairAt: number;
  /** What they still owe on bon here. */
  readonly bonOwed: number;
  /** Everything they still owe here: bon and servisan taken home unpaid. */
  readonly owed: number;
  /** The bon limit in force for them, to say when they owe past it. */
  readonly bonLimit: number;
  /** What they left with the store as a deposit and have not spent or taken back. */
  readonly deposit: number;
  /** Other records of theirs, joined into this one: searched by those names and numbers too. */
  readonly joined: readonly JoinedRecord[];
}

async function termsOf(qctx: Qctx, ids: readonly string[]): Promise<Map<string, CustomerTermsRow>> {
  return new Map((await termsOfCustomers(qctx, ids)).map((row) => [row.customerId, row]));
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

/** How often each customer came and when last, under the record they are kept under. */
function visitsUnderKept(
  records: CustomerRecords,
  rows: readonly { readonly id: string; readonly n: number; readonly last: number }[],
): ReadonlyMap<string, { readonly n: number; readonly last: number }> {
  const visits = new Map<string, { n: number; last: number }>();
  for (const row of rows) {
    const kept = records.kept(row.id);
    const seen = visits.get(kept);
    visits.set(kept, { n: (seen?.n ?? 0) + row.n, last: Math.max(seen?.last ?? 0, row.last) });
  }
  return visits;
}

export const customersInput = z.object({}).strict();

async function customersHandler(
  _input: z.output<typeof customersInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerListRow>> {
  const storeId = qctx.storeId ?? '';
  const recorded = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'createdAt', 'joinedInto'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .orderBy('id')
    .execute();
  const customers = recorded.filter((row) => row.joinedInto === null);
  const joined = recorded.filter((row) => row.joinedInto !== null);
  if (customers.length === 0) return { rows: [], nextCursor: null };
  const records = await customerRecords(qctx.db, storeId);
  const repairs = visitsUnderKept(
    records,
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
    ).map((row) => ({ id: row.customerId, n: Number(row.n), last: Number(row.last) })),
  );
  const purchases = visitsUnderKept(
    records,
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
    ).map((row) => ({ id: row.customerId ?? '', n: Number(row.n), last: Number(row.last) })),
  );
  const terms = await termsOf(
    qctx,
    customers.map((row) => row.id),
  );
  const repairOwed = underKept(await repairOwedOf(qctx, storeId), records);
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
      lastRepairAt: Math.max(Number(row.createdAt), repair?.last ?? 0),
      bonOwed: terms.get(row.id)?.bonOwed ?? 0,
      owed: (terms.get(row.id)?.bonOwed ?? 0) + (repairOwed.get(row.id) ?? 0),
      bonLimit: terms.get(row.id)?.bonLimit ?? 0,
      deposit: terms.get(row.id)?.deposit ?? 0,
      joined: joined
        .filter((one) => one.joinedInto === row.id)
        .map(({ id, name, phone }) => ({ id, name, phone })),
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
  /** Other records of this customer, joined into this one ("Gabungkan pelanggan"). */
  readonly joined: readonly JoinedRecord[];
  /** When their KTP was last kept here; null while none is. */
  readonly ktpAt: number | null;
}

export const customerInput = z.object({ customerId: zUuid }).strict();

async function customerHandler(
  input: z.output<typeof customerInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerRow>> {
  const records = await customerRecords(qctx.db, qctx.storeId ?? '');
  const row = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('id', '=', records.kept(input.customerId))
    .executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const others = records.all(row.id).slice(1);
  const joined =
    others.length === 0
      ? []
      : await qctx.db
          .selectFrom('repairCustomers')
          .select(['id', 'name', 'phone'])
          .where('id', 'in', others)
          .orderBy('id')
          .execute();
  const terms = (await termsOf(qctx, [row.id])).get(row.id)!;
  const link = await qctx.db
    .selectFrom('salesOrderLinks')
    .select('code')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('customerId', '=', row.id)
    .executeTakeFirst();
  const ktp = await qctx.db
    .selectFrom('salesCustomerKtpMarks')
    .select((eb) => eb.fn.max('markedAt').as('at'))
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('customerId', 'in', [row.id, ...others])
    .executeTakeFirst();
  const ktpAt = ktp?.at ?? null;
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
        joined,
        ktpAt: ktpAt === null ? null : Number(ktpAt),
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

/** One KTP kept for a customer, as an owner sees it. */
export interface CustomerKtpRow {
  readonly id: string;
  readonly nik: string;
  /** The name as the KTP has it. */
  readonly name: string;
  /** Null for a photo this version cannot read. */
  readonly photo: MediaRef | null;
  readonly recordedBy: string;
  readonly recordedByName: string | null;
  readonly recordedAt: number;
}

async function customerKtpHandler(
  input: z.output<typeof customerInput>,
  qctx: Qctx,
): Promise<QueryPage<CustomerKtpRow>> {
  const mine = (await customerRecords(qctx.db, qctx.storeId ?? '')).all(input.customerId);
  const rows = await qctx.db
    .selectFrom('salesCustomerKtps')
    .select(['id', 'nik', 'name', 'photoJson', 'recordedBy', 'recordedAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('customerId', 'in', [...mine])
    .orderBy('recordedAt', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const people = await userNames(
    qctx.db,
    rows.map((row) => row.recordedBy),
  );
  return {
    rows: rows.map(({ photoJson, recordedAt, ...row }) => {
      const photo = zMediaRef.safeParse(JSON.parse(photoJson));
      return {
        ...row,
        recordedByName: people.get(row.recordedBy) ?? null,
        photo: photo.success ? photo.data : null,
        recordedAt: Number(recordedAt),
      };
    }),
    nextCursor: null,
  };
}

/** Every KTP kept for a customer, the one in force first, so a swapped one is not hidden. */
export const customerKtpQuery = {
  name: 'customerKtp',
  permission: SALES_PERMISSION.readKtp,
  input: customerInput,
  handler: customerKtpHandler,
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
  const mine = (await customerRecords(qctx.db, storeId)).all(input.customerId);
  const sales = await qctx.db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'total', 'pieces', 'soldAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', [...mine])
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
  const mine = (await customerRecords(qctx.db, storeId)).all(input.customerId);
  const sales = await qctx.db
    .selectFrom('salesSales')
    .select('id')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', [...mine])
    .execute();
  const opening = await qctx.db
    .selectFrom('salesOpeningBons')
    .select(['id', 'dueOn'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('customerId', 'in', [...mine])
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
      { documentKind: DEPOSIT_DOCUMENT_KIND, documentId: mine[0] ?? input.customerId, dueOn: null },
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
