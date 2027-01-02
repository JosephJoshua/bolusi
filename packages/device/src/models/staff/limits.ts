/**
 * "Batas wewenang": how far a limited role (a manager) may go at this store with discounts,
 * refunds and unpaid handovers, per servisan and per day, set by the store owner (product-scope.md,
 * "Fewer approvals and limits"). Shared by the phone
 * and the counter PC; the server checks the same bounds again (`PutRoleLimitsReq`).
 */
import { amountDigits, formatMoney, t } from '@bolusi/i18n';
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
  return { perRecord: String(limits.perRecord), perDay: String(limits.perDay) };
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

/** Each field as read: null while it is empty. */
export type LimitsDraft = Readonly<Record<LimitKind, number | null>>;

export function draftLimits(text: LimitsText): LimitsDraft {
  return { perRecord: parseLimit(text.perRecord), perDay: parseLimit(text.perDay) };
}

/** What a field still lacks: an amount, or a day that covers at least one servisan's. */
export function limitProblem(kind: LimitKind, { perRecord, perDay }: LimitsDraft): string | null {
  if ((kind === 'perRecord' ? perRecord : perDay) === null) return t('auth.limits.missing');
  if (kind === 'perDay' && perRecord !== null && perDay! < perRecord) {
    return t('auth.limits.dayBelowRecord', { amount: formatMoney(perRecord) });
  }
  return null;
}

/** The amounts to save; null while a field has a problem. */
export function savableLimits(draft: LimitsDraft): LimitAmounts | null {
  if (LIMIT_KINDS.some((kind) => limitProblem(kind, draft) !== null)) return null;
  return { perRecord: draft.perRecord!, perDay: draft.perDay! };
}

export function sameLimits(a: LimitsDraft, b: LimitsDraft): boolean {
  return LIMIT_KINDS.every((kind) => a[kind] === b[kind]);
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
 * Above this a limit is more than one servisan ever costs, so its field asks to check it: an extra
 * zero turns Rp 1.000.000 into Rp 10.000.000. A warning only; the owner may mean it.
 */
export const LIMIT_CHECK_ABOVE = 10_000_000;

/** The field's line under it: a check on an amount that looks like a typo; null when there is none. */
export function limitHintKey(
  kind: LimitKind,
  amount: number | null,
): 'auth.limits.checkAmount' | null {
  return kind === 'perRecord' && amount !== null && amount > LIMIT_CHECK_ABOVE
    ? 'auth.limits.checkAmount'
    : null;
}

/**
 * What an amount does, in a line under its field as it is typed: up to it the person goes ahead,
 * past it an owner approves first. Null while the field is empty.
 */
export function limitMeaning(kind: LimitKind, amount: number | null): string | null {
  if (amount === null) return null;
  if (amount === 0) return t('auth.limits.meaning.none');
  return t(`auth.limits.meaning.${kind}`, { amount: formatMoney(amount) });
}

/** Each amount's label, in the order the form asks for them. */
export const LIMIT_FIELDS = [
  { kind: 'perRecord', label: 'auth.limits.perRecord' },
  { kind: 'perDay', label: 'auth.limits.perDay' },
] as const satisfies readonly { readonly kind: LimitKind; readonly label: string }[];
