/**
 * PaymentMethodField — the phone's method picker for a single payment (a DP) on the counter PC:
 * cash, QRIS, card or transfer as chips, which one where the store has several, and the reference the
 * picked one takes. Nothing while the store
 * takes cash only.
 */
import { Segmented, TextField } from '@bolusi/ui-web';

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
  /** `end` lines it up under a right-aligned amount, as on the intake page. */
  readonly align?: 'start' | 'end';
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
  align = 'start',
}: PaymentMethodFieldProps): React.JSX.Element | null {
  const { methods, chosen: picked, which } = methodChoices(account, accounts, deposit);
  // Cash alone needs no picking.
  if (methods.length === 1) return null;
  const chosen = offeredAccount(account, accounts, deposit);
  const kind = lineKind(chosen, accounts);
  return (
    <div
      className={align === 'end' ? 'flex flex-col items-end gap-3' : 'flex flex-col gap-3'}
      data-testid={testId}
    >
      {[
        { id: 'methods', label: tm('money.pay.method'), options: methods, chosen: picked },
        ...(which === null ? [] : [{ id: 'which', ...which }]),
      ].map((step) => (
        <div
          key={step.id}
          className={`flex flex-col gap-1 ${align === 'end' ? 'w-full items-end' : ''}`}
        >
          {/* The control carries the same words as its name. */}
          <p aria-hidden className="question -mb-1">
            {step.label}
          </p>
          <Segmented
            label={step.label}
            options={step.options.map((one) => ({ value: one.account, label: one.label }))}
            value={step.chosen}
            onChange={(next) => onChange({ account: next, reference: '' })}
            testId={`${testId}.${step.id}`}
          />
        </div>
      ))}
      {error === undefined ? null : (
        <p role="alert" className="text-small text-danger" data-testid={`${testId}.error`}>
          {which !== null && chosen === NO_METHOD ? tm('money.pay.problem.which') : error}
        </p>
      )}
      {kind === 'cash' || kind === 'deposit' ? null : (
        <TextField
          className={align === 'end' ? 'w-60' : undefined}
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
