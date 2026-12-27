// A form's date on the PC: the shared calendar field with the app's words and its way of saying a
// day ("Kemarin", "14 Des"). Every date a person gives on the PC is picked here, never typed.
import { formatDay, t } from '@bolusi/i18n';
import { DateField } from '@bolusi/ui-web';

export function DayField({
  label,
  value,
  onChange,
  now,
  min,
  max,
  closed,
  say,
  startOpen,
  years = false,
  hint,
  error,
  className,
  testId,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly onChange: (day: number) => void;
  /** Today, for its ring and how days are said. */
  readonly now: number;
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  /** Days between them that cannot be picked either. */
  readonly closed?: ((day: number) => boolean) | undefined;
  /** How the day reads; "Kemarin", "14 Des" unless said otherwise. */
  readonly say?: ((at: number) => string) | undefined;
  /** Shows the month at once, once the person asked for another day. */
  readonly startOpen?: boolean | undefined;
  /** A row that moves by the year too, for a day that may be years back. */
  readonly years?: boolean | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <DateField
      label={label}
      value={value}
      onChange={onChange}
      now={now}
      min={min}
      max={max}
      closed={closed}
      say={say ?? ((at) => formatDay(at, now))}
      startOpen={startOpen}
      labels={{
        choose: t('core.datePicker.choose'),
        previous: t('core.datePicker.previous'),
        next: t('core.datePicker.next'),
        ...(years
          ? {
              years: {
                previous: t('core.datePicker.previousYear'),
                next: t('core.datePicker.nextYear'),
              },
            }
          : {}),
      }}
      hint={hint}
      error={error}
      className={className}
      testId={testId}
    />
  );
}
