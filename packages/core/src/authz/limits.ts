// Limits on the owners' money decisions (product-scope.md, "Fewer approvals and limits").
//
// Some permissions let someone lower what a customer owes or let money leave the store: a discount,
// a refund, a phone handed over unpaid. A role is either free of limits (the owners) or LIMITED: then
// each store sets two amounts for it, one for all of these alike: how far each person may go per
// servisan or sale, and how much all of it may come to in one store day. A limited role with no
// amount set may go nowhere (Rp 0): a missing limit never means "any amount".
//
// A permission says what it is used for (`PermissionDeclaration.limit`); the role's amounts live
// with the directory (`DirectoryRole.limits`) and what each person used today beside them
// (sync/limit-uses.ts). The decision is made here, once, for the device and the server alike
// (op-rules `withinLimit`), the same way `evaluatePermission` is.
//
// Platform-free: imports only sibling authz types.

/** The amounts a store sets for a limited role. */
export const LIMIT_KINDS = ['perRecord', 'perDay'] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

/** A limited role's amounts at one store, in rupiah. */
export type LimitAmounts = Readonly<Record<LimitKind, number>>;

/**
 * What a limited permission is used for. `priceDrop`, `refund` and `credit` go up to the role's
 * amounts, and each counts beside the others in the day; `ownersOnly` is asked of an owner whatever
 * the amount (a kasbon).
 */
export type LimitedUse = 'priceDrop' | 'refund' | 'credit' | 'ownersOnly';

/** Rp 0 for both: what a limited role may do before its store sets anything. */
export const NO_LIMIT_AMOUNTS: LimitAmounts = Object.freeze({ perRecord: 0, perDay: 0 });

/** A limited role's reach: `use` up to `perRecord`, all uses of a day together up to `perDay`. */
export interface AllowanceLimit extends LimitAmounts {
  readonly use: LimitedUse;
}

/**
 * How far someone may use a permission: not at all, or up to `limit`, where null is no limit. A
 * permission with no limited use is all or nothing.
 */
export type PermissionAllowance =
  { readonly allowed: false } | { readonly allowed: true; readonly limit: AllowanceLimit | null };

/**
 * One record (a servisan, a sale) on which someone took money off, gave it back or let it go unpaid
 * today: everything taken off it so far, someone else's and an earlier day's with it, as the limit
 * per record counts it too. The day never counts less than the person gave.
 */
export interface RecordUse {
  /** The servisan's, sale's or deposit's id. */
  readonly record: string;
  readonly use: LimitedUse;
  readonly amount: number;
}

/**
 * Whether an allowance covers `amount` on one record, whatever else was used today. Anything at or
 * below zero needs only the permission.
 */
export function allowanceCovers(allowance: PermissionAllowance, amount: number): boolean {
  if (!allowance.allowed) return false;
  return allowance.limit === null || amount <= 0 || amount <= allowance.limit.perRecord;
}

/** The amount per record an allowance goes up to: 0 when not held, null when not limited. */
export function limitOfAllowance(allowance: PermissionAllowance): number | null {
  if (!allowance.allowed) return 0;
  return allowance.limit === null ? null : allowance.limit.perRecord;
}

/** How far someone may go on one record now, and whether it is their day that stops them. */
export interface LimitRoom {
  readonly amount: number;
  readonly byDay: boolean;
  /** The role's amount for one record, whatever else was used today. */
  readonly perRecord: number;
}

/**
 * What an allowance leaves for `record` now: the role's amount per record, or what is left of the
 * day once the other uses are off it. An amount on a record counts everything already taken off it,
 * so the record's own earlier use of the same kind is not counted twice. A null `record` is one with
 * nothing on it yet. Null when nothing limits them.
 */
export function roomOfAllowance(
  allowance: PermissionAllowance,
  today: readonly RecordUse[],
  record: string | null,
): LimitRoom | null {
  if (!allowance.allowed) return { amount: 0, byDay: false, perRecord: 0 };
  if (allowance.limit === null) return null;
  const { perRecord, perDay, use } = allowance.limit;
  const most = new Map<string, number>();
  for (const one of today) {
    if (one.record === record && one.use === use) continue;
    const key = `${one.use}:${one.record}`;
    most.set(key, Math.max(most.get(key) ?? 0, one.amount));
  }
  const left = Math.max(0, perDay - [...most.values()].reduce((sum, amount) => sum + amount, 0));
  return left < perRecord
    ? { amount: left, byDay: true, perRecord }
    : { amount: perRecord, byDay: false, perRecord };
}

/** Read stored amounts, keeping only known kinds and whole non-negative numbers; the rest are 0. */
export function parseLimitAmounts(value: unknown): LimitAmounts {
  const source =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const amounts = { ...NO_LIMIT_AMOUNTS };
  for (const kind of LIMIT_KINDS) {
    const amount = source[kind];
    if (typeof amount === 'number' && Number.isSafeInteger(amount) && amount > 0) {
      amounts[kind] = amount;
    }
  }
  return amounts;
}
