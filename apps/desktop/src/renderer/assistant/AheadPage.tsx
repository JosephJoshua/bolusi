// Perkiraan uang on the PC (docs/ai.md, "Perkiraan uang"), for whoever keeps the books: whether the
// money will be enough, over the 30 days drawn; what the owner can do about it beside what must be
// paid; then the money there is now, a usual week and the settings. Counted on the server as the
// page opens; nothing is kept on the PC, so with no connection it says so and offers to try again.
import type { OverviewControls } from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  AHEAD_COMING_SHOWN,
  type AheadHeadline,
  type AheadModel,
  type AheadPlace,
  type AheadStepModel,
  type AheadTone,
} from '@bolusi/device/models/assistant/ahead';
import { axisTick } from '@bolusi/device/models/assistant/figure';
import { formatMoney, formatNumber, formatSignedMoney, formatTime, t } from '@bolusi/i18n';
import {
  PAYDAY_CHOICES,
  useAhead,
  useAheadForm,
  useKeepFresh,
  type AheadForm,
  type PageLive,
} from '@bolusi/modules/screen-kit';
import { windowFront } from '@bolusi/modules/screen-kit/desktop/front';
import {
  Banner,
  Button,
  Card,
  Chip,
  Dialog,
  PageHeader,
  Section,
  Segmented,
  Skeleton,
  TextField,
  TrendChart,
} from '@bolusi/ui-web';
import {
  Banknote,
  Check,
  CircleAlert,
  CircleCheck,
  Clock,
  Package,
  ReceiptText,
  ShoppingCart,
  Smartphone,
  TriangleAlert,
  User,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useState } from 'react';

const TEST_ID = 'desktop.ahead';

const TONE: Readonly<Record<AheadTone, { readonly icon: LucideIcon; readonly className: string }>> =
  {
    short: { icon: TriangleAlert, className: 'bg-danger-bg text-on-danger-bg' },
    enough: { icon: CircleCheck, className: 'bg-success-bg text-on-success-bg' },
    early: { icon: Clock, className: 'bg-surface-alt text-text-muted' },
  };

const STEP_ICON: Readonly<Record<AheadStepModel['kind'], LucideIcon>> = {
  pickup: Smartphone,
  owing: User,
  bill: ReceiptText,
  owner: Banknote,
  stock: ShoppingCart,
  idle: Package,
};

