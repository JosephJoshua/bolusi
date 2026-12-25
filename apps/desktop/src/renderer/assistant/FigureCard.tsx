// One Tanya AI figure as a card on the PC (docs/ai.md): what it counts, over which days and
// stores, its total, and its breakdown drawn as a ranking or a day chart. Tanya AI and Beranda show it.
import { clsx } from 'clsx';
import { axisAmount, type AssistantFigure } from '@bolusi/device/models/assistant/figure';
import { t } from '@bolusi/i18n';
import { ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react';
import { RankChart, TrendChart } from '@bolusi/ui-web';
import { useState } from 'react';

const TEST_ID = 'desktop.assistant';

/** One figure: what it counts, over which days and stores, its total, and its breakdown. */
export function FigureCard({
  figure,
  footer,
  action = null,
  testId,
  comparison = null,
  aside = null,
  asideAction = null,
  legend = null,
  className,
}: {
  readonly figure: AssistantFigure;
  /** Beranda: the figure against the period before, in words. */
  readonly comparison?: string | null;
  /** Beranda: a second figure beside the first; a warning when it needs action. */
  readonly aside?: { readonly text: string; readonly warning: boolean } | null;
  /** Beranda: right under the second figure, what to do about it (the parts to price). */
  readonly asideAction?: React.ReactNode;
  /** Beranda: what the blue and the grey of a day chart are. */
  readonly legend?: { readonly value: string; readonly compare: string } | null;
  /** Under the figure: keeping it on Beranda, or taking it off. */
  readonly footer?: React.ReactNode;
  /** Beranda: at the end of the title, the way to the list the figure counts. */
  readonly action?: React.ReactNode;
  /** Overrides the card's own test id, as Beranda names each saved chart. */
  readonly testId?: string;
  /** How the card sits in its row, for a page that lays cards out itself. */
  readonly className?: string;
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
        className,
      )}
      data-testid={testId ?? `${TEST_ID}.figure`}
    >
      {/* The total on its own line under the title, the same on every card. */}
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 break-words text-body font-semibold text-text">{figure.title}</p>
        {/* The link's padding hangs outside the title line, so the total stays where it was. */}
        {action === null ? null : <div className="-my-2 shrink-0">{action}</div>}
      </div>
      <p
        className={clsx(
          'tabular text-title font-semibold',
          figure.totalDanger === true ? 'text-danger' : 'text-text',
        )}
        data-testid={testId === undefined ? undefined : `${testId}.total`}
      >
        {figure.totalText}
      </p>
      {/* The days it counts, right under the total they date. */}
      <p className="break-words text-small text-text-muted">{figure.meta}</p>
      {comparison === null ? null : (
        <p className="break-words text-small text-text" data-testid={`${TEST_ID}.comparison`}>
          {comparison}
        </p>
      )}
      {aside === null ? null : (
        <p
          className={clsx(
            'flex items-start gap-1 break-words text-small',
            aside.warning ? 'font-semibold text-warning' : 'text-text-muted',
          )}
          data-testid={`${TEST_ID}.aside`}
        >
          {aside.warning ? (
            <TriangleAlert size={14} aria-hidden className="mt-0.5 shrink-0" />
          ) : null}
          {aside.text}
        </p>
      )}
      {asideAction}
      {figure.filter === null ? null : (
        <p className="break-words text-small text-text">{figure.filter}</p>
      )}
      {figure.days === null ? null : (
        <div className="flex flex-col gap-2 py-1">
          <TrendChart
            resting={figure.days.resting}
            kind={figure.days.kind}
            points={figure.days.points}
            formatTick={axisAmount(figure.days.unit)}
            whole={figure.days.unit !== 'rupiah'}
            legend={legend}
            label={`${figure.title}, ${figure.days.peak}`}
            testId={`${TEST_ID}.days`}
          />
        </div>
      )}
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
      {rows.length === 0 ? null : figure.bars ? (
        <div className="mt-1 border-t border-border">
          <RankChart
            rows={rows.map((row) => ({
              key: row.key,
              label: row.label,
              // Each row's bar is its share of the largest, as the chart measures it.
              value: row.share,
              valueText: row.value,
              rest: row.quiet,
            }))}
            testId={`${TEST_ID}.rows`}
          />
        </div>
      ) : (
        // A wide card keeps its rows to a readable width, so each label stays near its amount.
        <ul className="mt-1 max-w-xl divide-y divide-border border-t border-border">
          {rows.map((row) => (
            <li key={row.key} className="flex items-baseline gap-3 py-1.5">
              <span
                className={clsx(
                  'min-w-0 flex-1 break-words text-body',
                  row.quiet ? 'text-text-muted' : 'text-text',
                )}
              >
                {row.label}
              </span>
              <span
                className={clsx(
                  'tabular text-body font-semibold',
                  row.quiet ? 'text-text-muted' : row.danger === true ? 'text-danger' : 'text-text',
                )}
              >
                {row.value}
              </span>
            </li>
          ))}
        </ul>
      )}
      {/* Pinned to the bottom, so cards side by side keep their links on one line. */}
      {footer === undefined || footer === null ? null : <div className="mt-auto">{footer}</div>}
    </div>
  );
}
