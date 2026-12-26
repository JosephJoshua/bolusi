// The supplier payment queries: a bill's payments, one payment, a supplier's credit and where a
// payment may come from. Read only with "Tagihan supplier" (the pay sources with "Bayar supplier").
import { z } from 'zod';

import { readStores, type QueryContext, type QueryPage } from '@bolusi/core';
import { keepsCounter } from '@bolusi/schemas';

import {
  CASH_ACCOUNT,
  DRAWER_KIND,
  MONEY_PERMISSION,
  paymentAccountIdOf,
} from '../../money/constants.js';
import { seesExpected } from '../../money/kas.js';
import { cashBalance, drawersHandler, paymentAccountsHandler } from '../../money/queries.js';
import type { MoneyDatabase } from '../../money/schema.js';
import { userNames } from '../../shared/user-names.js';
import { OWNER_FUNDS, PURCHASING_PERMISSION } from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { storeBalances, takesCreditGivenBack } from './balances.js';
import { countSettledSince, settledCountsThrough } from '../../money/rules.js';

type Qctx = QueryContext<PurchasingDatabase>;

/** Where a payment came from, as the screens name it: `cash` is any of the store's drawers. */
export type PaymentSourceKind = 'cash' | 'bank' | 'owner';

export interface PaymentRow {
  readonly id: string;
  readonly supplierId: string;
  readonly billId: string | null;
  /** Paid through "Bayar titip jual": it pays Titip jual and no bill. */
  readonly consignment: boolean;
  readonly amount: number;
  readonly source: string;
  readonly sourceKind: PaymentSourceKind;
  /**
   * The drawer's or bank account's name; null for the main drawer until it is named, the owner's
   * money, or an account not known here.
   */
  readonly accountName: string | null;
  /** The store has more than one drawer, so its unnamed main one reads "Laci utama", as Kas says. */
  readonly severalDrawers: boolean;
  readonly reference: string | null;
  readonly note: string | null;
  readonly createdBy: string;
  readonly createdByName: string | null;
  readonly createdAt: number;
  readonly voidedAt: number | null;
  readonly voidedByName: string | null;
  readonly voidReason: string | null;
  /** Its drawer was counted after it and an owner settled that count: it can no longer be cancelled. */
  readonly drawerSettled: boolean;
}

/**
 * Whether a payment can still be cancelled, as its rule holds it: standing, and its drawer not counted
 * and settled since. A Gudang payment reads the same.
 */
export function paymentCancellable(
  payment: Pick<PaymentRow, 'voidedAt' | 'drawerSettled'>,
): boolean {
  return payment.voidedAt === null && !payment.drawerSettled;
}

export function sourceKindOf(source: string): PaymentSourceKind {
  if (source === CASH_ACCOUNT) return 'cash';
  return source === OWNER_FUNDS ? 'owner' : 'bank';
}

interface SourceAccount {
  readonly name: string;
  readonly drawer: boolean;
}

/**
 * The store's drawers and bank accounts that payments came from. A drawer's name is read by anyone
 * who sees the payment, as they pay from it; a bank account's only where this person may read money.
 */
export async function sourceAccounts(
  qctx: Qctx,
  sources: readonly string[],
): Promise<Map<string, SourceAccount>> {
  const idOf = (source: string): string | null =>
    source === CASH_ACCOUNT ? qctx.storeId : paymentAccountIdOf(source);
  const ids = [...new Set(sources.map(idOf).filter((id): id is string => id !== null))];
  if (ids.length === 0) return new Map();
  const rows = await (qctx.db as unknown as Qctx['db'] & QueryContext<MoneyDatabase>['db'])
    .selectFrom('moneyAccounts')
    .select(['id', 'name', 'kind'])
    .where('tenantId', '=', qctx.tenantId)
    .where('id', 'in', ids)
    .execute();
  const readsMoney = qctx.hasPermission(MONEY_PERMISSION.read);
  const found = new Map<string, SourceAccount>();
  for (const row of rows) {
    const drawer = row.kind === DRAWER_KIND;
    if (!drawer && !readsMoney) continue;
    found.set(row.id === qctx.storeId ? CASH_ACCOUNT : `account:${row.id}`, {
      name: row.name,
      drawer,
    });
  }
  return found;
}

