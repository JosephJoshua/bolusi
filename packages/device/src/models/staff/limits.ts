/**
 * "Batas wewenang": how far a limited role (a manager) may go at this store, per servisan, set by
 * the store owner (product-scope.md, "Managers, limits, approvals and roles"). Shared by the phone
 * and the counter PC; the server checks the same bounds again (`PutRoleLimitsReq`).
 */
import { amountDigits } from '@bolusi/i18n';
import {
  LIMIT_KINDS,
  settableLimitRoles,
  type LimitAmounts,
  type LimitKind,
  type StaffActor,
  type StaffDirectory,
  type StaffRole,
} from '@bolusi/core';
import { ROLE_LIMIT_MAX } from '@bolusi/schemas';

/** What is typed in each amount field: digits only, so an emptied field stays empty. */
export type LimitsText = Readonly<Record<LimitKind, string>>;

export function limitsText(limits: LimitAmounts): LimitsText {
  return {
    priceDrop: String(limits.priceDrop),
    refund: String(limits.refund),
    credit: String(limits.credit),
    stockLoss: String(limits.stockLoss),
    advance: String(limits.advance),
  };
}

/** Whole rupiah from a field; null when empty or above what the server takes. */
export function parseLimit(text: string): number | null {
  const digits = amountDigits(text);
  if (digits === '') return null;
  const value = Number(digits);
  return value <= ROLE_LIMIT_MAX ? value : null;
}

/** Keep a keystroke only when the field still reads as an amount the server takes. */
export function acceptsLimitText(text: string): boolean {
  return amountDigits(text) === '' || parseLimit(text) !== null;
}

/** The amounts once every field is filled in; null while one is empty. */
export function parseLimits(text: LimitsText): LimitAmounts | null {
  const priceDrop = parseLimit(text.priceDrop);
  const refund = parseLimit(text.refund);
  const credit = parseLimit(text.credit);
  const stockLoss = parseLimit(text.stockLoss);
  const advance = parseLimit(text.advance);
  if (
    priceDrop === null ||
    refund === null ||
    credit === null ||
    stockLoss === null ||
    advance === null
  )
    return null;
  return { priceDrop, refund, credit, stockLoss, advance };
}

export function sameLimits(a: LimitAmounts, b: LimitAmounts): boolean {
  return LIMIT_KINDS.every((kind) => a[kind] === b[kind]);
}

/** The amounts that differ from the saved ones: all a save sends. */
export function changedLimits(limits: LimitAmounts, saved: LimitAmounts): Partial<LimitAmounts> {
  return Object.fromEntries(
    LIMIT_KINDS.filter((kind) => limits[kind] !== saved[kind]).map((kind) => [kind, limits[kind]]),
  );
}

/** A limited role with its amounts here, as the screens list it. */
export type LimitRole = StaffRole & { readonly limits: LimitAmounts };

/** The limited roles this owner may set here (never one they hold). */
export function limitRoles(directory: StaffDirectory, actor: StaffActor): readonly LimitRole[] {
  return settableLimitRoles(directory, actor).filter(
    (role): role is LimitRole => role.limits !== null,
  );
}

/**
 * Above this a limit is more than one servisan ever costs, so the field asks to check it: an extra
 * zero turns Rp 1.000.000 into Rp 10.000.000. A warning only; the owner may mean it.
 */
export const LIMIT_CHECK_ABOVE = 10_000_000;

/** The field's line under it: what it covers, or a check on an amount that looks like a typo. */
export function limitHintKey(
  field: (typeof LIMIT_FIELDS)[number],
  amount: number | null,
): 'auth.limits.checkAmount' | (typeof LIMIT_FIELDS)[number]['hint'] {
  return amount !== null && amount > LIMIT_CHECK_ABOVE ? 'auth.limits.checkAmount' : field.hint;
}

/** Each amount's label and what it covers, in the order the form asks for them. */
export const LIMIT_FIELDS = [
  { kind: 'priceDrop', label: 'auth.limits.priceDrop', hint: 'auth.limits.priceDropHint' },
  { kind: 'refund', label: 'auth.limits.refund', hint: 'auth.limits.refundHint' },
  { kind: 'credit', label: 'auth.limits.credit', hint: 'auth.limits.creditHint' },
  { kind: 'stockLoss', label: 'auth.limits.stockLoss', hint: 'auth.limits.stockLossHint' },
  { kind: 'advance', label: 'auth.limits.advance', hint: 'auth.limits.advanceHint' },
] as const satisfies readonly {
  readonly kind: LimitKind;
  readonly label: string;
  readonly hint: string;
}[];
