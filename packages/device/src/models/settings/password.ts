// Changing the account password from Settings: what is wrong with the form before it is sent, and
// what a refused change says. Shared by the phone and the counter PC so both explain it the same way.
import {
  ACCOUNT_PASSWORD_MAX,
  ACCOUNT_PASSWORD_MIN,
  type PasswordChangeFailure,
} from '@bolusi/core';

export interface PasswordDraft {
  readonly current: string;
  readonly next: string;
  readonly repeat: string;
}

export const EMPTY_PASSWORD_DRAFT: PasswordDraft = { current: '', next: '', repeat: '' };

export type PasswordProblem = 'currentMissing' | 'tooShort' | 'tooLong' | 'unchanged' | 'mismatch';

/** What is wrong with each field of the draft; a field with nothing wrong is absent. */
export function passwordProblems(
  draft: PasswordDraft,
): Partial<Record<keyof PasswordDraft, PasswordProblem>> {
  const problems: Partial<Record<keyof PasswordDraft, PasswordProblem>> = {};
  if (draft.current === '') problems.current = 'currentMissing';
  if (draft.next.length < ACCOUNT_PASSWORD_MIN) problems.next = 'tooShort';
  else if (draft.next.length > ACCOUNT_PASSWORD_MAX) problems.next = 'tooLong';
  else if (draft.next === draft.current) problems.next = 'unchanged';
  if (draft.repeat !== draft.next) problems.repeat = 'mismatch';
  return problems;
}

export const PASSWORD_PROBLEM_KEY = {
  currentMissing: 'auth.password.problem.currentMissing',
  tooShort: 'auth.password.problem.tooShort',
  tooLong: 'auth.password.problem.tooLong',
  unchanged: 'auth.password.problem.unchanged',
  mismatch: 'auth.password.problem.mismatch',
} as const satisfies Record<PasswordProblem, string>;

export const PASSWORD_FAILURE_KEY = {
  wrongPassword: 'auth.password.failure.wrongPassword',
  offline: 'auth.password.failure.offline',
  denied: 'auth.password.failure.unexpected',
  // Not a password outcome; read as any other refusal.
  lastOwner: 'auth.password.failure.unexpected',
  rateLimited: 'auth.password.failure.rateLimited',
  needsApprovalPin: 'auth.password.failure.unexpected',
  unexpected: 'auth.password.failure.unexpected',
} as const satisfies Record<PasswordChangeFailure, string>;
