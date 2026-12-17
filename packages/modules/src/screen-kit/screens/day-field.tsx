// A form's date on the phone: the shared calendar field with the app's words and its way of saying
// a day ("Kemarin", "14 Des"). Every date a person gives on the phone is picked here, never typed.
import { formatDay, t } from '@bolusi/i18n';
import { DateField } from '@bolusi/ui';

export function DayField({
  label,
  value,
  onChange,
  now,
  min,
  max,
  errorMessage,
  testID,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly onChange: (day: number) => void;
  /** Today, for its ring and how days are said. */
  readonly now: number;
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  readonly errorMessage?: string | undefined;
  readonly testID?: string | undefined;
}): React.JSX.Element {
  return (
    <DateField
      label={label}
      value={value}
      onChange={onChange}
      now={now}
      min={min}
      max={max}
      say={(at) => formatDay(at, now)}
      labels={{
        choose: t('core.datePicker.choose'),
        previous: t('core.datePicker.previous'),
        next: t('core.datePicker.next'),
      }}
      errorMessage={errorMessage}
      testID={testID}
    />
  );
}
