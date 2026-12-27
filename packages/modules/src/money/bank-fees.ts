// "Biaya bank" (owner decision 2026-12-24): what a bank or provider keeps of each QRIS and card
// payment. The owner sets a method's fee once; every night the server works out the day's fee per
// method and records it in the owners' book, so a bank account, Laba rugi and Arus kas hold what
// really arrives without anyone typing it. A payment that came late or was cancelled, or a fee set
// from an earlier day, puts the days within `FEE_DAYS_BACK` right the next night.
//
// - A payment above `freeUpTo` pays the percentage of its whole amount; one up to it pays nothing
//   (the QRIS rule for small payments).
// - Xendit says what it kept of each payment: that is used rather than the percentage, once known.
//
// Platform-free: the ops, appliers, rules and reads the server and both apps share.
import { z } from 'zod';

import type {
  OpRule,
  ProjectionApplier,
  ProjectionTableManifest,
  QueryContext,
  QueryPage,
  ReadonlyProjectionDb,
} from '@bolusi/core';
import {
  addStoreDays,
  storeDayBounds,
  storeDayOf,
  zMsEpoch,
  zUuid,
  type SignedOperation,
} from '@bolusi/schemas';

import {
  BANK_FEE_KIND,
  MAX_AMOUNT,
  MONEY_FEE_RATE_ENTITY,
  MONEY_PERMISSION,
  SYSTEM_ACCOUNT,
  paymentAccountIdOf,
  paymentAccountRef,
} from './constants.js';
import { MONEY_REFUSALS } from './rules.js';
import type { MoneyDatabase } from './schema.js';

/** How far back a fee may start; the nightly count reaches one day further (`feeWindow`). */
export const FEE_DAYS_BACK = 31;
/** The highest fee a method takes: 10%, in hundredths of a percent. */
export const MAX_FEE_PERCENT = 1000;
/** The methods a bank or provider keeps a fee on: a transfer reaches the bank whole. */
export const FEE_KINDS: readonly string[] = ['qris', 'edc'];
/** What a method's bank or provider keeps; a percentage of 0 means nothing is counted. */
export interface Fee {
  /** Hundredths of a percent: 30 is 0,3%. */
  readonly percent: number;
  /** A payment up to this pays no fee. */
  readonly freeUpTo: number;
}

/**
 * The official QRIS fees (MDR) since 1 October 2026, by the size of business the bank registered
 * (bca.co.id, "Informasi Penyesuaian MDR Transaksi QRIS"): the owner picks one, or types another.
 */
export const QRIS_FEES = {
  micro: { percent: 30, freeUpTo: 500_000 },
  regular: { percent: 70, freeUpTo: 100_000 },
} as const satisfies Readonly<Record<string, Fee>>;

/** Whether two fees keep the same; how much is free means nothing where nothing is kept. */
export const sameFee = (a: Fee, b: Fee): boolean =>
  a.percent === b.percent && (a.percent === 0 || a.freeUpTo === b.freeUpTo);

/** What is kept of one payment, in whole rupiah. */
export function feeOn(fee: Fee, amount: number): number {
  return amount <= fee.freeUpTo ? 0 : Math.round((amount * fee.percent) / 10_000);
}

// ── ops ────────────────────────────────────────────────────────────────────────────────────────

const zStoreDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((day) => {
    const at = Date.parse(`${day}T00:00:00Z`);
    return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day);
  }, 'a day');

export const feeRateSetPayload = z
  .object({
    accountId: zUuid,
    percent: z.number().int().min(0).max(MAX_FEE_PERCENT),
    freeUpTo: z.number().int().min(0).max(MAX_AMOUNT),
    /** The first store day it counts from. */
    from: zStoreDay,
  })
  .strict();
type FeeRateSet = z.output<typeof feeRateSetPayload>;

export const bankFeeRecordedPayload = z
  .object({
    account: z.string().regex(/^account:[0-9a-f-]{36}$/),
    /** The last millisecond of the store day the fee is for. */
    at: zMsEpoch,
    amount: z.number().int().min(0).max(MAX_AMOUNT),
  })
  .strict();
