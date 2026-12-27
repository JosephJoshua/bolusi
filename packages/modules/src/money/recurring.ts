// A store's monthly costs ("Biaya rutin", owner decision 2026-12-16): rent, electricity, internet.
// An owner lists each with what it usually costs and the day of the month it is due. From that day
// it waits in Perlu dicek until it is recorded as a store cost ("Biaya toko", with its receipt like
// any other) or an owner skips that month; a cost cancelled later brings the month back. Nothing is
// recorded by itself: money only moves when someone pays it.
//
// Platform-free: the ops, appliers, rules and queries the server and both apps share.
import { z } from 'zod';

import type {
  OpRule,
  ProjectionApplier,
  ProjectionTableManifest,
  QueryContext,
  QueryPage,
} from '@bolusi/core';
import { storeMonth, zMoneyIdr, zUuid, type SignedOperation } from '@bolusi/schemas';

import { userNames } from '../shared/user-names.js';
import { zCategoryId } from './categories.js';
import { MAX_AMOUNT, MONEY_PERMISSION, MONEY_RECURRING_ENTITY } from './constants.js';
import { zMonth } from './cost-months.js';
import {
  addMonths,
  RECURRING_EVERY,
  RECURRING_MONTHS_BACK,
  recurringDueOn,
  restartsRecurring,
  recurringMonthStage,
  recurringMonthStepRefusal,
  recurringNextMonth,
  type RecurringEvery,
  type RecurringEveryMonths,
  type RecurringSettled,
} from './recurring-machine.js';
import { MONEY_REFUSALS } from './rules.js';
import type { MoneyDatabase } from './schema.js';

/** The latest day a cost may fall due, so every month has it. */
export const RECURRING_DUE_DAY_MAX = 28;
/** The most monthly costs a store lists. */
export const RECURRING_MAX = 50;
export const MAX_RECURRING_NAME = 60;

export const zRecurringEvery = z.literal(RECURRING_EVERY);

const savedV1Fields = {
  name: z.string().trim().min(1).max(MAX_RECURRING_NAME),
  category: zCategoryId.nullable(),
  amount: zMoneyIdr.min(1).max(MAX_AMOUNT),
  dueDay: z.number().int().min(1).max(RECURRING_DUE_DAY_MAX),
  active: z.boolean(),
};
export const recurringCostSavedPayloadV1 = z.object(savedV1Fields).strict();

/** Only a cost not paid every month names a month it is paid in. */
export const namesDueMonth = (cost: {
  readonly everyMonths: number;
  readonly dueMonth: string | null;
}): boolean => (cost.everyMonths === 1) === (cost.dueMonth === null);
export const DUE_MONTH_ISSUE = {
  message: 'a cost not paid every month names a month it is paid in',
  path: ['dueMonth'],
};

/** v2: a cost paid every 3, 6 or 12 months, with one of the months it falls due in. */
export const recurringCostSavedPayload = z
  .object({ ...savedV1Fields, everyMonths: zRecurringEvery, dueMonth: zMonth.nullable() })
  .strict()
  .refine(namesDueMonth, DUE_MONTH_ISSUE);

export const recurringCostSettledPayload = z
  .object({ month: zMonth, entryId: zUuid.nullable() })
  .strict();

// ── projection ─────────────────────────────────────────────────────────────────────────────────

export const moneyRecurringCostsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    name: 'text',
    category: 'text',
    amount: 'integer',
    due_day: 'integer',
    every_months: 'integer',
    due_month: 'text',
    active: 'integer',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: MONEY_RECURRING_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const moneyRecurringSettledTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    recurring_id: 'text',
    month: 'text',
    entry_id: 'text',
    settled_by: 'text',
    settled_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: MONEY_RECURRING_ENTITY,
  entityIdColumn: 'recurring_id',
  projectionVersion: 1,
};

type Applier = ProjectionApplier<MoneyDatabase>;

export const recurringCostSavedApplier: Applier = async (db, op) => {
  // An op from before a cost could skip months is paid every month.
  const payload = op.payload as unknown as z.infer<typeof recurringCostSavedPayloadV1> &
    Partial<RecurringEvery>;
  const values = {
    name: payload.name,
    category: payload.category,
    amount: payload.amount,
    dueDay: payload.dueDay,
    everyMonths: payload.everyMonths ?? 1,
    dueMonth: payload.dueMonth ?? null,
    active: payload.active ? 1 : 0,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  // Switched on again, it is listed anew: the months it was off are not asked for (`createdAt`,
  // recurring-machine.ts). On again the same store day it was only a slip, and nothing changes.
  const before = await db
    .selectFrom('moneyRecurringCosts')
    .select(['active', 'updatedAt'])
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  const restarted =
    before !== undefined &&
    restartsRecurring(
      { active: Number(before.active) === 1, updatedAt: Number(before.updatedAt) },
      { active: payload.active, at: op.timestamp },
    );
  await db
    .insertInto('moneyRecurringCosts')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      createdAt: op.timestamp,
      ...values,
    })
    .onConflict((oc) =>
      oc.column('id').doUpdateSet({ ...values, ...(restarted ? { createdAt: op.timestamp } : {}) }),
    )
    .execute();
};

