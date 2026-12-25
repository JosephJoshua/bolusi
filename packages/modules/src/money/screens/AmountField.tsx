// Rupiah typed on the phone, shown grouped ("150.000") and read as `useAmountText` reads it.
import { TextInput } from '@bolusi/ui';

import { useAmountText } from '../amount-text-field.js';
import { tm } from '../i18n.js';

export function AmountField({
  label,
  digits,
  onChange,
  errorMessage,
  testID,
}: {
  readonly label: string;
  readonly digits: string;
  readonly onChange: (digits: string) => void;
  readonly errorMessage?: string | undefined;
  readonly testID: string;
}): React.JSX.Element {
  const field = useAmountText(digits, onChange);
  return (
    <TextInput
      label={label}
      value={field.value}
      onChangeText={field.onChangeText}
      keyboardType="number-pad"
      selectTextOnFocus
      prefix={tm('money.pay.currency')}
      errorMessage={field.unclear ?? errorMessage}
      testID={testID}
    />
  );
}
