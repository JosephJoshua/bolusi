// Several on/off answers (the repairs asked for, the accessories left) as equal cells across the
// width, each with its tick box so it reads as something to tick and not as a button: as many to a row as keep every label on one line, the rows evened
// out (`gridColumns`, as the phone's `OptionGrid`). Chips sized to their own text wrap into ragged
// rows of uneven pills; these line up in columns however many there are. Quick picks for the field
// over them (`skipTab`, a brand) stay plain pills: they fill in a field and tick nothing.
import { gridColumns } from '@bolusi/ui/grid';
import { clsx } from 'clsx';
import { useLayoutEffect, useRef, useState } from 'react';

import { CHECK_SIZE, CHIP, TICK_ROOM, ToggleChip } from './Chip.js';

export interface ChipGridOption<V extends string> {
  readonly value: V;
  readonly label: string;
}

/** Between cells, across and down (Tailwind `gap-2`). */
const GAP = 8;

export function ChipGrid<V extends string>({
  options,
  isSelected,
  onToggle,
  label,
  skipTab = false,
  one = false,
  testId,
  testIdOf,
}: {
  readonly options: readonly ChipGridOption<V>[];
  readonly isSelected: (value: V) => boolean;
  readonly onToggle: (value: V) => void;
  /** What the answers are about, read aloud for the group. */
  readonly label: string;
  /** A mouse shortcut for a field beside it: Tab passes the cells by. */
  readonly skipTab?: boolean;
  /** At most one may be picked: the boxes are round, as every one-answer list on the PC. */
  readonly one?: boolean;
  readonly testId?: string | undefined;
  readonly testIdOf?: ((value: V) => string) | undefined;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(0);
  // One Tab stop for the whole grid, as for any group of options: the arrows move between cells
  // and Space picks, so ten repairs are one keystroke to pass, not ten.
  const [cursor, setCursor] = useState(0);
  const at = Math.min(cursor, options.length - 1);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const across = Math.max(columns, 1);
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: across,
      ArrowUp: -across,
    };
    let next: number | null = null;
    if (event.key in step) next = at + step[event.key]!;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    if (next === null || next < 0 || next >= options.length) return;
    event.preventDefault();
    setCursor(next);
    event.currentTarget.querySelectorAll<HTMLElement>('button')[next]?.focus();
  };

  useLayoutEffect(() => {
    const measure = (): void => {
      const width = box.current?.clientWidth ?? 0;
      const cells = Array.from(probe.current?.children ?? []);
      const widest = Math.max(0, ...cells.map((cell) => (cell as HTMLElement).offsetWidth));
      // `offsetWidth`, rounded: a dialog still growing into place scales what is drawn, not this.
      setColumns(width > 0 ? gridColumns(width, widest + 1, options.length, GAP) : 0);
    };
    measure();
    if (box.current === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [options]);

  return (
    <div ref={box} className="relative min-w-0">
      {/* Each label at its one-line width, one under another so none reaches past the grid. Unseen
          and drawn without a text node: the columns are picked before the cells show, and finding
          an answer by its words finds one. */}
      <div
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 size-0 overflow-hidden"
      >
        <div ref={probe} className="flex w-max flex-col items-start">
          {options.map((option) => (
            <span
              key={option.value}
              data-label={option.label}
              className={clsx(CHIP, 'gap-1 font-medium before:content-[attr(data-label)]')}
              // Room for the check a picked cell shows, so picking one never overflows its cell.
              style={{
                paddingLeft: `calc(0.75rem + ${String(skipTab ? CHECK_SIZE + 4 : TICK_ROOM)}px)`,
              }}
            />
          ))}
        </div>
      </div>
      <div
        role="group"
        aria-label={label}
        data-testid={testId}
        onKeyDown={skipTab ? undefined : onKeyDown}
        className={clsx('gap-2', columns === 0 ? 'flex flex-wrap' : 'grid')}
        style={
          columns === 0
            ? undefined
            : { gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))` }
        }
      >
        {options.map((option, index) => (
          <ToggleChip
            key={option.value}
            label={option.label}
            selected={isSelected(option.value)}
            onToggle={() => {
              setCursor(index);
              onToggle(option.value);
            }}
            skipTab={skipTab || index !== at}
            fill={columns > 0}
            ticks={skipTab ? undefined : one ? 'one' : 'several'}
            testId={testIdOf?.(option.value)}
          />
        ))}
      </div>
    </div>
  );
}
