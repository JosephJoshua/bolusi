// Several on/off answers (the repairs asked for, the accessories left, a brand's quick picks) as
// equal cells across the width: as many to a row as keep every label on one line, the rows evened
// out (`gridColumns`, as the phone's `OptionGrid`). Chips sized to their own text wrap into ragged
// rows of uneven pills; these line up in columns however many there are.
import { gridColumns } from '@bolusi/ui/grid';
import { clsx } from 'clsx';
import { useLayoutEffect, useRef, useState } from 'react';

import { CHECK_SIZE, CHIP, ToggleChip } from './Chip.js';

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
  readonly testId?: string | undefined;
  readonly testIdOf?: ((value: V) => string) | undefined;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(0);

  useLayoutEffect(() => {
    const measure = (): void => {
      const width = box.current?.clientWidth ?? 0;
      const cells = Array.from(probe.current?.children ?? []);
      const widest = Math.max(0, ...cells.map((cell) => cell.getBoundingClientRect().width));
      setColumns(width > 0 ? gridColumns(width, Math.ceil(widest), options.length, GAP) : 0);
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
              style={{ paddingLeft: `calc(0.75rem + ${String(CHECK_SIZE + 4)}px)` }}
            />
          ))}
        </div>
      </div>
      <div
        role="group"
        aria-label={label}
        data-testid={testId}
        className={clsx('gap-2', columns === 0 ? 'flex flex-wrap' : 'grid')}
        style={
          columns === 0
            ? undefined
            : { gridTemplateColumns: `repeat(${String(columns)}, minmax(0, 1fr))` }
        }
      >
        {options.map((option) => (
          <ToggleChip
            key={option.value}
            label={option.label}
            selected={isSelected(option.value)}
            onToggle={() => onToggle(option.value)}
            skipTab={skipTab}
            fill={columns > 0}
            testId={testIdOf?.(option.value)}
          />
        ))}
      </div>
    </div>
  );
}
