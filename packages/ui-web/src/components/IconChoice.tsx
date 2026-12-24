// One answer out of two to five, each a tile with a picture at its left, its name and one short
// line on what picking it means ("Cacat dari supplier", "Dapat diklaim ke supplier"). For a question
// whose answer has a consequence a person should see before saving. The tiles share the row in
// equal parts where each has room for its text on one line, and stack where they do not (a narrow
// dialog); the chosen one is tinted, outlined heavier and marked with a check, and a tile under the
// pointer does not change, so nothing looks picked before it is. Arrow keys move between tiles, as in any radio group.
import { holdLastWord } from '@bolusi/i18n';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';
import { Check, type LucideIcon } from 'lucide-react';

export interface IconChoiceOption<T extends string> {
  readonly value: T;
  readonly icon: LucideIcon;
  readonly label: string;
  /** What picking this means, in a few words. */
  readonly hint: string;
}

export function IconChoice<T extends string>({
  options,
  value,
  onChange,
  label,
  testId,
}: {
  readonly options: readonly IconChoiceOption<T>[];
  /** Null until one is picked. */
  readonly value: T | null;
  readonly onChange: (value: T) => void;
  /** The question the tiles answer, shown above them and read aloud. */
  readonly label: string;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-small font-medium text-text-muted">{label}</span>
      <ToggleGroup.Root
        type="single"
        value={value ?? ''}
        onValueChange={(next) => {
          // Re-clicking the chosen tile keeps it.
          if (next !== '') onChange(next as T);
        }}
        aria-label={label}
        data-testid={testId}
        className={clsx(
          'grid gap-2',
          // Four answers stand two by two, not three with one left over.
          options.length === 4
            ? 'grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]'
            : 'grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]',
        )}
      >
        {options.map((option) => (
          <ToggleGroup.Item
            key={option.value}
            value={option.value}
            data-testid={testId === undefined ? undefined : `${testId}.${option.value}`}
            className={clsx(
              'group relative flex min-w-0 cursor-pointer items-center gap-3 rounded-md border border-border bg-surface py-2 pl-3 pr-8 text-left',
              'transition-[color,background-color,border-color,box-shadow,scale] duration-150 active:scale-[0.98]',
              'data-[state=on]:border-info data-[state=on]:bg-info-bg data-[state=on]:shadow-[inset_0_0_0_1px_var(--b-info)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
            )}
          >
            <option.icon
              aria-hidden
              size={28}
              strokeWidth={1.75}
              className="shrink-0 text-text-muted group-data-[state=on]:text-info"
            />
            <span className="flex min-w-0 flex-col">
              <span className="break-words text-body font-semibold text-text group-data-[state=on]:text-info">
                {holdLastWord(option.label)}
              </span>
              <span className="break-words text-small text-text-muted group-data-[state=on]:text-info">
                {holdLastWord(option.hint)}
              </span>
            </span>
            <span
              aria-hidden
              className="absolute right-1.5 top-1.5 hidden size-5 items-center justify-center rounded-full bg-info text-white group-data-[state=on]:flex"
            >
              <Check size={12} strokeWidth={3} />
            </span>
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </div>
  );
}