type BankFeeRecorded = z.output<typeof bankFeeRecordedPayload>;

// ── projection ─────────────────────────────────────────────────────────────────────────────────

export const moneyFeeRatesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    account_id: 'text',
    percent: 'integer',
    free_up_to: 'integer',
    from_day: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: MONEY_FEE_RATE_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

type Applier = ProjectionApplier<MoneyDatabase>;

export const feeRateSetApplier: Applier = async (db, op) => {
  const payload = op.payload as unknown as FeeRateSet;
  await db
    .insertInto('moneyFeeRates')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId,
      accountId: payload.accountId,
      percent: payload.percent,
      freeUpTo: payload.freeUpTo,
      fromDay: payload.from,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

/** A day's fee: the entry and its lines, replaced whole when the server counts the day again. */
export const bankFeeRecordedApplier: Applier = async (db, op) => {
  const { account, at, amount } = op.payload as unknown as BankFeeRecorded;
  const own = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  await db
    .insertInto('moneyOwnerEntries')
    .values({
      id: op.entityId,
      ...own,
      kind: BANK_FEE_KIND,
      account,
      amount,
      name: null,
      lifeMonths: null,
      interest: null,
      loanId: null,
      createdBy: op.userId,
      createdAt: at,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    })
    .onConflict((oc) => oc.column('id').doUpdateSet({ amount }))
    .execute();
  await db.deleteFrom('moneyOwnerLines').where('entryId', '=', op.entityId).execute();
  if (amount === 0) return;
  const line = { ...own, entryId: op.entityId, documentKind: null, documentId: null, at };
  await db
    .insertInto('moneyOwnerLines')
    .values([
      {
        ...line,
        id: `${op.entityId}:0`,
        account: SYSTEM_ACCOUNT.bankFees,
        debit: amount,
        credit: 0,
      },
      { ...line, id: `${op.entityId}:1`, account, debit: 0, credit: amount },
    ])
    .execute();
};

// ── rules ──────────────────────────────────────────────────────────────────────────────────────

type Rule = OpRule<MoneyDatabase>;
type Db = ReadonlyProjectionDb<MoneyDatabase>;
const { refuse } = MONEY_REFUSALS;

/** The method as saved, whether it is a store's own or shared. */
function methodOf(db: Db, op: SignedOperation, accountId: string) {
  return db
    .selectFrom('moneyAccounts')
    .select(['storeId', 'kind'])
    .where('id', '=', accountId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
}

function notUsable(accountId: string) {
  return refuse('accountNotUsable', {
    code: 'VALIDATION_FAILED',
    details: { field: 'accountId', issue: 'not a QRIS or card machine', accountId },
  });
}

/** The days a fee set on `today` may count from. */
export function feeStartDays(today: string): { readonly first: string; readonly last: string } {
  return { first: addStoreDays(today, -FEE_DAYS_BACK), last: today };
}

/**
 * A method's fee: a store's own method at its store, a shared one for the whole business, from a day
 * the server still keeps right.
 */
export const feeRateSetRule: Rule = async (op, { db }) => {
  const { accountId, from } = op.payload as unknown as FeeRateSet;
  const method = await methodOf(db, op, accountId);
  if (method === undefined || !FEE_KINDS.includes(method.kind)) throw notUsable(accountId);
  if (method.storeId !== op.storeId) {
    throw refuse('notThisStore', {
      code: 'PERMISSION_DENIED',
      details: { reason: 'restriction_violated', entityId: accountId },
    });
  }
  const { first, last } = feeStartDays(storeDayOf(op.timestamp));
  if (from < first || from > last) {
    throw refuse('feeStart', {
      code: 'VALIDATION_FAILED',
      details: { field: 'from', issue: 'not within the days still counted' },
    });
  }
};

/** A day's fee is the server's own count: one record per method and store day. */
export const bankFeeRecordedRule: Rule = async (op, { db, bySystem }) => {
  if (bySystem !== true) {
    throw refuse('onlyByServer', {
      code: 'PERMISSION_DENIED',
      details: { field: 'type', issue: 'written only by the server' },
    });
  }
  const { account, at } = op.payload as unknown as BankFeeRecorded;
  const accountId = paymentAccountIdOf(account) ?? '';
  const method = await methodOf(db, op, accountId);
  if (method === undefined || !FEE_KINDS.includes(method.kind)) throw notUsable(accountId);
  const standing = await db
    .selectFrom('moneyOwnerEntries')
    .select(['id', 'kind', 'account', 'createdAt'])
    .where('storeId', '=', op.storeId ?? '')
    .where((eb) =>
      eb.or([
        eb('id', '=', op.entityId),
        eb.and([
          eb('kind', '=', BANK_FEE_KIND),
          eb('account', '=', account),
          eb('createdAt', '=', at),
        ]),
      ]),
    )
    .execute();
  const same = standing.every(
    (row) =>
      row.id === op.entityId &&
      row.kind === BANK_FEE_KIND &&
      row.account === account &&
      Number(row.createdAt) === at,
  );
  if (!same || at !== storeDayBounds(at).end - 1) {
    throw refuse('alreadyRecorded', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'one fee per method and day', entityId: op.entityId },
    });
  }
};