export function AheadPage({
  controls,
  live,
  onOpen,
}: {
  readonly controls: OverviewControls;
  /** What tells the open page to count again (keep-fresh.tsx). */
  readonly live: PageLive;
  /** Opens the list a step is worked off in. */
  readonly onOpen: (place: AheadPlace) => void;
}): React.JSX.Element {
  const ahead = useAhead<AheadModel, ChartsFailure>(controls.ahead);
  const { shown, failed, stores, state } = ahead;
  useKeepFresh(live, windowFront, {
    failure: failed,
    refresh: ahead.refresh,
    changed: ahead.refresh,
  });
  const form = useAheadForm(controls.aheadSettings, shown?.settings.current ?? null, ahead.reload);
  // When the figures shown were counted; not while others are asked for.
  const at = state.kind === 'loading' ? null : state.at;
  const steps =
    shown === null || shown.steps.length === 0 ? null : (
      <Section title={t('auth.ahead.steps')} testId={`${TEST_ID}.steps`}>
        <ul className="flex flex-col divide-y divide-border border-y border-border">
          {shown.steps.map((step) => (
            <Step key={step.kind} step={step} onOpen={onOpen} />
          ))}
        </ul>
      </Section>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader title={t('auth.ahead.title')} />
      <div className="scroll-pane-6 min-h-0 flex-1 pb-6">
        <div className="flex flex-col gap-4">
          {failed === null ? null : (
            <Banner
              tone={failed === 'offline' ? 'warning' : 'danger'}
              icon={failed === 'offline' ? WifiOff : CircleAlert}
              message={t(`auth.ahead.failure.${failed}`)}
              action={
                <Button
                  variant="text"
                  label={t('auth.charts.retry')}
                  onClick={ahead.reload}
                  data-testid={`${TEST_ID}.retry`}
                />
              }
            />
          )}
          {stores.length > 1 || at !== null ? (
            <div className="flex flex-wrap items-center gap-3">
              {stores.length > 1 ? (
                <Segmented
                  options={[
                    { value: '', label: t('auth.ahead.allStores') },
                    ...stores.map((store) => ({ value: store.id, label: store.name })),
                  ]}
                  value={ahead.storeId ?? ''}
                  onChange={(id) => ahead.setStoreId(id === '' ? null : id)}
                  label={t('auth.ahead.storeLabel')}
                  size="sm"
                  crowded="menu"
                  testId={`${TEST_ID}.store`}
                />
              ) : null}
              {at !== null ? (
                <p className="ml-auto text-small text-text-muted">
                  {t('auth.overview.updated', { time: formatTime(at) })}
                </p>
              ) : null}
            </div>
          ) : null}
          {form.notice === null ? null : <Banner tone="success" message={form.notice} />}
          {shown === null ? (
            state.kind === 'loading' ? (
              <div className="flex flex-col gap-4">
                <Skeleton className="h-72" />
                <Skeleton className="h-48" />
              </div>
            ) : null
          ) : (
            <div
              className={clsx(
                'flex flex-col gap-8 transition-opacity',
                // The last figures stay, quieter, until the new ones arrive.
                state.kind === 'loading' && 'opacity-50',
              )}
            >
              <div className="flex flex-col gap-6">
                <Card testId={`${TEST_ID}.headline`}>
                  <Headline headline={shown.headline} />
                </Card>
                {/* Side by side where both fit; else what to do comes first when money runs short. */}
                {shown.chart === null && steps === null ? null : (
                  <div className="grid grid-cols-[repeat(auto-fit,minmax(26rem,1fr))] items-start gap-x-10 gap-y-6">
                    {shown.headline.tone === 'short' ? steps : null}
                    {shown.chart === null ? null : (
                      <Card>
                        <div className="flex flex-col gap-2">
                          <TrendChart
                            points={shown.chart.points}
                            kind={shown.chart.kind}
                            formatTick={axisTick(shown.chart.whole)}
                            legend={shown.chart.legend}
                            resting={shown.chart.resting}
                            label={`${shown.chart.label}. ${shown.headline.title}`}
                            testId={`${TEST_ID}.chart`}
                          />
                          <p className="text-small text-text-muted">{shown.chart.note}</p>
                        </div>
                      </Card>
                    )}
                    {shown.headline.tone === 'short' ? null : steps}
                  </div>
                )}
              </div>
              <Columns>
                <Coming coming={shown.coming} />
                <Section title={t('auth.ahead.now')} testId={`${TEST_ID}.now`}>
                  <Lines
                    rows={[
                      {
                        key: 'drawers',
                        label: t('auth.ahead.drawers'),
                        value: formatMoney(shown.now.drawers),
                      },
                      {
                        key: 'accounts',
                        label: t('auth.ahead.accounts'),
                        value: formatMoney(shown.now.accounts),
                      },
                      {
                        key: 'total',
                        label: t('auth.ahead.nowTotal'),
                        value: formatMoney(shown.now.total),
                        strong: true,
                      },
                    ]}
                  />
                  {shown.now.unset === null ? null : (
                    <Banner tone="warning" message={shown.now.unset} />
                  )}
                  {shown.owing === null ? null : (
                    <p className="text-small text-text-muted">{shown.owing}</p>
                  )}
                </Section>
                {shown.week === null ? null : (
                  <Section
                    title={t('auth.ahead.week')}
                    note={shown.week.hint}
                    testId={`${TEST_ID}.week`}
                  >
                    <Lines
                      rows={shown.week.rows.map((row) => ({
                        key: row.key,
                        label: row.label,
                        value: formatSignedMoney(row.amount),
                      }))}
                    />
                  </Section>
                )}
                <Section
                  title={t('auth.ahead.settings.title')}
                  action={
                    shown.settings.canChange ? (
                      <Button
                        variant="text"
                        label={t('auth.ahead.settings.change')}
                        onClick={form.edit}
                        className="-mr-2"
                        data-testid={`${TEST_ID}.settings.change`}
                      />
                    ) : undefined
                  }
                  testId={`${TEST_ID}.settings`}
                >
                  <Lines
                    rows={[
                      {
                        key: 'payday',
                        label: t('auth.ahead.settings.payday'),
                        value: shown.settings.payday,
                      },
                      {
                        key: 'safe',
                        label: t('auth.ahead.settings.safe'),
                        detail: shown.settings.note,
                        value: shown.settings.safe,
                      },
                    ]}
                  />
                </Section>
              </Columns>
            </div>
          )}
        </div>
      </div>
      {form.open && shown !== null ? (
        <SettingsDialog form={form} suggested={shown.settings.suggested} />
      ) : null}
    </div>
  );
}

