import { DomainError } from '@bolusi/core';
import { describe, expect, test } from 'vitest';

import {
  CHANGE_PIN_START,
  changeFeedbackKey,
  changePromptKey,
  changePadState,
  changePinFailure,
  changePinReducer,
  type ChangePinPhase,
} from './change-pin.model.js';
import { NEW_PIN_START } from './new-pin.js';

/** Drive the reducer through a list of events from a start phase. */
function run(
  start: ChangePinPhase,
  events: Parameters<typeof changePinReducer>[1][],
): ChangePinPhase {
  return events.reduce(changePinReducer, start);
}

describe('changePinReducer — collect current → new → repeat → submit', () => {
  test('the happy path reaches `submitting` carrying BOTH the current and the confirmed new PIN', () => {
    const phase = run(CHANGE_PIN_START, [
      { kind: 'enteredCurrent', pin: '571938' },
      { kind: 'enteredNew', pin: '593026' },
      { kind: 'enteredNew', pin: '593026' },
    ]);
    expect(phase).toEqual({ kind: 'submitting', currentPin: '571938', newPin: '593026' });
  });

  test('a mismatched repeat NEVER submits — it stays in `new`, never reaching `submitting`', () => {
    const phase = run(CHANGE_PIN_START, [
      { kind: 'enteredCurrent', pin: '571938' },
      { kind: 'enteredNew', pin: '593026' },
      { kind: 'enteredNew', pin: '361548' },
    ]);
    expect(phase.kind).toBe('new');
    // The confirmed value is discarded; the sub-flow is back to a fresh first entry, flagged mismatch.
    expect(phase).toMatchObject({ kind: 'new', entry: { kind: 'first', problem: 'mismatch' } });
  });

  test('a successful settle reaches `done`', () => {
    const phase = changePinReducer(
      { kind: 'submitting', currentPin: '571938', newPin: '593026' },
      { kind: 'settled', result: { ok: true } },
    );
    expect(phase).toEqual({ kind: 'done' });
  });

  test('a FAILED settle never reaches `done` — it returns to the current step carrying the reason', () => {
    for (const reason of ['wrongCurrent', 'locked', 'rateLimited', 'error'] as const) {
      const phase = changePinReducer(
        { kind: 'submitting', currentPin: '571938', newPin: '593026' },
        { kind: 'settled', result: { ok: false, reason } },
      );
      expect(phase).toEqual({ kind: 'current', feedback: reason });
      // And it drops the in-memory PINs by leaving `submitting`.
      expect(phase).not.toHaveProperty('currentPin');
      expect(phase).not.toHaveProperty('newPin');
    }
  });

  test('an out-of-phase event is ignored rather than corrupting the phase', () => {
    // A late new-PIN completion arriving while we are still on the current step changes nothing.
    expect(changePinReducer(CHANGE_PIN_START, { kind: 'enteredNew', pin: '593026' })).toBe(
      CHANGE_PIN_START,
    );
    // A stray current-entry after we have started submitting does not restart entry.
    const submitting: ChangePinPhase = { kind: 'submitting', currentPin: '1', newPin: '2' };
    expect(changePinReducer(submitting, { kind: 'enteredCurrent', pin: '9' })).toBe(submitting);
  });
});

describe('changePinFailure — the flow’s DomainError maps to a pad feedback, never to success', () => {
  test('a wrong current PIN maps to `wrongCurrent`', () => {
    const error = new DomainError('NOT_AUTHENTICATED', { reason: 'current_pin_incorrect' });
    expect(changePinFailure(error)).toEqual({ ok: false, reason: 'wrongCurrent' });
  });

  test('a hard lock maps to `locked`', () => {
    expect(changePinFailure(new DomainError('PIN_LOCKED'))).toEqual({
      ok: false,
      reason: 'locked',
    });
  });

  test('an escalation window maps to `rateLimited`', () => {
    expect(changePinFailure(new DomainError('PIN_RATE_LIMITED'))).toEqual({
      ok: false,
      reason: 'rateLimited',
    });
  });

  test('an unknown error maps to `error` — never swallowed into a false ok', () => {
    expect(changePinFailure(new Error('boom'))).toEqual({ ok: false, reason: 'error' });
    expect(changePinFailure(null)).toEqual({ ok: false, reason: 'error' });
    expect(changePinFailure({ code: 42 })).toEqual({ ok: false, reason: 'error' });
  });
});

