// "Perlu ditagih": the customers of this store to bill today, each with what they owe as the bill
// lists it. The rule is in billing-due.ts; nothing is sent by the app: a Manajer or owner opens
// WhatsApp and presses send, and that tap is recorded.
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zMsEpoch, zUuid } from '@bolusi/schemas';

import { DEPOSIT_DOCUMENT_KIND, SYSTEM_ACCOUNT } from '../money/constants.js';
import type { MoneyDatabase } from '../money/schema.js';
import { customerContacts, customerRecords } from '../shared/same-customer.js';
import { userNames } from '../shared/user-names.js';
import {
  billingOrder,
  billingStanding,
  type BilledDebt,
  type BillingEntry,
  type BillingKind,
  type BillingStanding,
} from './billing-due.js';
import { SALES_PERMISSION } from './constants.js';
import { bonOpenOf, type OpenBon } from './queries.js';
import type { SalesDatabase } from './schema.js';

type Qctx = QueryContext<SalesDatabase>;

export interface BillingRow extends Omit<BillingStanding, 'sent' | 'promise'> {
  readonly customerId: string;
  readonly name: string;
  readonly phone: string | null;
  /** Oldest first, as the bill lists them. */
  readonly debts: readonly BilledDebt[];
  readonly owed: number;
  readonly sentAt: number | null;
  readonly sentByName: string | null;
  /** The day they promised to pay, and who noted it. */
  readonly promisedOn: number | null;
  readonly promisedByName: string | null;
}

/** A customer's row from what they owe and what was sent or promised; null when they owe nothing. */
export function billingRow(
  customer: Pick<BillingRow, 'customerId' | 'name' | 'phone'>,
  owed: readonly BilledDebt[],
  history: readonly BillingEntry[],
  now: number,
  nameOf: (userId: string) => string | null,
): BillingRow | null {
  const standing = billingStanding(owed, history, now);
  if (standing === null) return null;
  const { sent, promise, ...rest } = standing;
  return {
    ...rest,
    ...customer,
    debts: [...owed].sort((a, b) => (a.dueOn ?? a.since) - (b.dueOn ?? b.since)),
    owed: owed.reduce((sum, debt) => sum + debt.balance, 0),
    sentAt: sent?.madeAt ?? null,
    sentByName: sent === null ? null : nameOf(sent.madeBy),
    promisedOn: promise?.promisedOn ?? null,
    promisedByName: promise === null ? null : nameOf(promise.madeBy),
  };
}

/** An open bon or servisan as a debt to bill; an owner's one-off servisan has no due date. */
export function billedDebt(open: OpenBon): BilledDebt {
  return {
    documentId: open.documentId,
    documentKind: open.documentKind,
    documentLabel: open.documentLabel,
    balance: open.owed,
    since: open.soldAt,
    dueOn: open.bon ? open.dueOn : null,
  };
}

/** Titipan spent past what was in it, by two phones offline: owed since it was last spent. */
export function overspentDebt(documentId: string, balance: number, since: number): BilledDebt {
  return {
    documentId,
    documentKind: DEPOSIT_DOCUMENT_KIND,
    documentLabel: '',
    balance,
    since,
    dueOn: null,
  };
}

/** Each deposit document standing below zero, by how much, and when it was last spent from. */
async function overspentDeposits(
  qctx: Qctx,
  storeId: string,
): Promise<readonly { readonly customerId: string; readonly left: number; readonly at: number }[]> {
  const rows = await (qctx.db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyLines')
    .select([
      'documentId',
      sql<string | number>`COALESCE(SUM(credit - debit), 0)`.as('left'),
      sql<string | number>`COALESCE(MAX(CASE WHEN debit > 0 THEN at END), 0)`.as('spentAt'),
    ])
    .where('storeId', '=', storeId)
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('documentKind', '=', DEPOSIT_DOCUMENT_KIND)
    .groupBy('documentId')
    .execute();
  return rows.flatMap((row) =>
    row.documentId === null || Number(row.left) === 0
      ? []
      : [{ customerId: row.documentId, left: Number(row.left), at: Number(row.spentAt) }],
  );
}

/** `customerId`: that customer alone, to be billed today or not. */
export const billingsInput = z.object({ now: zMsEpoch, customerId: zUuid.optional() }).strict();

export async function billingsHandler(
  input: z.output<typeof billingsInput>,
  qctx: Qctx,
): Promise<QueryPage<BillingRow>> {
  const storeId = qctx.storeId ?? '';
  const records = await customerRecords(qctx.db, storeId);
  const asked = input.customerId === undefined ? null : records.all(input.customerId);
  const debts = new Map<string, BilledDebt[]>();
  const owes = (customerId: string, debt: BilledDebt): void => {
    const kept = records.kept(customerId);
    debts.set(kept, [...(debts.get(kept) ?? []), debt]);
  };
  for (const [customerId, open] of await bonOpenOf(qctx, storeId, asked)) {
    for (const one of open) owes(customerId, billedDebt(one));
  }
  // A joined customer's deposits count together, as their page does.
  const deposits = new Map<string, { left: number; at: number }>();
  for (const { customerId, left, at } of await overspentDeposits(qctx, storeId)) {
    const kept = records.kept(customerId);
    if (asked !== null && !asked.includes(kept)) continue;
    const before = deposits.get(kept);
    deposits.set(kept, { left: (before?.left ?? 0) + left, at: Math.max(before?.at ?? 0, at) });
  }
  for (const [kept, { left, at }] of deposits) {
    if (left < 0) owes(kept, overspentDebt(kept, -left, at));
  }
  if (debts.size === 0) return { rows: [], nextCursor: null };

  const history = new Map<string, BillingEntry[]>();
  let billings = qctx.db
    .selectFrom('salesBillings')
    .select(['customerId', 'kind', 'promisedOn', 'madeBy', 'madeAt'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId);
  if (asked !== null) billings = billings.where('customerId', 'in', asked);
  for (const row of await billings.orderBy('madeAt').orderBy('id').execute()) {
    const kept = records.kept(row.customerId);
    if (!debts.has(kept)) continue;
    const entries = history.get(kept) ?? [];
    entries.push({
      kind: row.kind as BillingKind,
      promisedOn: row.promisedOn === null ? null : Number(row.promisedOn),
      madeBy: row.madeBy,
      madeAt: Number(row.madeAt),
    });
    history.set(kept, entries);
  }
  const people = await userNames(
    qctx.db,
    [...history.values()].flatMap((entries) => entries.map((entry) => entry.madeBy)),
  );
  const contactOf = await customerContacts(qctx.db, storeId);
  const customers = await qctx.db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', storeId)
    .where('id', 'in', [...debts.keys()])
    .execute();
  const rows = customers
    .flatMap((customer) => {
      const { name, phone } = contactOf({ ...customer, customerId: customer.id });
      const row = billingRow(
        { customerId: customer.id, name, phone },
        debts.get(customer.id) ?? [],
        history.get(customer.id) ?? [],
        input.now,
        (id) => people.get(id) ?? null,
      );
      return row !== null && (row.due || asked !== null) ? [row] : [];
    })
    .sort((a, b) => billingOrder(a, b) || a.customerId.localeCompare(b.customerId));
  return { rows, nextCursor: null };
}

export const billingsQuery = {
  name: 'billings',
  permission: SALES_PERMISSION.bill,
  input: billingsInput,
  handler: billingsHandler,
} as const;