/** Two columns where there is room for both, filled top to bottom so no hole opens beside a long one. */
function Columns({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="columns-[26rem] gap-x-10 [&>section]:mb-8 [&>section]:break-inside-avoid">
      {children}
    </div>
  );
}

/** Whether the money will be enough, said first and alone. */
function Headline({ headline }: { readonly headline: AheadHeadline }): React.JSX.Element {
  const { icon: Icon, className } = TONE[headline.tone];
  return (
    <div className="flex items-start gap-3">
      <span
        className={clsx(
          'flex size-10 shrink-0 items-center justify-center rounded-full',
          className,
        )}
      >
        <Icon size={20} aria-hidden />
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="pt-1.5 text-heading font-semibold text-text">{headline.title}</h2>
        {headline.details.map((detail) => (
          <p key={detail} className="text-body text-text">
            {detail}
          </p>
        ))}
      </div>
    </div>
  );
}

function Step({
  step: { kind, title, detail, amount, closes, open },
  onOpen,
}: {
  readonly step: AheadStepModel;
  readonly onOpen: (place: AheadPlace) => void;
}): React.JSX.Element {
  const Icon = STEP_ICON[kind];
  return (
    <li className="flex items-start gap-3 py-3" data-testid={`${TEST_ID}.step.${kind}`}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-alt text-primary">
        <Icon size={18} aria-hidden />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-4">
          <p className="min-w-0 break-words text-body font-semibold text-text">{title}</p>
          <p className="tabular shrink-0 text-body text-text">{formatMoney(amount)}</p>
        </div>
        <div className="flex items-start justify-between gap-4">
          <p className="min-w-0 break-words text-small text-text-muted">{detail}</p>
          {open === null ? null : (
            <Button
              variant="text"
              size="sm"
              label={open.label}
              onClick={() => onOpen(open.place)}
              className="-mr-2 shrink-0"
              data-testid={`${TEST_ID}.step.${kind}.open`}
            />
          )}
        </div>
        {closes === null ? null : (
          <Chip label={closes} icon={Check} tone="success" className="self-start" />
        )}
      </div>
    </li>
  );
}

interface Line {
  readonly key: string;
  readonly label: string;
  readonly detail?: string | null;
  readonly late?: boolean;
  readonly value: string;
  readonly strong?: boolean;
}