// ── counting (server) ──────────────────────────────────────────────────────────────────────────

/** A fee and the first store day it counts from. */
export interface Rate extends Fee {
  readonly fromDay: string;
}

/**
 * A method's fees, in the order they were set, with one more. The same fee set again right after
 * itself is its first day put right, earlier or later, so it takes the place of the one before.
 */
export function withRate(rates: readonly Rate[], rate: Rate): readonly Rate[] {
  const last = rates.at(-1);
  return [...(last !== undefined && sameFee(last, rate) ? rates.slice(0, -1) : rates), rate];
}

/** The fee on a day, of the rates in the order they were set: the last that had started by then. */
function rateOn(rates: readonly Rate[], day: string): Rate | null {
  return rates.filter((rate) => rate.fromDay <= day).at(-1) ?? null;
}

/**
 * What the bank kept of a payment made at `at`, as far as the fees set tell: one from before the
 * first fee starts is taken to have had that fee.
 */
export function feeKept(rates: readonly Rate[], at: number, amount: number): number {
  const [first] = [...rates].sort((a, b) => (a.fromDay < b.fromDay ? -1 : 1));
  const rate = rateOn(rates, storeDayOf(at)) ?? first;
  return rate === undefined ? 0 : feeOn(rate, amount);
}

/** Every method's fees of a store, in the order they were set, by the method's id. */
export async function ratesByAccount(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
): Promise<Map<string, readonly Rate[]>> {
  const rows = await db
    .selectFrom('moneyFeeRates')
    .select(['accountId', 'percent', 'freeUpTo', 'fromDay'])
    .where('tenantId', '=', scope.tenantId)
    .where((eb) => eb.or([eb('storeId', '=', scope.storeId), eb('storeId', 'is', null)]))
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const rates = new Map<string, readonly Rate[]>();
  for (const row of rows) {
    const rate = {
      percent: Number(row.percent),
      freeUpTo: Number(row.freeUpTo),
      fromDay: row.fromDay,
    };
    rates.set(row.accountId, withRate(rates.get(row.accountId) ?? [], rate));
  }
  return rates;
}

/**
 * The days counted at `now`: the whole store days before today, back to the earliest a fee set
 * yesterday may start, since a fee's first count is the night after it was set.
 */
export function feeWindow(now: number): { readonly from: number; readonly before: number } {
  const before = storeDayBounds(now).start;
  return { from: storeDayBounds(before - (FEE_DAYS_BACK + 1) * 86_400_000).start, before };
}

/** A day's fee to record: under the record it stands as, or a new one. */
export interface FeeToRecord {
  readonly entryId: string | null;
  readonly payload: BankFeeRecorded;
}