describe('changePadState — the hard lock is the only state that disables the keys', () => {
  test('a hard lock disables the pad', () => {
    expect(changePadState({ kind: 'current', feedback: 'locked' })).toBe('locked');
  });

  test('a wrong current / rate-limit leaves the pad live (retryable), shown as error', () => {
    expect(changePadState({ kind: 'current', feedback: 'wrongCurrent' })).toBe('error');
    expect(changePadState({ kind: 'current', feedback: 'rateLimited' })).toBe('error');
  });

  test('a clean current step and normal new entries are live', () => {
    expect(changePadState(CHANGE_PIN_START)).toBe('entry');
    expect(
      changePadState({
        kind: 'new',
        currentPin: '1',
        entry: { kind: 'first', problem: null },
      }),
    ).toBe('entry');
  });

  test('a mismatch shows error (clearing the pad)', () => {
    expect(
      changePadState({
        kind: 'new',
        currentPin: '1',
        entry: { kind: 'first', problem: 'mismatch' },
      }),
    ).toBe('error');
  });
});

describe('the question and feedback per phase — key mapping (never asserts copy)', () => {
  test('the current step asks for the current PIN, and says why a try failed', () => {
    expect(changePromptKey(CHANGE_PIN_START)).toBe('auth.pin.change.enterCurrent');
    expect(changeFeedbackKey(CHANGE_PIN_START)).toBeNull();
    expect(changeFeedbackKey({ kind: 'current', feedback: 'wrongCurrent' })).toBe(
      'auth.pin.change.wrongCurrent',
    );
    expect(changeFeedbackKey({ kind: 'current', feedback: 'locked' })).toBe('auth.pin.lockedOut');
    expect(changeFeedbackKey({ kind: 'current', feedback: 'rateLimited' })).toBe(
      'core.errors.PIN_RATE_LIMITED',
    );
    expect(changeFeedbackKey({ kind: 'current', feedback: 'error' })).toBe(
      'core.errors.UNEXPECTED',
    );
  });

  test('the new-PIN step delegates to the shared sub-flow', () => {
    const first = { kind: 'new', currentPin: '1', entry: NEW_PIN_START } as const;
    expect(changePromptKey(first)).toBe('auth.pin.setup.title');
    expect(changeFeedbackKey(first)).toBe('auth.pin.setup.hint');
    const repeat = { kind: 'new', currentPin: '1', entry: { kind: 'repeat', first: '2' } } as const;
    expect(changePromptKey(repeat)).toBe('auth.pin.setup.repeat');
    expect(changeFeedbackKey(repeat)).toBeNull();
  });

  test('the old PIN typed as the new one is refused, and the pad asks again', () => {
    const start = changePinReducer(CHANGE_PIN_START, { kind: 'enteredCurrent', pin: '482915' });
    const same = changePinReducer(start, { kind: 'enteredNew', pin: '482915' });
    expect(changeFeedbackKey(same)).toBe('auth.pin.setup.same');
    expect(changePadState(same)).toBe('error');
    const other = changePinReducer(same, { kind: 'enteredNew', pin: '593026' });
    expect(changePromptKey(other)).toBe('auth.pin.setup.repeat');
  });

  test('who can unlock depends on whose PIN it is', () => {
    const locked = { kind: 'current', feedback: 'locked' } as const;
    expect(changeFeedbackKey(locked, ['cashier'])).toBe('auth.pin.lockedOut');
    expect(changeFeedbackKey(locked, ['store_owner'])).toBe('auth.pin.lockedOutOwner');
    expect(changeFeedbackKey(locked, ['main_owner'])).toBe('auth.pin.lockedOutMainOwner');
  });

  test('submitting and done ask nothing', () => {
    expect(changePromptKey({ kind: 'submitting', currentPin: '1', newPin: '2' })).toBeNull();
    expect(changePromptKey({ kind: 'done' })).toBeNull();
  });
});
