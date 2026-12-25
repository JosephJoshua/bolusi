/**
 * The "type a new PIN, then repeat it" sub-flow (api/02-auth §6.6; design-system §8.3).
 *
 * Shared by BOTH the change-PIN screen (the user sets their own new PIN) and the owner-reset screen
 * (the target user types their new PIN) — one implementation, not two (CLAUDE.md §2.8). The two
 * screens wrap it differently (change verifies a current PIN first; reset picks a target and hands
 * the device over first), but the "enter → repeat → they must match" core is identical, and the
 * MATCH CHECK is the one security-relevant decision this file owns.
 *
 * WHY `matched` IS UNREACHABLE WITHOUT AN EQUAL REPEAT. `advanceNewPin` yields `matched` from exactly
 * one place — the `repeat` arm, guarded by `pin === entry.first`. There is no other producer. So a
 * screen built on this reducer cannot submit a PIN the user did not confirm: a mistyped repeat falls
 * back to `first` (both digits re-typed from scratch, never a partially-remembered first), and the
 * submit step keys off `matched`. That property is asserted directly in the model tests (T-6) rather
 * than hoped for through a rendered PIN pad.
 *
 * The PIN itself lives only in this in-memory value while it is being typed — never persisted, never
 * logged (this module has no I/O). It leaves as `matched.pin` for the caller to hand to the flow.
 */

import { weakPin } from '@bolusi/core';

/** PIN entry sub-state. A discriminated union so the screen's switch is exhaustive (no blank pad). */
export type NewPinEntry =
  /**
   * Awaiting the new PIN. `problem` drives the one-shot message about the last try: the repeat did
   * not match, the PIN was too easy to guess (`weakPin`), or it was the one being replaced.
   */
  | {
      readonly kind: 'first';
      readonly problem: NewPinProblem | null;
      /** PINs refused in a row, so each refusal clears the pad again (`newPinPadKey`). */
      readonly refusals?: number;
    }
  /** Awaiting the repeat of `first`. */
  | { readonly kind: 'repeat'; readonly first: string }
  /** The repeat equalled `first` — the caller may now submit `pin`. Terminal. */
  | { readonly kind: 'matched'; readonly pin: string };

export type NewPinProblem = 'mismatch' | 'weak' | 'same';

/** A fresh entry: awaiting the first new PIN, no mismatch yet. */
export const NEW_PIN_START: NewPinEntry = { kind: 'first', problem: null };

/**
 * Advance the sub-flow on a completed 6-digit `pin` (PinPad only fires `onComplete` at length 6, so
 * format is the pad's guarantee — this reducer decides only the match, never re-validates digits).
 *
 * `first`   → a PIN easy to guess (111111, 123456) is refused at once; otherwise capture it and ask
 *             for the repeat. The flows refuse it again (`assertNewPin`), so no screen can skip this.
 *             `current`, where the screen has it, is the PIN being replaced: typing it again is refused.
 * `repeat`  → equal ⇒ `matched`; unequal ⇒ back to `first` with the mismatch named (re-type both).
 * `matched` → terminal; a stray late completion is ignored rather than re-opening a settled entry.
 */
export function advanceNewPin(entry: NewPinEntry, pin: string, current?: string): NewPinEntry {
  switch (entry.kind) {
    case 'first': {
      const problem = pin === current ? 'same' : weakPin(pin) ? 'weak' : null;
      return problem === null
        ? { kind: 'repeat', first: pin }
        : { kind: 'first', problem, refusals: (entry.refusals ?? 0) + 1 };
    }
    case 'repeat':
      // The ONLY producer of `matched`, and it is gated on equality. Break this and a mismatched
      // confirmation would submit — new-pin.test.ts exercises exactly the unequal case.
      return pin === entry.first
        ? { kind: 'matched', pin }
        : { kind: 'first', problem: 'mismatch' };
    case 'matched':
      return entry;
  }
}

/**
 * The question asked for an entry state (keys only — copy lives in the catalog, 07-i18n): make a new
 * PIN, or repeat it. Shown above the dots by `PinEntry`, so it never turns red.
 */
export function newPinPromptKey(
  entry: NewPinEntry,
): 'auth.pin.setup.title' | 'auth.pin.setup.repeat' {
  return entry.kind === 'repeat' ? 'auth.pin.setup.repeat' : 'auth.pin.setup.title';
}

/**
 * The feedback under the dots: the PINs did not match (an error), a short tip while choosing a new
 * PIN, or nothing while repeating it.
 */
export function newPinFeedbackKey(
  entry: NewPinEntry,
):
  | 'auth.pin.setup.mismatch'
  | 'auth.pin.setup.weak'
  | 'auth.pin.setup.same'
  | 'auth.pin.setup.hint'
  | null {
  if (entry.kind !== 'first') return null;
  return entry.problem === null ? 'auth.pin.setup.hint' : `auth.pin.setup.${entry.problem}`;
}

/** The pad's state for an entry: red after a refused try, otherwise ready for digits. */
export function newPinPadState(entry: NewPinEntry): 'entry' | 'error' {
  return entry.kind === 'first' && entry.problem !== null ? 'error' : 'entry';
}

/**
 * A key for the pad that changes with every step and every refusal, so the screen remounts the pad
 * and its dots clear: a second easy PIN in a row must not leave six red dots that take no digits.
 */
export function newPinPadKey(entry: NewPinEntry): string {
  return entry.kind === 'first'
    ? `first-${String(entry.problem)}-${entry.refusals ?? 0}`
    : entry.kind;
}
