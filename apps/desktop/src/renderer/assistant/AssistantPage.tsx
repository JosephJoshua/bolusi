// "Tanya AI" on the PC (docs/ai.md): an owner or Manajer asks about the business's figures in their
// own words. The answer the server worded sits beside the figures it came from, so every number can
// be checked. Online only; the shared hook holds the question and the answer, the shared model the
// words.
import { clsx } from 'clsx';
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
import { CircleAlert, Search, WifiOff } from 'lucide-react';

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
  return (
    <div
      className="flex flex-col gap-1 rounded-md border border-border bg-surface p-4"
      data-testid={`${TEST_ID}.figure`}
    >
      <div className="flex flex-wrap items-baseline gap-x-3">
        <p className="min-w-0 grow break-words text-body font-semibold text-text">{figure.title}</p>
        <p className="tabular text-heading font-semibold text-text">{figure.totalText}</p>
      </div>
      <p className="break-words text-small text-text-muted">{`${figure.period} · ${figure.stores}`}</p>
      {figure.rows.length === 0 ? null : (
        <ul className="mt-1 divide-y divide-border border-t border-border">
          {figure.rows.map((row) => (
            <li key={row.key} className="flex items-baseline gap-3 py-1.5">
              <span
                className={clsx(
                  'min-w-0 flex-1 break-words text-body',
                  row.rest ? 'text-text-muted' : 'text-text',
                )}
              >
                {row.label}
              </span>
              <span
                className={clsx('tabular text-body', row.rest ? 'text-text-muted' : 'text-text')}
              >
                {row.value}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
