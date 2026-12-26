/**
 * "Rekening bank" on a transfer method's dialog, the phone's BankSection over the same `BankForm`:
 * the account a customer pays into, which bills, invoices and quotes then name.
 */
import { TextField } from '@bolusi/ui-web';

import type { BankForm } from '../bank-account-form.js';
import { MAX_ACCOUNT_NAME, MAX_BANK_HOLDER } from '../constants.js';
import { tm } from '../i18n.js';

export function BankSection({
  form,
  testId,
}: {
  readonly form: BankForm;
  readonly testId: string;
}): React.JSX.Element | null {
  if (!form.shown) return null;
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4" data-testid={testId}>
      <div className="flex flex-col gap-1">
        <h3 className="text-body font-semibold text-text">{tm('money.bank.title')}</h3>
        <p className="text-small text-text-muted">{tm('money.bank.hint')}</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={tm('money.bank.bank')}
          placeholder={tm('money.bank.bankPlaceholder')}
          value={form.bank}
          onChange={(event) => form.setBank(event.target.value)}
          maxLength={MAX_ACCOUNT_NAME}
          error={form.bankError}
          autoComplete="off"
          data-testid={`${testId}.bank`}
        />
        <TextField
          label={tm('money.bank.number')}
          inputMode="numeric"
          inputClassName="tabular"
          value={form.number}
          onChange={(event) => form.setNumber(event.target.value)}
          maxLength={30}
          error={form.numberError}
          autoComplete="off"
          data-testid={`${testId}.number`}
        />
      </div>
      <TextField
        label={tm('money.bank.holder')}
        value={form.holder}
        onChange={(event) => form.setHolder(event.target.value)}
        maxLength={MAX_BANK_HOLDER}
        error={form.holderError}
        autoComplete="off"
        data-testid={`${testId}.holder`}
      />
    </section>
  );
}
