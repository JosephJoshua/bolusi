/**
 * The PIN pad's view model (design-system §8.3/§3.3; api/02-auth §6.1/§6.5; 03-state-machines §9).
 *
 * THE ONE RULE THIS FILE OBEYS: it renders task 14's machine and re-implements NOTHING. The state
 * comes from 14's `derivePinAuthState`, the threshold from 14's `PIN_HARD_LOCK_THRESHOLD`, the
 * window from the row's own `notBefore`. There is no second copy of the escalation schedule here,
 * and no `10` written down — if 03 §9.1 changes, this screen follows without being touched. A UI
 * that re-derives a security machine is a UI that can disagree with it, and the disagreement always
 * favours the attacker (a screen that thinks you have attempts left when you do not is merely
 * annoying; one that thinks you are unlocked when you are locked is a bypass).
 *
 * WHY A COUNTDOWN AND NOT A SPINNER — the human problem this screen actually solves. After the 3rd
 * wrong PIN a cashier is locked out for 30 s, then 60, then 120, then 300. To a tech-inadept user
 * mid-transaction, an unresponsive keypad is indistinguishable from a broken app, and the rational
 * response to a broken app is to keep tapping — which, if the keys were live, would burn the
 * remaining attempts and hard-lock the account. So the wait is shown as a SHRINKING NUMBER: it says
 * the app is working, the wait is finite, and tapping will not help. `auth.pin.wait` is
 * "Terlalu banyak salah. Tunggu {duration}." — the countdown fills `{duration}`.
 *
 * AND WHY `lockedOut` MUST NOT MENTION A SERVER. At 10 failures the user is locked out OFFLINE, and
 * recovery is offline too (api/02-auth §6.5: owner unlock, or owner PIN reset — "There is no online
 * self-recovery"). The copy already reflects that: `auth.pin.lockedOut` is "PIN terkunci. Minta
 * pemilik toko untuk membukanya." — ask the store owner. Never "try again later" (time does not fix
 * a hard lock) and never "contact support" (there is no support, and the store owner CAN fix it,
 * offline, right now). Getting this wrong means a shop that cannot take payments waits for a network
 * that was never going to help.
 */

import { formatDuration, t } from '@bolusi/i18n';
import {
  delayMsForFailureCount,
  derivePinAuthState,
  PIN_HARD_LOCK_THRESHOLD,
  type PinAttemptRow,
  type PinAuthState,
} from '@bolusi/core';

/**
 * What the PIN screen shows. A discriminated union so the renderer's switch is exhaustive — that is
 * how "no state maps to a blank screen" (this task's acceptance) is bought at compile time rather
 * than hoped for.
 */
export type PinView =
  /** Ready for input. The only state in which the keys are live. */
  | { readonly kind: 'entry' }
  /**
   * The last attempt was wrong and more remain — `auth.pin.wrong` + `auth.pin.attemptsLeft`, or
   * `auth.pin.nextWait` when one more wrong try opens a wait (`nextWaitMs > 0`), so the wait never
   * comes as a surprise.
   */
  | { readonly kind: 'wrong'; readonly attemptsLeft: number; readonly nextWaitMs: number }
  /**
   * Inside an escalation window (03 §9.1) — `auth.pin.wait` with a live countdown, then how many
   * tries are left before the hard lock.
   */
  | { readonly kind: 'delayed'; readonly remainingMs: number; readonly attemptsLeft: number }
  /** Hard lock (10 failures) — `auth.pin.lockedOut` + the `auth.pin.forgot` affordance. */
  | { readonly kind: 'lockedOut' };

/** Did the attempt just made come back wrong? Drives the transient `wrong` message only. */
export type LastAttempt = 'none' | 'wrong';

/**
 * Attempts remaining before the hard lock (03 §9.1). Derived from 14's threshold — never a literal.
 * Clamped at 0 so a row somehow past the threshold cannot render a negative count.
 */
export function attemptsLeft(row: PinAttemptRow | null): number {
  return Math.max(0, PIN_HARD_LOCK_THRESHOLD - (row?.consecutiveFailures ?? 0));
}

/**
 * The view for a `(row, now)` pair. Total: every `PinAuthState` maps to a rendered state, so no
 * combination reaches a blank screen.
 *
 * Precedence is deliberate — `lockedOut` beats `delayed` beats `wrong`. A user who has just hit the
 * 10th failure is both "wrong" and "locked"; telling them "PIN salah, sisa 0 kesempatan" would be
 * true and useless. What they need is the one thing that fixes it: ask the store owner.
 */
export function pinView(
  row: PinAttemptRow | null,
  now: number,
  lastAttempt: LastAttempt = 'none',
): PinView {
  const state: PinAuthState = derivePinAuthState(row);

  if (state === 'locked_out') return { kind: 'lockedOut' };

  if (state === 'delayed' && row !== null && row.notBefore !== null && now < row.notBefore) {
    // Never negative, and never trusts the device clock downward: `notBefore` is a stored ms epoch
    // that 14 refuses to recompute (SEC-AUTH-04), so a rolled-back clock only makes the countdown
    // read LONGER — it can never open the window early.
    return {
      kind: 'delayed',
      remainingMs: Math.max(0, row.notBefore - now),
      attemptsLeft: attemptsLeft(row),
    };
  }

  if (lastAttempt === 'wrong') {
    return {
      kind: 'wrong',
      attemptsLeft: attemptsLeft(row),
      nextWaitMs: delayMsForFailureCount((row?.consecutiveFailures ?? 0) + 1),
    };
  }

  return { kind: 'entry' };
}

