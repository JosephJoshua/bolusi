/**
 * PaymentMethodField — the phone's method picker for a single payment (a DP) on the counter PC:
 * the method (`MethodPicker`) and the reference the picked one takes. Nothing while the store takes
 * cash only.
 */
import { TextField } from '@bolusi/ui-web';

import { referenceRequired } from '../constants.js';
import { tm } from '../i18n.js';
import {
  lineKind,
  methodChoices,
  NO_METHOD,
  offeredAccount,
  type PaymentDeposit,
} from '../payment-entry.js';
import type { PaymentAccountRow } from '../queries.js';

import { MethodPicker } from './MethodPicker.js';

export interface PaymentMethodFieldProps {
  readonly accounts: readonly PaymentAccountRow[];
  /** The customer's deposit ("Titipan"), offered while something is left. */
  readonly deposit?: PaymentDeposit | null | undefined;
  readonly account: string;
  readonly reference: string;
  readonly onChange: (method: { readonly account: string; readonly reference: string }) => void;
  /** Said under the methods, such as none being picked yet. */
  readonly error?: string | undefined;
  readonly referenceError?: string | undefined;
  readonly testId: string;
}

export function PaymentMethodField({
  accounts,
  deposit = null,
  account,
  reference,
  onChange,
  error,
  referenceError,
  testId,
}: PaymentMethodFieldProps): React.JSX.Element | null {
  const choices = methodChoices(account, accounts, deposit);
  // Cash alone needs no picking.
  if (choices.methods.length === 1) return null;
  const chosen = offeredAccount(account, accounts, deposit);
  const kind = lineKind(chosen, accounts);
  return (
    <div className="flex flex-col gap-3" data-testid={testId}>
      <MethodPicker
        choices={choices}
        onPick={(next) => onChange({ account: next, reference: '' })}
        testId={testId}
      />
      {error === undefined ? null : (
        <p role="alert" className="text-small text-danger" data-testid={`${testId}.error`}>
          {choices.which !== null && chosen === NO_METHOD ? tm('money.pay.problem.which') : error}
        </p>
      )}
      {kind === 'cash' || kind === 'deposit' ? null : (
        <TextField
          className="max-w-60"
          label={tm(referenceRequired(kind) ? 'money.pay.approvalCode' : 'money.pay.reference')}
          value={reference}
          onChange={(event) => onChange({ account: chosen, reference: event.target.value })}
          error={referenceError}
          autoComplete="off"
          spellCheck={false}
          data-testid={`${testId}.reference`}
        />
      )}
    </div>
  );
}
