// One Tanya AI figure as a card on the PC (docs/ai.md): what it counts, over which days and
// stores, its total, and its breakdown drawn as bars or day columns. Tanya AI and Beranda show it.
import { clsx } from 'clsx';
import type { AssistantFigure } from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';

const TEST_ID = 'desktop.assistant';

/** One figure: what it counts, over which days and stores, its total, and its breakdown. */
export function FigureCard({
  figure,
  footer,
  testId,
}: {
  readonly figure: AssistantFigure;
  /** Under the figure: keeping it on Beranda, or taking it off. */
  readonly footer?: React.ReactNode;
  /** Overrides the card's own test id, as Beranda names each saved chart. */
  readonly testId?: string;
}): React.JSX.Element {
  // A month of days reads as columns; its rows wait behind "Rincian per hari".
  const [dayRows, setDayRows] = useState(false);
  const rows = figure.days === null || dayRows ? figure.rows : [];
  return (
    <div
      className={clsx(
        'flex flex-col gap-1 rounded-md border border-border bg-surface p-4',
        // A day chart takes the whole row, so its columns have room.
        figure.days !== null && 'col-span-full',
      )}
      data-testid={testId ?? `${TEST_ID}.figure`}
    >
      <div className="flex flex-wrap items-baseline gap-x-3">
        <p className="min-w-0 grow break-words text-body font-semibold text-text">{figure.title}</p>
        <p className="tabular text-heading font-semibold text-text">{figure.totalText}</p>
      </div>
      {figure.filter === null ? null : (
        <p className="break-words text-small text-text">{figure.filter}</p>
      )}
      <p className="break-words text-small text-text-muted">{figure.meta}</p>
      {figure.days === null ? null : <DayColumns days={figure.days} />}
      {figure.days === null || figure.rows.length === 0 ? null : (
        // A full-width row, not a lone button: the days' rows open right under it.
        <button
          type="button"
          aria-expanded={dayRows}
          onClick={() => setDayRows((open) => !open)}
          className="flex w-full items-center justify-between gap-3 border-t border-border py-1.5 text-body font-medium text-primary hover:text-primary-pressed focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          data-testid={`${TEST_ID}.dayRows`}
        >
          {dayRows ? t('auth.assistant.dayRowsHide') : t('auth.assistant.dayRows')}
          {dayRows ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
        </button>
      )}
      {rows.length === 0 ? null : (
        <ul className="mt-1 divide-y divide-border border-t border-border">
          {rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-1 py-1.5">
              <div className="flex items-baseline gap-3">
                <span
                  className={clsx(
                    'min-w-0 flex-1 break-words text-body',
                    row.quiet ? 'text-text-muted' : 'text-text',
                  )}
                >
                  {row.label}
                </span>
                <span
                  className={clsx('tabular text-body', row.quiet ? 'text-text-muted' : 'text-text')}
                >
                  {row.value}
                </span>
              </div>
              {!figure.bars || row.share === 0 ? null : (
                <span
                  aria-hidden
                  className={clsx('block h-1.5 min-w-0.5 rounded-full', 'bg-primary')}
                  style={{ width: `${String(row.share * 100)}%` }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {footer}
    </div>
  );
}

/** One column per day, the tallest reaching the top line, which carries its amount. */
function DayColumns({
  days,
}: {
  readonly days: NonNullable<AssistantFigure['days']>;
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1 py-1" data-testid={`${TEST_ID}.days`}>
      <p className="tabular text-small text-text-muted">{days.peak}</p>
      <div
        role="img"
        aria-label={days.columns.map((column) => column.label).join(', ')}
        className="flex h-28 items-end gap-0.5 2xl:h-40 border-b border-t border-b-border border-t-border/60"
      >
        {days.columns.map((column) => (
          <div
            key={column.day}
            title={column.label}
            className="flex h-full flex-1 items-end hover:bg-surface-alt"
          >
            {/* A day with nothing keeps a stub on the line, so it reads as none, not as missing. */}
            {column.share === 0 ? (
              <div className="h-0.5 w-full bg-text-muted/40" />
            ) : (
              <div
                className="min-h-0.5 w-full rounded-t-[2px] bg-primary"
                style={{ height: `${String(column.share * 100)}%` }}
              />
            )}
          </div>
        ))}
      </div>
      <div className="tabular flex justify-between text-small text-text-muted">
        <span>{days.first}</span>
        <span>{days.last}</span>
      </div>
    </div>
  );
}
