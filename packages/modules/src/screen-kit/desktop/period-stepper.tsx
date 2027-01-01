// The day or month a page shows, on the PC: an arrow either side of it. Kas Riwayat, Riwayat
// penjualan and Absensi page through time with it, so it is used the same way on each.
import { formatDay, t } from '@bolusi/i18n';
import { Button, DayPicker, IconButton } from '@bolusi/ui-web';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

import { shiftDay } from '../days.js';

interface Step {
  readonly label: string;
  /** Null where there is no later one yet. */
  readonly go: (() => void) | null;
  readonly testId: string;
}

export function PeriodStepper({
  previous,
  next,
  children,
}: {
  readonly previous: Step;
  readonly next: Step;
  /** The period shown. */
  readonly children: ReactNode;
}): React.JSX.Element {
  const arrow = (step: Step, icon: typeof ChevronLeft): React.JSX.Element => (
    <IconButton
      icon={icon}
      size="sm"
      // Outlined, so the arrows read as buttons and not as marks beside the day.
      className="border border-border bg-surface"
      label={step.label}
      onClick={step.go ?? (() => undefined)}
      disabled={step.go === null}
      data-testid={step.testId}
    />
  );
  return (
    <div className="flex items-center gap-1">
      {arrow(previous, ChevronLeft)}
      {children}
      {arrow(next, ChevronRight)}
    </div>
  );
}

/** A store day: the arrows, a calendar on the day itself, and the way back to today. */
export function DayStepper({
  day,
  today,
  onDay,
  labels,
  testId,
}: {
  readonly day: number;
  /** The last day there is. */
  readonly today: number;
  readonly onDay: (day: number) => void;
  readonly labels: { readonly previous: string; readonly next: string; readonly today: string };
  readonly testId: string;
}): React.JSX.Element {
  const isToday = day >= today;
  return (
    <div className="flex items-center gap-2">
      <PeriodStepper
        previous={{
          label: labels.previous,
          go: () => onDay(shiftDay(day, -1)),
          testId: `${testId}.previous`,
        }}
        next={{
          label: labels.next,
          go: isToday ? null : () => onDay(shiftDay(day, 1)),
          testId: `${testId}.next`,
        }}
      >
        <DayPicker
          label={isToday ? labels.today : formatDay(day, today)}
          value={day}
          onChange={onDay}
          max={today}
          now={today}
          say={(at) => formatDay(at, today)}
          labels={{
            choose: t('core.datePicker.choose'),
            previous: t('core.datePicker.previous'),
            next: t('core.datePicker.next'),
          }}
          // As wide for "Hari ini" as for a date, so the arrows stay where they were pressed.
          className="min-w-32 whitespace-nowrap"
          testId={`${testId}.day`}
        />
      </PeriodStepper>
      {isToday ? null : (
        <Button
          label={labels.today}
          size="sm"
          onClick={() => onDay(today)}
          data-testid={`${testId}.today`}
        />
      )}
    </div>
  );
}
