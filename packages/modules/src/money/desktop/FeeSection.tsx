/**
 * "Potongan bank" on a QRIS or card machine's dialog, the phone's FeeSection over the same `FeeForm`:
 * what the bank keeps of each payment, set once, so the server records it every night.
 */
import { Segmented, TextField } from '@bolusi/ui-web';

import { DayField } from '../../screen-kit/desktop/day-field.js';

import { feeChoiceLabel, type FeeForm } from '../fee-form.js';
import { tm } from '../i18n.js';

import { AmountField } from './parts.js';

export function FeeSection({
  form,
  xendit,
  testId,
}: {
  readonly form: FeeForm;
  /** Connected to Xendit, which says what it kept of each payment itself. */
  readonly xendit: boolean;
  readonly testId: string;
}): React.JSX.Element | null {
  if (!form.shown) return null;
  if (xendit) {
    // Xendit reports what it keeps, so no percentage is asked for.
    return (
      <section className="flex flex-col gap-1 border-t border-border pt-4" data-testid={testId}>
        <h3 className="text-body font-semibold text-text">{tm('money.fee.title')}</h3>
        <p className="text-small text-text-muted">{tm('money.fee.xendit')}</p>
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4" data-testid={testId}>
      <div className="flex flex-col gap-1">
        <h3 className="text-body font-semibold text-text">{tm('money.fee.title')}</h3>
        <p className="text-small text-text-muted">{tm('money.fee.hint')}</p>
      </div>
      <Segmented
        options={form.choices.map((value) => ({ value, label: feeChoiceLabel(value) }))}
        value={form.choice}
        onChange={form.setChoice}
        label={tm('money.fee.title')}
        testId={`${testId}.choice`}
      />
      {form.typed ? (
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={tm('money.fee.percent')}
            inputMode="decimal"
            selectOnFocus
            inputClassName="tabular text-right"
            suffix="%"
            value={form.percent}
            onChange={(event) => form.setPercent(event.target.value)}
            error={form.percentError}
            data-testid={`${testId}.percent`}
          />
          {form.asksFreeUpTo ? (
            <AmountField
              label={tm('money.fee.freeUpTo')}
              digits={form.freeUpTo}
              onChange={form.setFreeUpTo}
              testId={`${testId}.freeUpTo`}
            />
          ) : null}
        </div>
      ) : null}
      {form.explained === null ? null : (
        <p className="text-body text-text" data-testid={`${testId}.explained`}>
          {form.explained}
        </p>
      )}
      {form.choice !== null ? (
        <DayField
          label={tm('money.fee.from')}
          value={form.from.value}
          onChange={form.from.set}
          now={form.from.now}
          min={form.from.min}
          max={form.from.now}
          testId={`${testId}.from`}
        />
      ) : null}
    </section>
  );
}