export const recurringCostSettledApplier: Applier = async (db, op) => {
  const payload = op.payload as unknown as z.infer<typeof recurringCostSettledPayload>;
  await db
    .insertInto('moneyRecurringSettled')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      recurringId: op.entityId,
      month: payload.month,
      entryId: payload.entryId,
      settledBy: op.userId,
      settledAt: op.timestamp,
    })
    .execute();
};

// ── rules ──────────────────────────────────────────────────────────────────────────────────────

type Rule = OpRule<MoneyDatabase>;
const { refuse } = MONEY_REFUSALS;

async function recurringOf(
  db: Parameters<Rule>[1]['db'],
  op: SignedOperation,
): Promise<
  | (RecurringEvery & {
      readonly storeId: string;
      readonly active: boolean;
      readonly dueDay: number;
      readonly createdAt: number;
    })
  | undefined
> {
  const row = await db
    .selectFrom('moneyRecurringCosts')
    .select(['storeId', 'active', 'dueDay', 'everyMonths', 'dueMonth', 'createdAt'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  return row === undefined
    ? undefined
    : {
        storeId: row.storeId,
        active: Number(row.active) === 1,
        dueDay: Number(row.dueDay),
        everyMonths: Number(row.everyMonths) as RecurringEveryMonths,
        dueMonth: row.dueMonth,
        createdAt: Number(row.createdAt),
      };
}

/** A monthly cost is the store's own: changed only at the store it was listed at. */
export const recurringCostSavedRule: Rule = async (op, { db }) => {
  const saved = await recurringOf(db, op);
  if (saved !== undefined && saved.storeId !== op.storeId) {
    throw refuse('notThisStore', {
      code: 'PERMISSION_DENIED',
      details: { reason: 'restriction_violated', entityId: op.entityId },
    });
  }
};

/**
 * A month done: by the store cost recorded for it in the same command (a cost of this store, not
 * cancelled, paying no other month), or skipped by whoever keeps the store's accounts. A month after
 * the next one to pay is not settled yet. What was paid is not compared with the usual amount: a
 * bill differs every month.
 */
export const recurringCostSettledRule: Rule = async (op, ctx) => {
  const saved = await recurringOf(ctx.db, op);
  if (saved === undefined || saved.storeId !== op.storeId) {
    throw refuse('recurringNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: MONEY_RECURRING_ENTITY, entityId: op.entityId },
    });
  }
  const { month, entryId } = op.payload as unknown as z.infer<typeof recurringCostSettledPayload>;
  if (
    entryId === null &&
    !(await ctx.holdsPermission(op.userId, MONEY_PERMISSION.manageAccounts))
  ) {
    throw refuse('recurringSkipOwners', {
      code: 'PERMISSION_DENIED',
      details: { field: 'entryId', issue: 'only an owner skips a month' },
    });
  }
  const stage = recurringMonthStage({
    cost: saved,
    month,
    settled:
      (await settledMonths(ctx.db, op.tenantId, op.storeId ?? '', month, [op.entityId]))
        .get(op.entityId)
        ?.get(month) ?? null,
    at: op.timestamp,
  });
  const wrongStage = recurringMonthStepRefusal(stage, entryId === null ? 'skip' : 'record');
  if (wrongStage !== null) {
    throw refuse(wrongStage, {
      code: 'INVALID_TRANSITION',
      details: { entityType: MONEY_RECURRING_ENTITY, entityId: op.entityId, stage },
    });
  }
  if (entryId === null) return;
  if (month > recurringNextMonth(saved, op.timestamp)) {
    throw refuse('recurringNotDue', {
      code: 'INVALID_TRANSITION',
      details: { entityType: MONEY_RECURRING_ENTITY, entityId: op.entityId, stage },
    });
  }
  const entry = await ctx.db
    .selectFrom('moneyEntries')
    .select(['storeId', 'subKind', 'voidedAt', 'createdBy', 'createdAt', 'recordedAt'])
    .where('id', '=', entryId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  const paidAnother = await ctx.db
    .selectFrom('moneyRecurringSettled')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('entryId', '=', entryId)
    .where('id', '!=', op.id)
    .executeTakeFirst();
  if (
    entry === undefined ||
    entry.storeId !== op.storeId ||
    entry.subKind !== 'expense' ||
    entry.voidedAt !== null ||
    // One command records the cost and the month it pays, by one person at one time, whatever
    // earlier day the cost names.
    entry.createdBy !== op.userId ||
    Number(entry.recordedAt ?? entry.createdAt) !== op.timestamp ||
    paidAnother !== undefined
  ) {
    throw refuse('recurringEntryMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entryId', issue: 'not the store cost recorded for this month' },
    });
  }
};

