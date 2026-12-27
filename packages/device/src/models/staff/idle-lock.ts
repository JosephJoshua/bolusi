// "Kunci layar otomatis", shared by the phone and the PC: the times the main owner picks from, and
// their words. The server keeps the time and holds it to its range (apps/server routes/tenant.ts).
// NODE-SAFE.
import type { StaffAdminFailure } from '@bolusi/core';
import { t } from '@bolusi/i18n';
import { IDLE_LOCK_DEFAULT } from '@bolusi/schemas';

const CHOICES: readonly number[] = [60, IDLE_LOCK_DEFAULT, 15 * 60, 30 * 60];

export interface IdleLockChoice {
  readonly seconds: number;
  readonly label: string;
  /** Marks the time a new business starts with. */
  readonly detail: string | undefined;
}

const minutesOf = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

/** The times offered, and the one in use when it is none of them. */
export function idleLockChoices(current: number): readonly IdleLockChoice[] {
  return [...new Set([...CHOICES, current])]
    .sort((a, b) => a - b)
    .map((seconds) => ({
      seconds,
      label: t('auth.idleLock.minutes', { minutes: minutesOf(seconds) }),
      detail: seconds === IDLE_LOCK_DEFAULT ? t('auth.idleLock.usual') : undefined,
    }));
}

export function idleLockSavedText(seconds: number): string {
  return t('auth.idleLock.saved', { minutes: minutesOf(seconds) });
}

const FAILURE_KEY = {
  offline: 'auth.idleLock.failure.offline',
  denied: 'auth.idleLock.failure.denied',
  lastOwner: 'auth.idleLock.failure.unexpected',
  rateLimited: 'auth.idleLock.failure.rateLimited',
  needsApprovalPin: 'auth.idleLock.failure.needsApprovalPin',
  unexpected: 'auth.idleLock.failure.unexpected',
} as const satisfies Record<StaffAdminFailure, string>;

export function idleLockFailureText(failure: StaffAdminFailure): string {
  return t(FAILURE_KEY[failure]);
}