/** The label key each view renders. Keys only — copy lives in the catalog (07-i18n). */
export const PIN_MESSAGE_KEY = {
  entry: null,
  wrong: 'auth.pin.wrong',
  delayed: 'auth.pin.wait',
  lockedOut: 'auth.pin.lockedOut',
} as const satisfies Record<PinView['kind'], string | null>;

export type LockedOutKey =
  'auth.pin.lockedOut' | 'auth.pin.lockedOutOwner' | 'auth.pin.lockedOutMainOwner';

/**
 * Who can help with a locked or forgotten PIN: an owner of the store for staff, but only a main
 * owner for an owner (core `mayManageOwnerPin`). A lock counts on one device alone, so a main owner
 * still signs in with the same PIN on another one.
 */
export function pinHelpKeys(roleKeys: readonly string[]): {
  readonly lockedOut: LockedOutKey;
  readonly forgot: 'auth.pin.forgot' | 'auth.pin.forgotOwner' | 'auth.pin.forgotMainOwner';
} {
  if (roleKeys.includes('main_owner')) {
    return { lockedOut: 'auth.pin.lockedOutMainOwner', forgot: 'auth.pin.forgotMainOwner' };
  }
  if (roleKeys.includes('store_owner')) {
    return { lockedOut: 'auth.pin.lockedOutOwner', forgot: 'auth.pin.forgotOwner' };
  }
  return { lockedOut: PIN_MESSAGE_KEY.lockedOut, forgot: 'auth.pin.forgot' };
}

/**
 * A main owner may make a new PIN without the old one here: on their own phone or browser only, with
 * their account password (owner decision 2026-12-27). The server refuses it anywhere else.
 */
export function mayReplaceForgottenPin(
  roleKeys: readonly string[],
  personalDevice: boolean,
): boolean {
  return personalDevice && roleKeys.includes('main_owner');
}

/**
 * design-system §3.3: the PinPad's own state. `delayed` and `lockedOut` both disable the keys.
 *
 * THIS IS THE AFFORDANCE — the single client-side gate, and the only one. `'locked'` is what stops
 * a tap becoming a verify: `PinPad` early-returns from `pressDigit` before `onComplete`, sets
 * `disabled`, and drops the `onPress` handler. There is no second gate in this file on purpose. A screen-side predicate that merely AGREES with this mapping adds no
 * enforcement — it adds a way for the two to disagree — and 14's `assertAttemptAllowed`
 * (`core/src/auth/lockout.ts`, called by `verifyPin` before the KDF) is the actual boundary
 * (SEC-AUTH-02: it throws regardless of what any UI decides).
 *
 * So: the `delayed`/`lockedOut` arms below are load-bearing. Break either and the keys go live
 * inside a lockout window. `model.test.ts` asserts that through this function — not through a
 * mirror of it — because a test pointed at a predicate nothing calls stays green when this breaks
 * (that was task 60: 11 sound assertions on a decoy, all green while this line was sabotaged).
 */
export function pinPadState(view: PinView): 'entry' | 'error' | 'locked' {
  switch (view.kind) {
    case 'entry':
      return 'entry';
    case 'wrong':
      return 'error';
    case 'delayed':
    case 'lockedOut':
      return 'locked';
  }
}

/**
 * The already-localized message for the pad's message slot. `PinPad` never formats time (its own
 * contract), so the countdown is formatted here — through `@bolusi/i18n`'s `formatDuration`, which
 * is the single formatting authority (07-i18n §5).
 *
 * THE MESSAGE KEY IS READ FROM `PIN_MESSAGE_KEY` (model.ts), NOT RESTATED HERE. There is ONE
 * view→key mapping (§2.8); this function only supplies each arm's PARAMS, which genuinely differ.
 * That is what makes `model.test.ts`'s `PIN_MESSAGE_KEY` assertions load-bearing rather than a decoy
 * (task 65): break the map's `delayed`/`lockedOut` slot and both this screen AND those tests change.
 * Two arms are not a plain lookup and stay explicit: `wrong` appends a SECOND key
 * (`auth.pin.attemptsLeft`) the one-slot-per-state map has no room for, and `entry`'s `null` slot
 * renders no message at all.
 */
export function pinMessage(view: PinView): string | undefined {
  switch (view.kind) {
    case 'entry':
      return undefined;
    case 'wrong':
      // Two sentences, deliberately: what happened, then what it costs. `attemptsLeft` is what turns
      // "wrong PIN" from a nag into information — it is the only warning a user gets before a lock
      // that only the owner can undo. When one more wrong try opens a wait, that is the nearer cost.
      return `${t(PIN_MESSAGE_KEY[view.kind])} ${
        view.nextWaitMs > 0
          ? t('auth.pin.nextWait', { duration: formatDuration(view.nextWaitMs) })
          : t('auth.pin.attemptsLeft', { count: view.attemptsLeft })
      }`;
    case 'delayed':
      return `${t(PIN_MESSAGE_KEY[view.kind], { duration: formatDuration(view.remainingMs) })} ${t(
        'auth.pin.attemptsLeft',
        { count: view.attemptsLeft },
      )}`;
    case 'lockedOut':
      return t(PIN_MESSAGE_KEY[view.kind]);
  }
}