// ── reading ────────────────────────────────────────────────────────────────────────────────────

type Qctx = QueryContext<MoneyDatabase>;

export interface RecurringCost extends RecurringEvery {
  readonly id: string;
  readonly name: string;
  readonly category: string | null;
  readonly amount: number;
  readonly dueDay: number;
  readonly active: boolean;
  /** Since when it is asked for: when it was listed, or last switched on again. */
  readonly createdAt: number;
}

/** A month of a monthly cost still to pay: from its due day until recorded or skipped. */
export interface RecurringDue {
  readonly cost: RecurringCost;
  /** `2026-12`. */
  readonly month: string;
  /** Its due day that month, `2026-12-05`. */
  readonly dueOn: string;
}

/**
 * How each month of `costIds` from `from` on was settled, from what stands: a cost not cancelled
 * counts as recorded (over a skip of the same month), a cancelled one counts for nothing.
 */
async function settledMonths(
  db: Qctx['db'],
  tenantId: string,
  storeId: string,
  from: string,
  costIds: readonly string[],
): Promise<Map<string, Map<string, RecurringSettled>>> {
  const settled = new Map<string, Map<string, RecurringSettled>>();
  if (costIds.length === 0) return settled;
  const rows = await db
    .selectFrom('moneyRecurringSettled as s')
    .leftJoin('moneyEntries as e', 'e.id', 's.entryId')
    .select(['s.recurringId', 's.month', 's.entryId', 'e.voidedAt'])
    .where('s.tenantId', '=', tenantId)
    .where('s.storeId', '=', storeId)
    .where('s.recurringId', 'in', costIds)
    .where('s.month', '>=', from)
    .execute();
  for (const row of rows) {
    const how: RecurringSettled | null =
      row.entryId === null ? 'skipped' : row.voidedAt === null ? 'recorded' : null;
    if (how === null) continue;
    const months = settled.get(row.recurringId) ?? new Map<string, RecurringSettled>();
    if (months.get(row.month) !== 'recorded') months.set(row.month, how);
    settled.set(row.recurringId, months);
  }
  return settled;
}

/**
 * The months of `cost` still to pay at `at`: those of the last `RECURRING_MONTHS_BACK` months and
 * this one whose stage is due (recurring-machine.ts).
 */
export function dueMonths(
  cost: RecurringCost,
  settled: ReadonlyMap<string, RecurringSettled>,
  at: number,
): readonly RecurringDue[] {
  const thisMonth = storeMonth(at);
  const due: RecurringDue[] = [];
  for (let back = RECURRING_MONTHS_BACK; back >= 0; back -= 1) {
    const month = addMonths(thisMonth, -back);
    const stage = recurringMonthStage({ cost, month, settled: settled.get(month) ?? null, at });
    if (stage === 'due') due.push({ cost, month, dueOn: recurringDueOn(month, cost.dueDay) });
  }
  return due;
}

/** What reading the monthly costs needs: a query's context, or the server's own read of a store. */
type RecurringScope = Pick<Qctx, 'db' | 'tenantId' | 'storeId'>;

async function costsOf(qctx: RecurringScope): Promise<RecurringCost[]> {
  const rows = await qctx.db
    .selectFrom('moneyRecurringCosts')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    // Those still reminding first, then by due day.
    .orderBy('active', 'desc')
    .orderBy('dueDay')
    .orderBy('name')
    .limit(RECURRING_MAX)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    amount: Number(row.amount),
    dueDay: Number(row.dueDay),
    everyMonths: Number(row.everyMonths) as RecurringEveryMonths,
    dueMonth: row.dueMonth,
    active: Number(row.active) === 1,
    createdAt: Number(row.createdAt),
  }));
}

/** The store's monthly costs, for the owner's list. */
export const recurringCostsQuery = {
  name: 'recurringCosts',
  permission: MONEY_PERMISSION.read,
  input: z.object({}).strict(),
  handler: async (_input: object, qctx: Qctx): Promise<QueryPage<RecurringCost>> => ({
    rows: await costsOf(qctx),
    nextCursor: null,
  }),
} as const;

/** What else stands for the month a flagged cost paid (`MONEY_CONFLICT_KEY.recurringTwice`). */
export interface RecurringTwice {
  /** The flagged cost, which came in second. */
  readonly entryId: string;
  /** "Sewa ruko". */
  readonly name: string;
  /** `2026-12`. */
  readonly month: string;
  /** The other costs recorded for that month and not cancelled, first to come in first. */
  readonly others: readonly string[];
  /** Someone else had skipped the month; their name is null when the device does not know them. */
  readonly skipped: { readonly byName: string | null } | null;
}

