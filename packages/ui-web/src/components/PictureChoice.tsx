// One answer out of a few that each have a picture of their own (how a payment came in: cash, QRIS,
// card, transfer): equal tiles, the picture over its name, so a person finds theirs by its picture.
// They share one row, or even rows where that is too narrow (`gridColumns`). `IconChoice` is for
// answers that need a line of explanation; `Segmented` for short words alone.
import { gridColumns } from '@bolusi/ui/grid';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

export interface PictureChoiceOption<T extends string> {
  readonly value: T;
  readonly icon: LucideIcon;
  readonly label: string;
}

/** Between tiles (Tailwind `gap-2`), and the least width that holds a one-word name. */
const GAP = 8;
const TILE = 76;

export function PictureChoice<T extends string>({
  options,
  value,
  onChange,
  label,
  testId,
}: {
  readonly options: readonly PictureChoiceOption<T>[];
  /** Null, or a value no option has, until one is picked. */
  readonly value: T | null;
  readonly onChange: (value: T) => void;
  /** The question the tiles answer, read aloud. */
  readonly label: string;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(options.length);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const measure = (): void => {
      if (el.clientWidth > 0) setColumns(gridColumns(el.clientWidth, TILE, options.length, GAP));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [options.length]);
  return (
    <ToggleGroup.Root
      ref={box}
      type="single"
      value={value ?? ''}
      onValueChange={(next) => {
        // Re-clicking the chosen tile keeps it.
        if (next !== '') onChange(next as T);
      }}
      aria-label={label}
      data-testid={testId}
      // Wider, a few tiles would stretch far apart across a page.
      className="grid w-full max-w-lg gap-2"
      style={{ gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))` }}
    >
      {options.map(({ value: one, icon: Glyph, label: name }) => (
        <ToggleGroup.Item
          key={one}
          value={one}
          data-testid={testId === undefined ? undefined : `${testId}.${one}`}
          className={clsx(
            'group flex h-16 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 whitespace-nowrap rounded-sm border border-border bg-surface text-small font-semibold text-text',
            'hover:bg-surface-alt data-[state=on]:border-primary data-[state=on]:bg-info-bg data-[state=on]:text-info data-[state=on]:shadow-[inset_0_0_0_1px_var(--b-primary)]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
          )}
        >
          <Glyph
            aria-hidden
            size={22}
            strokeWidth={1.75}
            className="shrink-0 text-text-muted group-data-[state=on]:text-info"
          />
          {name}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
