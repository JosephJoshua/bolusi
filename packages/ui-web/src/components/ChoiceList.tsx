// One choice from a list that comes from the outside world (the printers on this PC), as full-width
// rows with a radio mark. Arrow keys move between rows, as in any radio group. The rows stand at
// their full height, so the page or dialog around them is the one thing that scrolls (a list in a
// scrolling dialog is a nested scroll); only a searchable long list scrolls in its own frame.
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';
import { Check } from 'lucide-react';

export interface ChoiceOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** A muted second line under the label: what the choice holds ("Baterai × 2"). */
  readonly detail?: string | undefined;
  /** The price the choice stands for, the largest text of the row. */
  readonly amount?: string | undefined;
}

export function ChoiceList<T extends string>({
  options,
  value,
  onChange,
  label,
  visibleRows,
  testId,
  testIdPerOption = false,
}: {
  readonly options: readonly ChoiceOption<T>[];
  readonly value: T | null;
  readonly onChange: (value: T) => void;
  /** The question the rows answer, read aloud. */
  readonly label: string;
  /**
   * How many one-line rows show before the list scrolls in its frame (a searchable long list, whose
   * search box stays in view); half of the next row peeks out so the scroll shows. Absent: every
   * row shows.
   */
  readonly visibleRows?: number | undefined;
  readonly testId?: string | undefined;
  /** Name each row by its value (`<testId>.<value>`) instead of all alike (`<testId>.option`). */
  readonly testIdPerOption?: boolean | undefined;
}): React.JSX.Element {
  return (
    <ToggleGroup.Root
      type="single"
      orientation="vertical"
      value={value ?? ''}
      onValueChange={(next) => {
        // Re-clicking the chosen row keeps it.
        if (next !== '') onChange(next as T);
      }}
      aria-label={label}
      data-testid={testId}
      className={clsx(
        'flex flex-col rounded-sm border border-border bg-surface',
        visibleRows === undefined ? null : 'overflow-y-auto',
      )}
      style={
        visibleRows === undefined
          ? undefined
          : { maxHeight: `calc(${String(visibleRows + 0.5)} * (2.5rem + 1px))` }
      }
    >
      {options.map((option) => (
        <ToggleGroup.Item
          key={option.value}
          value={option.value}
          data-testid={
            testId === undefined
              ? undefined
              : testIdPerOption
                ? `${testId}.${option.value}`
                : `${testId}.option`
          }
          className={clsx(
            'group flex min-h-10 cursor-pointer items-center gap-3 border-b border-border px-3 py-2 text-left text-body text-text last:border-b-0',
            'hover:bg-surface-alt data-[state=on]:bg-info-bg data-[state=on]:font-semibold',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
          )}
        >
          <span
            aria-hidden
            className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border bg-surface group-data-[state=on]:border-primary group-data-[state=on]:bg-primary"
          >
            <Check
              size={12}
              strokeWidth={3}
              className="hidden text-on-primary group-data-[state=on]:block"
            />
          </span>
          {option.amount !== undefined ? (
            <span className="flex min-w-0 flex-1 items-center justify-between gap-4">
              <span className="min-w-0 break-words whitespace-pre-line">{option.label}</span>
              <span className="tabular shrink-0 text-heading font-semibold">{option.amount}</span>
            </span>
          ) : option.detail === undefined ? (
            <span className="min-w-0 flex-1 break-words">{option.label}</span>
          ) : (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="break-words">{option.label}</span>
              <span className="break-words text-small font-normal text-text-muted">
                {option.detail}
              </span>
            </span>
          )}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