/** For each of these costs that paid a month of a monthly cost, what else stands for that month. */
export const recurringTwiceQuery = {
  name: 'recurringTwice',
  permission: MONEY_PERMISSION.read,
  input: z.object({ entryIds: z.array(zUuid).min(1).max(RECURRING_MAX) }).strict(),
  handler: async (
    input: { readonly entryIds: readonly string[] },
    qctx: Qctx,
  ): Promise<QueryPage<RecurringTwice>> => {
    const own = await qctx.db
      .selectFrom('moneyRecurringSettled as s')
      .innerJoin('moneyRecurringCosts as c', 'c.id', 's.recurringId')
      .select(['s.entryId', 's.recurringId', 's.month', 's.settledBy', 'c.name'])
      .where('s.tenantId', '=', qctx.tenantId)
      .where('s.storeId', '=', qctx.storeId ?? '')
      .where('s.entryId', 'in', input.entryIds)
      .execute();
    if (own.length === 0) return { rows: [], nextCursor: null };
    const same = await qctx.db
      .selectFrom('moneyRecurringSettled as s')
      .leftJoin('moneyEntries as e', 'e.id', 's.entryId')
      .select(['s.recurringId', 's.month', 's.entryId', 's.settledBy', 'e.voidedAt'])
      .where('s.tenantId', '=', qctx.tenantId)
      .where('s.storeId', '=', qctx.storeId ?? '')
      .where('s.recurringId', 'in', [...new Set(own.map((row) => row.recurringId))])
      .orderBy('s.settledAt')
      .orderBy('s.id')
      .execute();
    const names = await userNames(
      qctx.db,
      same.map((row) => row.settledBy),
    );
    const rows = own.flatMap(({ entryId, recurringId, month, settledBy, name }) => {
      if (entryId === null) return [];
      const rest = same.filter(
        (row) => row.recurringId === recurringId && row.month === month && row.entryId !== entryId,
      );
      const others = rest.flatMap((row) =>
        row.entryId !== null && row.voidedAt === null ? [row.entryId] : [],
      );
      const skip = rest.find((row) => row.entryId === null && row.settledBy !== settledBy);
      return [
        {
          entryId,
          name,
          month,
          others,
          skipped: skip === undefined ? null : { byName: names.get(skip.settledBy) ?? null },
        },
      ];
    });
    return { rows, nextCursor: null };
  },
} as const;

/** The months of the store's monthly costs still to pay at `at`, oldest first. */
export const recurringDueQuery = {
  name: 'recurringDue',
  permission: MONEY_PERMISSION.moveCash,
  input: z.object({ at: z.number().int() }).strict(),
  handler: async (input: { readonly at: number }, qctx: Qctx): Promise<QueryPage<RecurringDue>> => {
    const costs = (await costsOf(qctx)).filter((cost) => cost.active);
    if (costs.length === 0) return { rows: [], nextCursor: null };
    const settled = await settledMonths(
      qctx.db,
      qctx.tenantId,
      qctx.storeId ?? '',
      addMonths(storeMonth(input.at), -RECURRING_MONTHS_BACK),
      costs.map((cost) => cost.id),
    );
    const rows = costs
      .flatMap((cost) => dueMonths(cost, settled.get(cost.id) ?? new Map(), input.at))
      .sort(
        (a, b) => a.dueOn.localeCompare(b.dueOn) || a.cost.name.localeCompare(b.cost.name, 'id'),
      );
    return { rows, nextCursor: null };
  },
} as const;

/**
 * The months of the store's monthly costs still to pay up to the store day `until`: those due now
 * (`dueMonths`) and those to come, for the cash forecast.
 */
export async function recurringUntil(
  scope: RecurringScope,
  at: number,
  until: string,
): Promise<readonly RecurringDue[]> {
  const costs = (await costsOf(scope)).filter((cost) => cost.active);
  const settled = await settledMonths(
    scope.db,
    scope.tenantId,
    scope.storeId ?? '',
    addMonths(storeMonth(at), -RECURRING_MONTHS_BACK),
    costs.map((cost) => cost.id),
  );
  return costs.flatMap((cost) => {
    const months = settled.get(cost.id) ?? new Map<string, RecurringSettled>();
    const coming: RecurringDue[] = [];
    for (let month = storeMonth(at); ; month = addMonths(month, 1)) {
      const dueOn = recurringDueOn(month, cost.dueDay);
      if (dueOn > until) break;
      const stage = recurringMonthStage({ cost, month, settled: months.get(month) ?? null, at });
      if (stage === 'upcoming') coming.push({ cost, month, dueOn });
    }
    return [...dueMonths(cost, months, at), ...coming];
  });
}
