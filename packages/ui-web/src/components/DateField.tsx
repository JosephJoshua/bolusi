// A date chosen on a calendar, never typed: the PC's and the browser's twin of the phone's
// `DateField`, on the same month layout and store clock (@bolusi/i18n's calendar). The month opens
// under the field; arrow keys move a day or a week, Page Up/Down a month, Enter or Space takes the day.
// `MonthGrid` is the month alone, also used for a from–to range (the date filter).
import {
  calendarWeeks,
  dayAllowed,
  dayStart,
  monthAllowed,
  monthName,
  monthOf,
  monthTitle,
  shiftMonth,
  stepDay,
  weekdayNames,
  type CalendarMonth,
  type DayBounds,
} from '@bolusi/i18n';
import { storeClock, storeTime } from '@bolusi/schemas';
import * as RadixPopover from '@radix-ui/react-popover';
import { clsx } from 'clsx';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { FieldFrame, controlClass } from './Field.js';
import { POPOVER } from './popover.js';
import { usePortalHost } from './PortalHost.js';

export interface MonthGridLabels {
  readonly previous: string;
  readonly next: string;
  /** Present ⇒ a year row over the month's, for a day that may be years back. */
  readonly years?: { readonly previous: string; readonly next: string } | undefined;
}

/** How a day reads on its own: "Kemarin", "14 Des 2026". */
export type SayDay = (at: number) => string;