/**
 * The fees of one store that do not stand as they should: each method's day whose payments, fee or
 * provider's own figures say another amount than is recorded. Nothing when every day is right.
 */
export async function feesToRecord(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  now: number,
  /** What Xendit kept of its payments, by the payment's reference. */
  kept: ReadonlyMap<string, number>,
): Promise<FeeToRecord[]> {
  const { from, before } = feeWindow(now);
  const rates = await ratesByAccount(db, scope);
  const methods = new Map(
    (
      await db
        .selectFrom('moneyAccounts')
        .select(['id'])
        .where('tenantId', '=', scope.tenantId)
        .where('kind', 'in', [...FEE_KINDS])
        .execute()
    ).map(({ id }) => [paymentAccountRef(id), rates.get(id) ?? []] as const),
  );
  if (methods.size === 0) return [];
  const payments = await db
    .selectFrom('moneyEntries')
    .select(['account', 'amount', 'createdAt', 'provider', 'reference'])
    .where('storeId', '=', scope.storeId)
    .where('kind', '=', 'payment_received')
    .where('account', 'in', [...methods.keys()])
    .where('voidedAt', 'is', null)
    .where('createdAt', '>=', from)
    .where('createdAt', '<', before)
    .execute();
  const fees = new Map<string, { account: string; at: number; amount: number }>();
  for (const payment of payments) {
    const account = payment.account!;
    const paidAt = Number(payment.createdAt);
    const rate = rateOn(methods.get(account)!, storeDayOf(paidAt));
    const known =
      payment.provider === null ? undefined : kept.get((payment.reference ?? '').trim());
    const fee = known ?? (rate === null ? 0 : feeOn(rate, Number(payment.amount)));
    if (fee === 0) continue;
    const at = storeDayBounds(paidAt).end - 1;
    const key = `${account}@${String(at)}`;
    fees.set(key, { account, at, amount: (fees.get(key)?.amount ?? 0) + fee });
  }
  const standing = await db
    .selectFrom('moneyOwnerEntries')
    .select(['id', 'account', 'amount', 'createdAt'])
    .where('storeId', '=', scope.storeId)
    .where('kind', '=', BANK_FEE_KIND)
    .where('createdAt', '>=', from)
    .where('createdAt', '<', before)
    .execute();
  const wrong: FeeToRecord[] = [];
  for (const row of standing) {
    const { account } = row;
    const at = Number(row.createdAt);
    const key = `${account}@${String(at)}`;
    const amount = fees.get(key)?.amount ?? 0;
    fees.delete(key);
    if (amount !== Number(row.amount)) {
      wrong.push({ entryId: row.id, payload: { account, at, amount } });
    }
  }
  return [...wrong, ...[...fees.values()].map((payload) => ({ entryId: null, payload }))].sort(
    (a, b) => a.payload.at - b.payload.at || (a.payload.account < b.payload.account ? -1 : 1),
  );
}

// ── reading ────────────────────────────────────────────────────────────────────────────────────

/** The fee that counts now, since when, and every one before it, in the order they were set. */
export interface MethodFee extends Rate {
  readonly accountId: string;
  readonly rates: readonly Rate[];
}

export const methodFeesInput = z.object({}).strict();

/** The fee that counts now for each method this person keeps the fees of. */
export const methodFeesQuery = {
  name: 'methodFees',
  permission: MONEY_PERMISSION.recordAccountMoney,
  input: methodFeesInput,
  handler: async (
    _input: z.output<typeof methodFeesInput>,
    qctx: QueryContext<MoneyDatabase>,
  ): Promise<QueryPage<MethodFee>> => {
    const rates = await ratesByAccount(qctx.db, {
      tenantId: qctx.tenantId,
      storeId: qctx.storeId ?? '',
    });
    return {
      // No fee starts after the day it is set, so the last one set is the one that counts.
      rows: [...rates].map(([accountId, all]) => ({ accountId, ...all.at(-1)!, rates: all })),
      nextCursor: null,
    };
  },
} as const;
