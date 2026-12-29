// One choice among a few equals, as a row of joined buttons (a condition check's state, the kind
// of a price line). Arrow keys move between options, as in any radio group. The row never wraps:
// when the options do not fit on one line beside each other, they stand as a `ChoiceList`, or for a
// page's filter fold into one button that opens them (`crowded="menu"`).
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import { clsx } from 'clsx';
import { Check, ChevronDown } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';

import { Button } from './Button.js';
import { ChoiceList } from './ChoiceList.js';
import { Menu } from './Menu.js';

export interface SegmentedOption<T extends string> {
  readonly value: T;
  readonly label: string;
  /** Colours the chosen option by meaning, such as a check marked broken. */
  readonly tone?: 'neutral' | 'success' | 'danger';
}

const CHOSEN = {
  // A plain choice is marked quietly; only meaningful states take a colour.
  neutral:
    'data-[state=on]:bg-surface-alt data-[state=on]:font-semibold data-[state=on]:text-text data-[state=on]:shadow-[inset_0_0_0_1px_var(--b-border)]',
  success: 'data-[state=on]:bg-success data-[state=on]:text-white',
  danger: 'data-[state=on]:bg-danger data-[state=on]:text-white',
};

const FILLED =
  'h-10 whitespace-nowrap rounded-sm border border-border bg-surface font-medium text-text hover:bg-surface-alt data-[state=on]:border-primary data-[state=on]:bg-info-bg data-[state=on]:font-semibold data-[state=on]:text-primary';

const ROW = 'inline-flex rounded-sm border border-border bg-surface p-0.5';
/** As tall as what the row stands beside: a form's field, or the buttons over a list. */
const HEIGHT = { sm: 'h-8', md: 'h-10' } as const;
const ITEM = 'whitespace-nowrap rounded-xs font-medium';

/** The width the parent gives its content: what the row has to fit in. */
function roomIn(el: HTMLElement | null): number {
  const parent = el?.parentElement;
  if (parent === null || parent === undefined) return Number.POSITIVE_INFINITY;
  const style = getComputedStyle(parent);
  return parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
}

/** Put before every option's value inside the toggle group (`onValueChange`). */
const MARK = 'v:';

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = 'md',
  keepWidth = false,
  fill = false,
  crowded = 'list',
  testId,
}: {
  readonly options: readonly SegmentedOption<T>[];
  readonly value: T | null;
  readonly onChange: (value: T) => void;
  /** The question the options answer, read aloud. */
  readonly label: string;
  readonly size?: 'sm' | 'md';
  /** In a row that scrolls sideways: keep the options on one line at full width, never stacked. */
  readonly keepWidth?: boolean | undefined;
  /** A question of a form: equal outlined cells across its width, neither looking chosen yet. */
  readonly fill?: boolean | undefined;
  /**
   * What options that do not fit beside each other become: rows to read and choose from in a form,
   * or for a filter over a page (its store, of many) one button, so the page stays in sight.
   */
  readonly crowded?: 'list' | 'menu' | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  const pad = size === 'sm' ? 'px-2 text-small' : 'px-3 text-small';

  useLayoutEffect(() => {
    const measure = (): void => {
      const width = probe.current?.scrollWidth ?? 0;
      // In a row that scrolls sideways the options keep one line, however narrow the row: a
      // table's toolbar marks its row, so a list's own tabs there never stand as a list over it.
      const scrolls = keepWidth || (box.current?.closest('[data-scroll-x="row"]') ?? null) !== null;
      setStacked(!scrolls && width > roomIn(box.current) + 1);
    };
    measure();
    const parent = box.current?.parentElement;
    if (parent === null || parent === undefined || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [options, size, keepWidth]);

  // The toggle group reads an empty value as nothing chosen, so each option goes in with a mark in
  // front: an option whose value is '' ("Semua toko") is chosen like any other.
  const onValueChange = (next: string): void => {
    // Re-clicking the chosen option keeps it: one of these is always the answer.
    if (next !== '') onChange(next.slice(MARK.length) as T);
  };
  return (
    <div
      ref={box}
      className={clsx(
        'relative',
        keepWidth ? 'shrink-0' : 'min-w-0',
        (stacked && crowded === 'list') || fill ? 'w-full' : 'self-start',
      )}
    >
      {/* The row at its natural width, unseen, so a narrower space can be told from a wider one. */}
      {/* A box of no size around it, so the unseen row never widens what scrolls around it. */}
      <div
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 size-0 overflow-hidden"
      >
        <div ref={probe} className={clsx(ROW, 'w-max')}>
          {options.map((option) => (
            // The label as drawn text only (no text node), so finding an option by its words finds one.
            <span
              key={option.value}
              data-label={option.label}
              className={clsx(ITEM, pad, 'font-semibold before:content-[attr(data-label)]')}
            />
          ))}
        </div>
      </div>
      {stacked && crowded === 'menu' ? (
        <Menu
          align="start"
          items={options.map((option) => ({
            key: option.value,
            label: option.label,
            icon: option.value === value ? Check : undefined,
            inset: true,
            onSelect: () => onChange(option.value),
            testId: testId === undefined ? undefined : `${testId}.${option.value}`,
          }))}
          trigger={
            <Button
              variant="secondary"
              size={size === 'sm' ? 'sm' : 'field'}
              label={options.find((option) => option.value === value)?.label ?? label}
              aria-label={`${label}: ${options.find((option) => option.value === value)?.label ?? ''}`}
              trailing={<ChevronDown size={16} aria-hidden className="shrink-0" />}
              data-testid={testId}
            />
          }
        />
      ) : stacked ? (
        // Too many or too long to stand side by side: the same answer as the shared list of radio
        // rows every many-option choice on the PC uses.
        <ChoiceList
          options={options}
          value={value}
          onChange={onChange}
          label={label}
          testId={testId}
          testIdPerOption
        />
      ) : (
        <ToggleGroup.Root
          type="single"
          value={value === null ? '' : MARK + value}
          onValueChange={onValueChange}
          aria-label={label}
          data-testid={testId}
          className={fill ? 'grid auto-cols-fr grid-flow-col gap-4' : clsx(ROW, HEIGHT[size])}
        >
          {options.map((option) => (
            <ToggleGroup.Item
              key={option.value}
              value={MARK + option.value}
              data-testid={testId === undefined ? undefined : `${testId}.${option.value}`}
              // As wide as when it is chosen, so choosing moves nothing and a row in a space sized to
              // it is exactly as wide as the row it is measured by.
              data-label={option.label}
              className={clsx(
                pad,
                'inline-flex cursor-pointer flex-col items-center justify-center transition-colors',
                'after:invisible after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)]',
                fill
                  ? FILLED
                  : clsx(ITEM, 'text-text-muted hover:text-text', CHOSEN[option.tone ?? 'neutral']),
              )}
            >
              {option.label}
            </ToggleGroup.Item>
          ))}
        </ToggleGroup.Root>
      )}
    </div>
  );
}