function Lines({ rows }: { readonly rows: readonly Line[] }): React.JSX.Element {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {rows.map((row) => (
        <li
          key={row.key}
          className={clsx(
            'flex items-baseline justify-between gap-4 py-2',
            row.strong === true && 'font-semibold',
          )}
        >
          <span className="flex min-w-0 flex-col">
            <span className="break-words text-body text-text">{row.label}</span>
            {row.detail == null ? null : (
              <span
                className={clsx(
                  'break-words text-small',
                  row.late === true ? 'font-semibold text-danger' : 'text-text-muted',
                )}
              >
                {row.detail}
              </span>
            )}
          </span>
          <span className="tabular shrink-0 text-body text-text">{row.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** What must be paid, in the order it falls due: the first few, then all of it. */
function Coming({ coming }: { readonly coming: AheadModel['coming'] }): React.JSX.Element {
  const [all, setAll] = useState(false);
  const more = coming.lines.length > AHEAD_COMING_SHOWN;
  const lines = all || !more ? coming.lines : coming.lines.slice(0, AHEAD_COMING_SHOWN);
  return (
    <Section title={t('auth.ahead.coming')} testId={`${TEST_ID}.coming`}>
      {coming.lines.length === 0 ? (
        <p className="text-body text-text-muted">{t('auth.ahead.comingNone')}</p>
      ) : (
        <>
          <Lines
            rows={[
              {
                key: 'total',
                label: t('auth.ahead.comingTotal'),
                value: formatMoney(coming.total),
                strong: true,
              },
              ...lines.map((line) => ({ ...line, value: formatMoney(line.amount) })),
            ]}
          />
          {more ? (
            <Button
              variant="text"
              label={
                all
                  ? t('auth.ahead.showLess')
                  : t('auth.ahead.showAll', { count: coming.lines.length })
              }
              onClick={() => setAll((now) => !now)}
              className="-ml-2 self-start"
              data-testid={`${TEST_ID}.coming.all`}
            />
          ) : null}
        </>
      )}
    </Section>
  );
}

function SettingsDialog({
  form,
  suggested,
}: {
  readonly form: AheadForm;
  readonly suggested: number | null;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onRequestClose={form.close}
      title={t('auth.ahead.settings.title')}
      closeLabel={t('core.action.close')}
      size="md"
      footer={
        <div className="flex w-full justify-end gap-3">
          <Button label={t('core.action.back')} onClick={form.close} disabled={form.busy} />
          <Button
            label={t('auth.ahead.settings.save')}
            variant="primary"
            busy={form.busy}
            onClick={form.save}
            data-testid={`${TEST_ID}.form.save`}
          />
        </div>
      }
      testId={`${TEST_ID}.form`}
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span className="text-small font-semibold text-text">
            {t('auth.ahead.settings.payday')}
          </span>
          <Segmented
            options={PAYDAY_CHOICES.map((choice) => ({
              value: choice,
              label: t(`auth.ahead.settings.${choice}`),
            }))}
            value={form.payday}
            onChange={form.setPayday}
            label={t('auth.ahead.settings.payday')}
            testId={`${TEST_ID}.form.payday`}
          />
          {form.payday === 'other' ? (
            <TextField
              label={t('auth.ahead.settings.otherDay')}
              placeholder={t('auth.ahead.settings.dayExample')}
              error={form.dayError ?? undefined}
              value={form.day}
              onChange={(event) => form.setDay(event.target.value)}
              inputMode="numeric"
              autoComplete="off"
              className="w-56"
              data-testid={`${TEST_ID}.form.day`}
            />
          ) : null}
          <p className="text-small text-text-muted">{t('auth.ahead.settings.slip')}</p>
        </div>
        <div className="flex flex-col items-start gap-2">
          <TextField
            label={t('auth.ahead.settings.safe')}
            hint={t('auth.ahead.settings.safeHint')}
            value={form.safe === null ? '' : formatNumber(form.safe)}
            onChange={(event) => form.typeSafe(event.target.value)}
            prefix={t('auth.ahead.settings.currency')}
            inputMode="numeric"
            selectOnFocus
            autoComplete="off"
            className="w-full"
            data-testid={`${TEST_ID}.form.safe`}
          />
          {suggested === null || form.safe === suggested ? null : (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button
                variant="secondary"
                label={t('auth.ahead.settings.suggest', { amount: formatMoney(suggested) })}
                onClick={() => form.setSafe(suggested)}
                data-testid={`${TEST_ID}.form.suggest`}
              />
              <span className="text-small text-text-muted">
                {t('auth.ahead.settings.suggestHint')}
              </span>
            </div>
          )}
        </div>
        {form.error === null ? null : <Banner tone="danger" message={form.error} />}
      </div>
    </Dialog>
  );
}

/** Ringkasan's card: the headline and the way into the page. */
export function AheadCard({
  headline,
  onOpen,
}: {
  readonly headline: AheadHeadline;
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <Card testId="desktop.beranda.ahead">
      <div className="flex flex-col gap-2">
        <Headline headline={{ ...headline, details: [headline.brief] }} />
        <Button
          variant="text"
          edge="start"
          label={t('auth.ahead.card.open')}
          onClick={onOpen}
          // Under the words, past the icon.
          className="ml-[3.25rem] self-start"
          data-testid="desktop.beranda.ahead.open"
        />
      </div>
    </Card>
  );
}
