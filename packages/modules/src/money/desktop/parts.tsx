// The pieces the money dialogs on the counter PC share: the dialog frame with its refusal banner,
// asking before something typed is dropped, an amount field and a label beside its amount.
import { TextField } from '@bolusi/ui-web';
import { CircleCheck, TriangleAlert } from 'lucide-react';

import { TaskDialog } from '../../screen-kit/desktop/index.js';

import { tm } from '../i18n.js';
import { caretIn } from '../amount-text.js';
import { useAmountText } from '../amount-text-field.js';

/** One task over the Kas page, in the frame every desktop task shares. */
export function MoneyDialog(
  props: Omit<React.ComponentProps<typeof TaskDialog>, 'discard'>,
): React.JSX.Element {
  return (
    <TaskDialog
      {...props}
      discard={{
        title: tm('money.discard.title'),
        message: tm('money.discard.message'),
        confirm: tm('money.discard.confirm'),
        keep: tm('money.discard.keep'),
      }}
    />
  );
}

/** Rupiah typed as digits, shown grouped ("150.000"). */
export function AmountField({
  label,
  digits,
  onChange,
  hint,
  error,
  labelHidden,
  testId,
}: {
  readonly label: string;
  readonly digits: string;
  readonly onChange: (digits: string) => void;
  /** One line under the field, in the place of its error. */
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  /** In a table of fields whose column heading already names it: read aloud, not shown. */
  readonly labelHidden?: boolean | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const field = useAmountText(digits, onChange);
  return (
    <TextField
      label={label}
      labelHidden={labelHidden}
      hint={hint}
      error={field.unclear ?? error}
      prefix={tm('money.pay.currency')}
      inputMode="numeric"
      selectOnFocus
      inputClassName="tabular text-right"
      value={field.value}
      onChange={(event) => {
        const input = event.target;
        const { value: typed, selectionStart } = input;
        field.onChangeText(typed);
        // The dots just moved: the caret stays by the digit typed, not at the end.
        queueMicrotask(() => {
          if (selectionStart === null || selectionStart === typed.length) return;
          const at = caretIn(input.value, typed, selectionStart);
          input.setSelectionRange(at, at);
        });
      }}
      data-testid={testId}
    />
  );
}

/** A label and its amount on one line; `strong` for the figure that matters. */
export function AmountLine({
  label,
  value,
  strong = false,
  tone = 'text',
  testId,
}: {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean | undefined;
  readonly tone?: 'text' | 'danger' | 'success' | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className={strong ? 'text-body font-semibold text-text' : 'text-body text-text-muted'}>
        {label}
      </span>
      <span
        className={[
          'tabular whitespace-nowrap',
          strong ? 'text-heading font-semibold' : 'text-body',
          tone === 'danger' ? 'text-danger' : tone === 'success' ? 'text-success' : 'text-text',
        ].join(' ')}
        data-testid={testId}
      >
        {/* Money short reads by its mark as well as its red. */}
        {tone === 'danger' ? (
          <TriangleAlert size={16} aria-hidden className="mr-1 inline align-[-2px]" />
        ) : tone === 'success' ? (
          <CircleCheck size={16} aria-hidden className="mr-1 inline align-[-2px]" />
        ) : null}
        {value}
      </span>
    </div>
  );
}