/** A store's payments, oldest first, as the screens read them. */
export async function paymentRows(
  qctx: Qctx,
  where: {
    readonly billId?: string;
    readonly paymentId?: string;
    /** The payments for this supplier's Titip jual. */
    readonly consignmentOf?: string;
  },
): Promise<PaymentRow[]> {
  let query = qctx.db
    .selectFrom('purchasingPayments')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId);
  if (where.billId !== undefined) query = query.where('billId', '=', where.billId);
  if (where.paymentId !== undefined) query = query.where('id', '=', where.paymentId);
  if (where.consignmentOf !== undefined) {
    query = query.where('supplierId', '=', where.consignmentOf).where('consignment', '=', 1);
  }
  const rows = await query.orderBy('createdAt').orderBy('id').execute();
  const through = await settledCountsThrough(
    qctx.db as unknown as Parameters<typeof settledCountsThrough>[0],
    qctx.storeId ?? '',
    rows.filter((row) => row.voidedAt === null).map((row) => row.source),
  );
  const [names, accounts, drawers] = await Promise.all([
    userNames(
      qctx.db,
      rows.flatMap((row) => [row.createdBy, row.voidedBy]),
    ),
    sourceAccounts(
      qctx,
      rows.map((row) => row.source),
    ),
    rows.length === 0
      ? Promise.resolve(0)
      : drawersHandler(
          { includeInactive: false },
          qctx as unknown as QueryContext<MoneyDatabase>,
        ).then((page) => page.rows.length),
  ]);
  return rows.map((row) => ({
    id: row.id,
    supplierId: row.supplierId,
    billId: row.billId,
    consignment: Number(row.consignment) === 1,
    amount: Number(row.amount),
    source: row.source,
    sourceKind: accounts.get(row.source)?.drawer === true ? 'cash' : sourceKindOf(row.source),
    accountName: accounts.get(row.source)?.name ?? null,
    severalDrawers: drawers > 1,
    reference: row.reference,
    note: row.note,
    createdBy: row.createdBy,
    createdByName: names.get(row.createdBy) ?? null,
    createdAt: Number(row.createdAt),
    voidedAt: row.voidedAt === null ? null : Number(row.voidedAt),
    voidedByName: row.voidedBy === null ? null : (names.get(row.voidedBy) ?? null),
    voidReason: row.voidReason,
    drawerSettled:
      row.voidedAt === null && countSettledSince(through, row.source, Number(row.createdAt)),
  }));
}

// ── supplierPayment ────────────────────────────────────────────────────────────────────────────

export const supplierPaymentInput = z.object({ paymentId: z.string().min(1) }).strict();

export const supplierPaymentQuery = {
  name: 'supplierPayment',
  permission: PURCHASING_PERMISSION.bills,
  input: supplierPaymentInput,
  handler: async (
    input: z.output<typeof supplierPaymentInput>,
    qctx: Qctx,
  ): Promise<QueryPage<PaymentRow>> => ({
    rows: await paymentRows(qctx, { paymentId: input.paymentId }),
    nextCursor: null,
  }),
} as const;

// ── supplierPaymentGivenBack ───────────────────────────────────────────────────────────────────

/**
 * Whether the supplier already gave back credit this payment made: without it, more would have come
 * back than the store ever had with them. Titip jual money makes no credit.
 */
export const supplierPaymentGivenBackQuery = {
  name: 'supplierPaymentGivenBack',
  permission: PURCHASING_PERMISSION.bills,
  input: supplierPaymentInput,
  handler: async (
    input: z.output<typeof supplierPaymentInput>,
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly givenBack: boolean }>> => {
    const payment = (await paymentRows(qctx, { paymentId: input.paymentId }))[0];
    if (payment === undefined || payment.consignment) return { rows: [], nextCursor: null };
    const { supplierId } = payment;
    const [now, without] = await Promise.all([
      storeBalances(qctx, [supplierId]),
      storeBalances(qctx, [supplierId], { withoutPayment: payment.id }),
    ]);
    const givenBack = takesCreditGivenBack(
      now.creditLeft.get(supplierId) ?? 0,
      without.creditLeft.get(supplierId) ?? 0,
    );
    return { rows: [{ givenBack }], nextCursor: null };
  },
} as const;

