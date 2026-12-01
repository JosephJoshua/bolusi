// "Tanya AI" on the PC (docs/ai.md): an owner or Manajer asks about the business's figures in their
// own words. The answer the server worded sits beside the figures it came from, so every number can
// be checked. Online only; the shared hook holds the question and the answer, the shared model the
// words.
import { clsx } from 'clsx';
import { useState } from 'react';
import type { AssistantControls } from '@bolusi/device/bootstrap/assistant';
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_QUESTION_MAX,
  assistantFailure,
  type AssistantFigure,
  type AssistantOutcome,
} from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import { useAsk } from '@bolusi/modules/screen-kit';
import { Banner, Button, PageHeader, TextArea } from '@bolusi/ui-web';
import { ChevronDown, ChevronUp, CircleAlert, Search, WifiOff } from 'lucide-react';

const TEST_ID = 'desktop.assistant';

export function AssistantPage({
  controls,
}: {
  readonly controls: AssistantControls;
}): React.JSX.Element {
  const ask = useAsk<AssistantOutcome>(controls.ask, ASSISTANT_QUESTION_MAX);
  const outcome = ask.asked?.outcome ?? null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader title={t('auth.assistant.title')} />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="flex max-w-3xl flex-col gap-5">
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              ask.submit();
            }}
          >
            <div className="flex items-end gap-3">
              <TextArea
                className="min-w-0 flex-1"
                label={t('auth.assistant.field')}
                placeholder={t('auth.assistant.placeholder')}
                value={ask.question}
                maxLength={ASSISTANT_QUESTION_MAX}
                rows={1}
                onChange={(event) => ask.setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  // Enter asks; Shift+Enter starts a new line.
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    ask.submit();
                  }
                }}
                data-testid={`${TEST_ID}.question`}
              />
              <Button
                type="submit"
                variant="primary"
                icon={Search}
                label={ask.asking === null ? t('auth.assistant.ask') : t('auth.assistant.asking')}
                busy={ask.asking !== null}
                disabled={!ask.canAsk && ask.asking === null}
                data-testid={`${TEST_ID}.ask`}
              />
            </div>
            {ask.asked !== null ? null : (
              <div className="flex flex-col gap-2">
                <p className="text-small text-text-muted">{t('auth.assistant.intro')}</p>
                <div className="flex flex-wrap gap-2">
                  {ASSISTANT_EXAMPLES.map((example) => (
                    <button
                      key={example.id}
                      type="button"
                      className="rounded-full bg-surface-alt px-3 py-1 text-small text-text hover:bg-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      onClick={() => ask.setQuestion(example.question())}
                      data-testid={`${TEST_ID}.example`}
                    >
                      <Search className="mr-1.5 inline size-3.5 align-[-2px]" aria-hidden />
                      {example.question()}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </form>
          {outcome === null || outcome.kind === 'answered' ? null : (
            <Banner
              tone={outcome.kind === 'offline' ? 'warning' : 'danger'}
              icon={outcome.kind === 'offline' ? WifiOff : CircleAlert}
              message={assistantFailure(outcome.kind)}
            />
          )}
          {ask.asked === null || outcome?.kind !== 'answered' ? null : (
            <>
              <section
                className="flex flex-col gap-2 rounded-md border border-l-4 border-border border-l-primary bg-surface p-4"
                data-testid={`${TEST_ID}.answer`}
              >
                <p className="text-small font-semibold text-primary">
                  {t('auth.assistant.answerLabel')}
                </p>
                {ask.asked.question === ask.question.trim() ? null : (
                  <p className="text-small text-text-muted">{ask.asked.question}</p>
                )}
                <p className="text-body text-text">
                  {outcome.answer.answer ?? t('auth.assistant.noAnswer')}
                </p>
              </section>
              {outcome.answer.figures.length === 0 ? null : (
                <section className="flex flex-col gap-2">
                  <h2 className="text-heading font-semibold text-text">
                    {t('auth.assistant.figures')}
                  </h2>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] items-start gap-3">
                    {outcome.answer.figures.map((figure) => (
                      <FigureCard key={figure.key} figure={figure} />
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** One figure: what it counts, over which days and stores, its total, and its breakdown. */
function FigureCard({ figure }: { readonly figure: AssistantFigure }): React.JSX.Element {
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
      data-testid={`${TEST_ID}.figure`}
    >
      <div className="flex flex-wrap items-baseline gap-x-3">
        <p className="min-w-0 grow break-words text-body font-semibold text-text">{figure.title}</p>
        <p className="tabular text-heading font-semibold text-text">{figure.totalText}</p>
      </div>
      <p className="break-words text-small text-text-muted">{`${figure.period} · ${figure.stores}`}</p>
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
        className="flex h-28 items-end gap-0.5 border-b border-t border-b-border border-t-border/60"
      >
        {days.columns.map((column) => (
          <div
            key={column.day}
            title={column.label}
            className="flex h-full flex-1 items-end hover:bg-surface-alt"
          >
            {column.share === 0 ? null : (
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
