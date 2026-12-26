// A new customer's name and number, asked the same at the till and in Pelanggan.
import { TextField } from '@bolusi/ui-web';

import { tsales } from '../i18n.js';
import type { NewCustomerForm } from '../sale.js';
import { SameNumber } from './SameNumber.js';

export function NewCustomerFields({
  form,
  holderAction,
  testId,
}: {
  readonly form: NewCustomerForm;
  /** What taking the customer who already has the number does, by their name. */
  readonly holderAction: (name: string) => string;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      <TextField
        label={tsales('sales.customers.name')}
        value={form.name}
        onChange={(event) => form.setName(event.target.value)}
        maxLength={200}
        autoFocus
        data-testid={`${testId}.name`}
      />
      <TextField
        label={tsales('sales.customers.phone')}
        hint={tsales('sales.customers.phoneHint')}
        error={form.phoneWrong ? tsales('sales.customers.phoneInvalid') : undefined}
        value={form.phone}
        onChange={(event) => form.setPhone(event.target.value)}
        inputMode="tel"
        maxLength={40}
        data-testid={`${testId}.phone`}
      />
      {form.holder === null ? null : (
        <SameNumber
          name={form.holder.name}
          action={holderAction(form.holder.name)}
          onAct={form.pickHolder}
          testId={`${testId}.sameNumber`}
        />
      )}
    </>
  );
}