// ── paymentParties ─────────────────────────────────────────────────────────────────────────────

export const paymentPartiesInput = z.object({ ids: z.array(z.string().min(1)).max(200) }).strict();

/** Who the money of a supplier or Gudang record went to or came from. */
export interface PaymentPartyRow {
  readonly id: string;
  readonly kind: 'supplier' | 'gudang';
  readonly partyId: string;
  /** The supplier's name; null for a Gudang, a store the app names itself. */
  readonly name: string | null;
}

/** Whose each payment to a supplier or Gudang and each supplier refund is, for Kas by its entry's id. */
export const paymentPartiesQuery = {
  name: 'paymentParties',
  permission: PURCHASING_PERMISSION.bills,
  input: paymentPartiesInput,
  handler: async (
    { ids }: z.output<typeof paymentPartiesInput>,
    qctx: Qctx,
  ): Promise<QueryPage<PaymentPartyRow>> => {
    if (ids.length === 0) return { rows: [], nextCursor: null };
    const { db } = qctx;
    const suppliers = await db
      .selectFrom(
        db
          .selectFrom('purchasingPayments')
          .select(['id', 'supplierId'])
          .where('tenantId', '=', qctx.tenantId)
          .where('storeId', '=', qctx.storeId)
          .where('id', 'in', ids)
          .unionAll(
            db
              .selectFrom('purchasingRefunds')
              .select(['id', 'supplierId'])
              .where('tenantId', '=', qctx.tenantId)
              .where('storeId', '=', qctx.storeId)
              .where('id', 'in', ids),
          )
          .as('p'),
      )
      .innerJoin('purchasingSuppliers as s', 's.id', 'p.supplierId')
      .select(['p.id', 's.id as partyId', 's.name'])
      .execute();
    const gudangs = await qctx.db
      .selectFrom('purchasingGudangPayments')
      .select(['id', 'gudangId as partyId'])
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId)
      .where('id', 'in', ids)
      .execute();
    return {
      rows: [
        ...suppliers.map((row) => ({ ...row, kind: 'supplier' as const })),
        ...gudangs.map((row) => ({ ...row, kind: 'gudang' as const, name: null })),
      ],
      nextCursor: null,
    };
  },
} as const;

// ── supplierCredit ─────────────────────────────────────────────────────────────────────────────

export const supplierCreditInput = z.object({ supplierId: z.string().min(1) }).strict();

/** What the store has paid a supplier beyond their bills: it pays the next bill that falls due. */
export const supplierCreditQuery = {
  name: 'supplierCredit',
  permission: PURCHASING_PERMISSION.bills,
  input: supplierCreditInput,
  handler: async (
    input: z.output<typeof supplierCreditInput>,
    qctx: Qctx,
  ): Promise<QueryPage<{ readonly credit: number; readonly owed: number }>> => {
    const { credit, paid, bills } = await storeBalances(qctx, [input.supplierId]);
    const owed = bills.reduce((sum, bill) => sum + bill.total - (paid.get(bill.id) ?? 0), 0);
    return { rows: [{ credit: credit.get(input.supplierId) ?? 0, owed }], nextCursor: null };
  },
} as const;

// ── supplierRefunds ─────────────────────────────────────────────────────────────────────────────

/** Money a supplier gave back ("Terima uang dari supplier"): final, so it is only read. */
export interface SupplierRefundRow extends Pick<
  PaymentRow,
  'id' | 'amount' | 'sourceKind' | 'accountName' | 'severalDrawers' | 'reference' | 'createdAt'
> {
  readonly createdByName: string | null;
}

/** How many of the latest refunds the supplier's page lists. */
export const SUPPLIER_REFUNDS_SHOWN = 20;

export const supplierRefundsInput = z.object({ supplierId: z.string().min(1) }).strict();