export function MonthGrid({
  value,
  range,
  bounds,
  now,
  onChoose,
  say,
  labels,
  autoFocus = false,
  testId,
}: {
  /** The chosen day, or null. */
  readonly value: number | null;
  /** Days drawn as one span between two chosen ends (both included). */
  readonly range?: { readonly from: number | null; readonly to: number | null } | undefined;
  readonly bounds: DayBounds;
  readonly now: number;
  readonly onChoose: (day: number) => void;
  readonly say: SayDay;
  readonly labels: MonthGridLabels;
  /** Puts the keyboard on the chosen day (or today) when the month shows. */
  readonly autoFocus?: boolean | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const start = value ?? range?.to ?? range?.from ?? now;
  // The day the keyboard is on; the month shown is always the one it is in.
  const [focus, setFocus] = useState(() => {
    const at = dayStart(start);
    if (dayAllowed(at, bounds)) return at;
    return bounds.max != null && at > bounds.max
      ? stepDay(dayStart(bounds.max), 0, bounds)
      : stepDay(bounds.min != null && at < bounds.min ? dayStart(bounds.min) : at, 0, bounds);
  });
  const [month, setMonth] = useState<CalendarMonth>(() => monthOf(focus));
  const keyboard = useRef(autoFocus);
  const cells = useRef(new Map<number, HTMLButtonElement>());
  useEffect(() => {
    if (!keyboard.current) return;
    cells.current.get(focus)?.focus();
  }, [focus, month]);

  const moveTo = (at: number): void => {
    keyboard.current = true;
    setFocus(at);
    setMonth(monthOf(at));
  };
  const showMonth = (next: CalendarMonth): void => {
    setMonth(next);
    // The keyboard follows into the month: its same day, or the nearest it allows.
    const clock = storeClock(focus);
    const last = storeClock(storeTime(next.year, next.month + 1, 0)).day;
    setFocus(stepDay(storeTime(next.year, next.month, Math.min(clock.day, last)), 0, bounds));
  };
  const from = range?.from == null ? null : dayStart(range.from);
  const to = range?.to == null ? null : dayStart(range.to);
  const arrowClass =
    'flex size-9 cursor-pointer items-center justify-center rounded-sm text-text hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-default disabled:text-text-disabled disabled:hover:bg-transparent';
  const { years } = labels;
  const arrow = (name: string, label: string, months: number) => {
    const to = shiftMonth(month, months);
    const Icon = months < 0 ? ChevronLeft : ChevronRight;
    return (
      <button
        type="button"
        aria-label={label}
        disabled={!monthAllowed(to, bounds)}
        onClick={() => showMonth(to)}
        className={arrowClass}
        data-testid={testId === undefined ? undefined : `${testId}.${name}`}
      >
        <Icon size={18} aria-hidden />
      </button>
    );
  };

  return (
    <div className="flex flex-col gap-1" data-testid={testId}>
      {years === undefined ? null : (
        <div className="flex items-center gap-1">
          {arrow('previousYear', years.previous, -12)}
          <p
            className="flex-1 text-center text-body font-semibold text-text"
            data-testid={testId === undefined ? undefined : `${testId}.year`}
          >
            {String(month.year)}
          </p>
          {arrow('nextYear', years.next, 12)}
        </div>
      )}
      <div className="flex items-center gap-1">
        {arrow('previous', labels.previous, -1)}
        <p
          aria-live="polite"
          className="flex-1 text-center text-body font-semibold text-text"
          data-testid={testId === undefined ? undefined : `${testId}.title`}
        >
          {years === undefined ? monthTitle(month) : monthName(month)}
        </p>
        {arrow('next', labels.next, 1)}
      </div>
      <table
        role="grid"
        aria-label={monthTitle(month)}
        className="w-full table-fixed border-collapse"
      >
        <thead>
          <tr>
            {weekdayNames().map((name) => (
              <th key={name} scope="col" className="py-1 text-small font-normal text-text-muted">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody
          onKeyDown={(event) => {
            const step = {
              ArrowLeft: -1,
              ArrowRight: 1,
              ArrowUp: -7,
              ArrowDown: 7,
            }[event.key];
            if (step !== undefined) {
              event.preventDefault();
              moveTo(stepDay(focus, step, bounds));
            } else if (event.key === 'PageUp' || event.key === 'PageDown') {
              event.preventDefault();
              const clock = storeClock(focus);
              const next = shiftMonth(month, event.key === 'PageUp' ? -1 : 1);
              const last = storeClock(storeTime(next.year, next.month + 1, 0)).day;
              moveTo(
                stepDay(storeTime(next.year, next.month, Math.min(clock.day, last)), 0, bounds),
              );
            } else if (event.key === 'Home' || event.key === 'End') {
              event.preventDefault();
              const clock = storeClock(focus);
              const back = (clock.weekday + 6) % 7;
              moveTo(stepDay(focus, event.key === 'Home' ? -back : 6 - back, bounds));
            }
          }}
        >
          {calendarWeeks(month, { ...bounds, value, now }).map((week, row) => (
            <tr key={row}>
              {week.map((cell, column) => {
                if (cell === null) return <td key={`empty-${String(column)}`} />;
                const ends = cell.at === from || cell.at === to;
                const inside = from !== null && to !== null && cell.at > from && cell.at < to;
                const chosen = cell.selected || ends;
                return (
                  <td key={cell.at} className="p-0.5" aria-selected={chosen}>
                    <button
                      type="button"
                      ref={(node) => {
                        if (node === null) cells.current.delete(cell.at);
                        else cells.current.set(cell.at, node);
                      }}
                      tabIndex={cell.at === focus ? 0 : -1}
                      disabled={cell.disabled}
                      aria-label={say(cell.at)}
                      aria-pressed={chosen}
                      aria-current={cell.today ? 'date' : undefined}
                      onClick={() => onChoose(cell.at)}
                      onFocus={() => setFocus(cell.at)}
                      data-testid={
                        testId === undefined ? undefined : `${testId}.day.${String(cell.day)}`
                      }
                      className={clsx(
                        'flex min-h-9 w-full cursor-pointer items-center justify-center rounded-sm text-body tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
                        cell.today && !chosen ? 'shadow-[inset_0_0_0_2px_var(--b-primary)]' : null,
                        chosen
                          ? 'bg-primary font-semibold text-on-primary'
                          : inside
                            ? 'bg-primary/10 text-text'
                            : 'text-text hover:bg-surface-alt',
                        cell.disabled
                          ? 'cursor-default text-text-disabled hover:bg-transparent'
                          : null,
                      )}
                    >
                      {cell.day}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface DateFieldLabels extends MonthGridLabels {
  /** Shown while no day is chosen. */
  readonly choose: string;
}

/**
 * A form field whose value is a day (its start on the store's clock), picked on a month that opens
 * under it in the page's flow, as on the phone: nothing covers the form around it, in a dialog too.
 */
export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  closed,
  now,
  say,
  labels,
  hint,
  error,
  disabled = false,
  startOpen = false,
  className,
  testId,
}: {
  readonly label: string;
  readonly value: number | null;
  readonly onChange: (day: number) => void;
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  /** Days between them that cannot be picked either. */
  readonly closed?: ((day: number) => boolean) | undefined;
  readonly now: number;
  readonly say: SayDay;
  readonly labels: DateFieldLabels;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Shows the month at once, for a field that appears because the person asked for another day. */
  readonly startOpen?: boolean | undefined;
  readonly className?: string | undefined;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(startOpen);
  const field = useRef<HTMLButtonElement>(null);
  const calendar = useRef<HTMLDivElement>(null);
  // Escape on the open month closes the month alone. A dialog around it closes on Escape from the
  // document, so this listens before it, at the window.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      const at = event.target as Node;
      if (calendar.current?.contains(at) !== true && field.current?.contains(at) !== true) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      field.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);
  const shown = value === null ? null : say(value);
  return (
    <FieldFrame id={id} label={label} hint={hint} error={error} className={className}>
      <button
        ref={field}
        id={id}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-invalid={error !== undefined || undefined}
        aria-describedby={error !== undefined || hint !== undefined ? `${id}-hint` : undefined}
        onClick={() => setOpen((was) => !was)}
        data-testid={testId}
        className={clsx(
          controlClass(error !== undefined),
          'flex min-h-10 cursor-pointer items-center gap-2 py-1.5 text-left',
          open ? 'border-primary ring-2 ring-primary/25' : null,
        )}
      >
        <CalendarDays size={18} aria-hidden className="shrink-0 text-text-muted" />
        <span
          className={clsx('min-w-0 flex-1', shown === null ? 'text-text-muted' : 'text-text')}
          data-testid={testId === undefined ? undefined : `${testId}.value`}
        >
          {shown ?? labels.choose}
        </span>
        <ChevronDown
          size={16}
          aria-hidden
          className={clsx('shrink-0 text-text-muted transition-transform', open && 'rotate-180')}
        />
      </button>
      {open ? (
        <div
          ref={calendar}
          className="w-full max-w-80 animate-pop-in rounded-sm border border-border bg-surface p-2"
        >
          <MonthGrid
            value={value}
            bounds={{ min, max, closed }}
            now={now}
            onChoose={(day) => {
              onChange(day);
              setOpen(false);
              field.current?.focus();
            }}
            say={say}
            labels={labels}
            autoFocus
            testId={testId === undefined ? undefined : `${testId}.month`}
          />
        </div>
      ) : null}
    </FieldFrame>
  );
}

/** The day a page shows, as a button that opens the month over the page to go straight to another. */
export function DayPicker({
  label,
  value,
  onChange,
  min,
  max,
  now,
  say,
  labels,
  className,
  testId,
}: {
  readonly label: string;
  /** The day shown, or null for a page that shows none in particular. */
  readonly value: number | null;
  readonly onChange: (day: number) => void;
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  readonly now: number;
  readonly say: SayDay;
  readonly labels: DateFieldLabels;
  readonly className?: string | undefined;
  readonly testId: string;
}): React.JSX.Element {
  const portalHost = usePortalHost();
  const [open, setOpen] = useState(false);
  return (
    <RadixPopover.Root open={open} onOpenChange={setOpen}>
      <RadixPopover.Trigger asChild>
        <button
          type="button"
          aria-label={label === labels.choose ? label : `${label}, ${labels.choose}`}
          data-testid={testId}
          className={clsx(
            'inline-flex h-8 cursor-pointer items-center justify-center gap-2 rounded-sm px-2 text-body font-semibold text-text hover:bg-surface-alt',
            className,
          )}
        >
          <CalendarDays size={16} aria-hidden className="shrink-0 text-text-muted" />
          {label}
        </button>
      </RadixPopover.Trigger>
      <RadixPopover.Portal container={portalHost}>
        <RadixPopover.Content
          sideOffset={6}
          collisionPadding={8}
          className={clsx(POPOVER, 'w-80 p-2')}
          // The month puts the keyboard on the day itself.
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <MonthGrid
            value={value}
            bounds={{ min, max }}
            now={now}
            onChoose={(day) => {
              setOpen(false);
              onChange(day);
            }}
            say={say}
            labels={labels}
            autoFocus
            testId={`${testId}.month`}
          />
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
