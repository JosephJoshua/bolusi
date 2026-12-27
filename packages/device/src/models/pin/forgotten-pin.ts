// A main owner's new PIN on their own phone or browser, proven by their account password: the
// password, then the new PIN twice, then one save that checks both (the server's `forgotten-pin`).
// The steps are the approval PIN's; these are the words said in them.
import {
  setupFailureKey,
  setupStart,
  type SetupFailure,
  type SetupPhase,
} from '../approval-pin/model.js';

export { setupReducer as forgottenPinReducer } from '../approval-pin/model.js';

export function forgottenPinStart(): SetupPhase {
  return setupStart(['password']);
}

/** Why the password is asked for again. */
export function forgottenPinFailureKey(
  failure: SetupFailure,
):
  | 'auth.approval.setup.wrongPassword'
  | 'auth.approval.setup.rateLimited'
  | 'auth.pin.forgotten.offline'
  | 'auth.pin.forgotten.denied'
  | 'auth.pin.setup.failed' {
  if (failure === 'offline') return 'auth.pin.forgotten.offline';
  if (failure === 'denied') return 'auth.pin.forgotten.denied';
  const key = setupFailureKey(failure, 'password');
  return key === 'auth.approval.setup.wrongPassword' || key === 'auth.approval.setup.rateLimited'
    ? key
    : 'auth.pin.setup.failed';
}
