/**
 * PaymentMethodField — the phone's method picker for a single payment (a DP) on the counter PC:
 * the store's methods as chips and the reference the picked one takes. Nothing while the store
 * takes cash only.
 */
import { Segmented, TextField } from '@bolusi/ui-web';

import { referenceRequired } from '../constants.js';
import { tm } from '../i18n.js';
import { lineKind, offeredAccount, type PaymentDeposit, paymentMethods } from '../payment-entry.js';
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
  /** The picked method is paid by showing a QR: there is no reference to type. */
  readonly byQr?: boolean | undefined;
  /** Said under it: why a method is missing, or why it is taken by hand. */
  readonly note?: string | null | undefined;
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
  byQr = false,
  note = null,
  testId,
  align = 'start',
}: PaymentMethodFieldProps): React.JSX.Element | null {
  const methods = paymentMethods(accounts, deposit);
  // Cash alone needs no picking.
  if (methods.length === 1 && note === null) return null;
  const chosen = offeredAccount(account, accounts, deposit);
  const kind = lineKind(chosen, accounts);
  return (
    <div
      className={align === 'end' ? 'flex flex-col items-end gap-3' : 'flex flex-col gap-3'}
      data-testid={testId}
    >
      {methods.length === 1 ? null : (
        <div className={`flex flex-col gap-1 ${align === 'end' ? 'w-full items-end' : ''}`}>
          {/* The control carries the same words as its name. */}
          <p aria-hidden className="text-small font-semibold text-text">
            {tm('money.pay.method')}
          </p>
          <Segmented
            label={tm('money.pay.method')}
            options={methods.map((method) => ({
              value: method.account,
              label: method.label,
            }))}
            value={chosen}
            onChange={(next) => onChange({ account: next, reference: '' })}
            testId={`${testId}.methods`}
          />
        </div>
      )}
      {error === undefined ? null : (
        <p role="alert" className="text-small text-danger" data-testid={`${testId}.error`}>
          {error}
        </p>
      )}
      {kind === 'cash' || kind === 'deposit' || byQr ? null : (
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
      {note === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.note`}>
          {note}
        </p>
      )}
    </div>
  );
}
