// One answer out of two or three, each a large tile with a picture, its name and one short line on
// what picking it means ("Cacat dari supplier", "Dapat diklaim ke supplier"). For a question whose
// answer has a consequence a person should see before saving. The tiles share the row in equal
// parts and are as tall as the tallest; the chosen one is tinted, outlined heavier and marked with
// a check. Arrow keys move between tiles, as in any radio group.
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
        className="grid auto-cols-fr grid-flow-col gap-3"
      >
        {options.map((option) => (
          <ToggleGroup.Item
            key={option.value}
            value={option.value}
            data-testid={testId === undefined ? undefined : `${testId}.${option.value}`}
            className={clsx(
              'group relative flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-md border border-border bg-surface px-3 py-3 text-center',
              'transition-[color,background-color,border-color,box-shadow,scale] duration-150 active:scale-[0.98]',
              'hover:bg-surface-alt data-[state=on]:border-info data-[state=on]:bg-info-bg data-[state=on]:shadow-[inset_0_0_0_1px_var(--b-info)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
            )}
          >
            <option.icon
              aria-hidden
              size={32}
              strokeWidth={1.75}
              className="text-text-muted group-data-[state=on]:text-info"
            />
            <span className="break-words text-body font-semibold text-text group-data-[state=on]:text-info">
              {option.label}
            </span>
            <span className="break-words text-small text-text-muted group-data-[state=on]:text-info">
              {option.hint}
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