/** What the supplier gave this store back, the latest first. */
export const supplierRefundsQuery = {
  name: 'supplierRefunds',
  permission: PURCHASING_PERMISSION.bills,
  input: supplierRefundsInput,
  handler: async (
    input: z.output<typeof supplierRefundsInput>,
    qctx: Qctx,
  ): Promise<QueryPage<SupplierRefundRow>> => {
    const rows = await qctx.db
      .selectFrom('purchasingRefunds')
      .select(['id', 'amount', 'account', 'reference', 'createdBy', 'createdAt'])
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId)
      .where('supplierId', '=', input.supplierId)
      .orderBy('createdAt', 'desc')
      .orderBy('id', 'desc')
      .limit(SUPPLIER_REFUNDS_SHOWN)
      .execute();
    if (rows.length === 0) return { rows: [], nextCursor: null };
    const [names, accounts, drawers] = await Promise.all([
      userNames(
        qctx.db,
        rows.map((row) => row.createdBy),
      ),
      sourceAccounts(
        qctx,
        rows.map((row) => row.account),
      ),
      drawersHandler(
        { includeInactive: false },
        qctx as unknown as QueryContext<MoneyDatabase>,
      ).then((page) => page.rows.length),
    ]);
    return {
      rows: rows.map((row) => ({
        id: row.id,
        amount: Number(row.amount),
        sourceKind: accounts.get(row.account)?.drawer === true ? 'cash' : sourceKindOf(row.account),
        accountName: accounts.get(row.account)?.name ?? null,
        severalDrawers: drawers > 1,
        reference: row.reference,
        createdByName: names.get(row.createdBy) ?? null,
        createdAt: Number(row.createdAt),
      })),
      nextCursor: null,
    };
  },
} as const;

// ── paymentSources ─────────────────────────────────────────────────────────────────────────────

export interface PaymentSourceRow {
  readonly source: string;
  readonly kind: PaymentSourceKind;
  /** The drawer's or bank account's name; null for the main drawer until an owner names it. */
  readonly name: string | null;
  /** A drawer's cash by its book, for whoever sees it (`seesExpected`); null otherwise. */
  readonly balance: number | null;
}

/** Whether the store asked about keeps cash drawers: a pure Gudang has no counter. */
async function keepsDrawers(qctx: Qctx): Promise<boolean> {
  const store = (await readStores(qctx.db)).find((one) => one.id === qctx.storeId);
  return keepsCounter(store?.kind ?? 'store');
}

/**
 * Where this person may pay a supplier from: each active drawer of the store they use (the main
 * one first; none at a pure Gudang), each of its active bank (transfer) accounts, and the owner's own money. The bank
 * accounts are money's; whoever may not read money sees only the drawers and the owner's money.
 */
export const paymentSourcesQuery = {
  name: 'paymentSources',
  permission: PURCHASING_PERMISSION.paySuppliers,
  input: z.object({}).strict(),
  handler: async (
    _input: Record<string, never>,
    qctx: Qctx,
  ): Promise<QueryPage<PaymentSourceRow>> => {
    const moneyCtx = qctx as unknown as QueryContext<MoneyDatabase>;
    const seesCash = seesExpected(
      (permission) => qctx.hasPermission(permission),
      (permission) => qctx.limitOf(permission),
    );
    const drawers = (await keepsDrawers(qctx))
      ? (await drawersHandler({ includeInactive: false }, moneyCtx)).rows.filter(
          (drawer) => drawer.usable && drawer.active,
        )
      : [];
    const banks = qctx.hasPermission(MONEY_PERMISSION.read)
      ? (
          await paymentAccountsHandler({ includeInactive: false, everyStore: false }, moneyCtx)
        ).rows.filter((account) => account.kind === 'transfer')
      : [];
    return {
      rows: [
        ...(await Promise.all(
          drawers.map(async (drawer) => ({
            source: drawer.ref,
            kind: 'cash' as const,
            name: drawer.name,
            balance: seesCash ? await cashBalance(moneyCtx, drawer.ref) : null,
          })),
        )),
        ...banks.map((account) => ({
          source: `account:${account.id}`,
          kind: 'bank' as const,
          name: account.name,
          balance: null,
        })),
        { source: OWNER_FUNDS, kind: 'owner', name: null, balance: null },
      ],
      nextCursor: null,
    };
  },
} as const;
