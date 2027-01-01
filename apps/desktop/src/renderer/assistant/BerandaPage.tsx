// Beranda on the PC (docs/ai.md, "Beranda"): the first page for an owner or Manajer. The latest
// evening summary's points to look at, then a period and a store switch over the built-in cards,
// each said against the period before, then the charts they kept from Tanya AI. With Tanya AI off
// for this person only the cards show. Every figure is counted on the server as it opens and again while it stays open. Online only: no figure is
// kept on the PC, so with no connection the page says so and offers to try again.
import {
  chartsFailure,
  NO_AI_PARTS,
  type AssistantControls,
  type LatestSummary,
  type OverviewControls,
} from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import type { SavedChart } from '@bolusi/device/models/assistant/charts';
import {
  openedFigure,
  type OpenedFigure,
  type OverviewCardModel,
  type OverviewModel,
  type OverviewPlace,
  type UnpricedParts,
} from '@bolusi/device/models/assistant/overview';
import type { RecordsModel } from '@bolusi/device/models/reports/model';
import { formatTime, t } from '@bolusi/i18n';
import {
  useAheadHeadline,
  useFigureRecords,
  useKeepFresh,
  useLoaded,
  useLeftAs,
  useOverview,
  useSavedCharts,
  type PageLive,
  type VisitStore,
} from '@bolusi/modules/screen-kit';
import type { MissedRepairControls } from '@bolusi/modules/repair';
import { MissedRepairsCard, useMissedHeadline } from '@bolusi/modules/repair/desktop';
import { windowFront } from '@bolusi/modules/screen-kit/desktop/front';
import { useKeptPane } from '@bolusi/modules/screen-kit/desktop/kept-pane';
import { OVERVIEW_PERIODS, type OverviewFigure, type OverviewPeriod } from '@bolusi/schemas';
import {
  Banner,
  Button,
  ConfirmDialog,
  IconButton,
  Menu,
  PageHeader,
  Segmented,
  Skeleton,
  StatePanel,
} from '@bolusi/ui-web';
import {
  ChartColumn,
  CircleAlert,
  ClipboardCheck,
  Ellipsis,
  MessageCircleQuestion,
  Sparkles,
  Trash2,
  TriangleAlert,
  WifiOff,
} from 'lucide-react';
import { clsx } from 'clsx';
import { useEffect, useRef, useState } from 'react';

import { AheadCard } from './AheadPage.js';
import { FigureCard } from './FigureCard.js';
import { RecordsDialog } from './RecordsDialog.js';

const TEST_ID = 'desktop.beranda';

/** How many points to look at the card shows before "N lagi". */
const SUMMARY_LOOKS = 3;

export function BerandaPage({
  controls,
  live,
  assistant,
  onAsk,
  onOpen,
  onOpenSummary,
  onOpenAhead,
  missedRepairs,
  onOpenProfit,
}: {
  readonly controls: OverviewControls;
  /** What tells the open page to count again (keep-fresh.tsx). */
  readonly live: PageLive;
  /** Tanya AI's parts (Ask, evening summary, saved charts), absent when it is off for this person. */
  readonly assistant?: AssistantControls | undefined;
  /** Opens Tanya AI, where charts are made. */
  readonly onAsk: () => void;
  /**
   * Opens the list a card comes from, or the part it names; another store's Kas opens as a visit to
   * that store (`store`).
   */
  readonly onOpen: (place: OverviewPlace, partId: string | null, store: VisitStore | null) => void;
  /** Opens a store day's evening summary in Tanya AI. */
  readonly onOpenSummary: (day: string) => void;
  /** Opens Perkiraan uang; absent for someone who may not read it, whose page has no card of it. */
  readonly onOpenAhead?: (() => void) | undefined;
  /** "Servisan tanpa nota" and the way into it, for the main owner only. */
  readonly missedRepairs?:
    { readonly controls: MissedRepairControls; readonly onOpen: () => void } | undefined;
  /** Opens Laporan on Laba rugi; absent for someone who may not read it. */
  readonly onOpenProfit?: (() => void) | undefined;
}): React.JSX.Element {
  const ai = assistant ?? NO_AI_PARTS;
  const summary = useLoaded<LatestSummary, ChartsFailure>(ai.latestSummary);
  const ahead = useAheadHeadline(onOpenAhead === undefined ? null : controls.ahead);
  const missed = useMissedHeadline(missedRepairs?.controls ?? null);
  const charts = useSavedCharts<SavedChart, ChartsFailure>(ai.charts, ai.removeChart);
  const overview = useOverview<OverviewModel, OverviewPeriod, ChartsFailure>(
    controls.overview,
    'today',
    'overview',
  );
  const [removing, setRemoving] = useState<SavedChart | null>(null);
  // The store switch offers what the cards for every store covered, kept while one store is shown.
  const [stores, setStores] = useLeftAs<OverviewModel['stores']>('overview.stores', []);
  useEffect(() => {
    if (overview.storeId === null && overview.state.kind === 'listed') {
      setStores(overview.state.overview.stores);
    }
  }, [overview.state, overview.storeId, setStores]);
  const shown = 'overview' in overview.state ? overview.state.overview : overview.state.last;
  const overviewFailed =
    overview.state.kind === 'listed' || overview.state.kind === 'loading'
      ? null
      : overview.state.kind;
  const figures = useFigureRecords<OpenedFigure, OverviewPeriod, RecordsModel, ChartsFailure>(
    controls.overviewRecords,
    overview.period,
    overview.storeId,
  );
  /** What a figure of a card opens; the last cards stay while the next load, but do not open. */
  const opensOf =
    (card: OverviewCardModel) =>
    (figure: OverviewFigure, row: string | null): (() => void) | undefined => {
      if (overview.state.kind !== 'listed') return undefined;
      if (card.id === 'profit') {
        if (onOpenProfit === undefined || figure === 'aside') return undefined;
        const at = stores.some((store) => store.id === row) ? row : overview.storeId;
        return () => {
          figures.leaveForProfit(at, stores);
          onOpenProfit();
        };
      }
      const store = stores.find((one) => one.id === overview.storeId)?.name ?? null;
      const opened = openedFigure(card, figure, row, store);
      return opened === null ? undefined : () => figures.records.open(opened);
    };
  const pane = useRef<HTMLDivElement>(null);
  useKeptPane(pane, 'overview.scroll', shown !== null);
  const readFailure = overviewFailed ?? chartsFailure(charts.state);
  const failure = readFailure ?? charts.removeFailed;
  useKeepFresh(live, windowFront, {
    failure: readFailure,
    refresh: () => {
      summary.refresh();
      ahead.reload();
      missed.reload();
      overview.refresh();
      charts.refresh();
    },
    changed: overview.refresh,
  });
  // What stands out, the money about to run short first.
  const alerts = [
    ahead.headline === null || onOpenAhead === undefined ? null : (
      <div key="ahead" className={ahead.headline.tone === 'short' ? 'order-first' : undefined}>
        <AheadCard headline={ahead.headline} onOpen={onOpenAhead} />
      </div>
    ),
    'summary' in summary.state && !summary.state.summary.blank ? (
      <SummaryCard key="summary" latest={summary.state} onOpen={onOpenSummary} />
    ) : null,
    missed.lines.length === 0 || missedRepairs === undefined ? null : (
      <MissedRepairsCard key="missed" lines={missed.lines} onOpen={missedRepairs.onOpen} />
    ),
  ].filter((card) => card !== null);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader
        title={t('auth.reports.summary')}
        actions={
          assistant === undefined ? undefined : (
            <Button
              variant="primary"
              icon={MessageCircleQuestion}
              label={t('auth.assistant.title')}
              onClick={onAsk}
              data-testid={`${TEST_ID}.ask`}
            />
          )
        }
      />
      {/* Over the scrolling cards, so it is read however far down the page is. */}
      {failure === null ? null : (
        <div className="px-6 pb-4">
          <Banner
            tone={failure === 'offline' ? 'warning' : 'danger'}
            icon={failure === 'offline' ? WifiOff : CircleAlert}
            message={
              overviewFailed === null
                ? t(`auth.charts.failure.${failure}`)
                : t(`auth.overview.failure.${overviewFailed}`)
            }
            action={
              <Button
                variant="text"
                label={t('auth.charts.retry')}
                onClick={() => {
                  summary.reload();
                  ahead.reload();
                  missed.reload();
                  overview.reload();
                  charts.reload();
                }}
                data-testid={`${TEST_ID}.retry`}
              />
            }
          />
        </div>
      )}
      <div ref={pane} className="min-h-0 flex-1 scroll-pane-6 pb-6 @container">
        {/* The figures lead; what stands out is beside them, or under them where there is no room. */}
        <div
          className={clsx(
            'flex flex-col gap-4',
            alerts.length > 0 &&
              '@[56rem]:grid @[56rem]:grid-cols-[minmax(0,1fr)_18rem] @[56rem]:items-start',
          )}
        >
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <Segmented
                options={OVERVIEW_PERIODS.map((period) => ({
                  value: period,
                  label: t(`auth.overview.period.${period}`),
                }))}
                value={overview.period}
                onChange={overview.setPeriod}
                label={t('auth.overview.periodLabel')}
                size="sm"
                testId={`${TEST_ID}.period`}
              />
              {stores.length > 1 ? (
                <Segmented
                  options={[
                    { value: '', label: t('auth.overview.allStores') },
                    ...stores.map((store) => ({ value: store.id, label: store.name })),
                  ]}
                  value={overview.storeId ?? ''}
                  onChange={(id) => overview.setStoreId(id === '' ? null : id)}
                  label={t('auth.overview.storeLabel')}
                  size="sm"
                  crowded="menu"
                  testId={`${TEST_ID}.store`}
                />
              ) : null}
              {overview.state.kind !== 'loading' && overview.state.at !== null ? (
                <div className="flex flex-wrap gap-x-3 text-small text-text-muted">
                  {shown === null || shown.cards.length === 0 ? null : (
                    <p className="font-semibold text-text" data-testid={`${TEST_ID}.days`}>
                      {shown.period}
                    </p>
                  )}
                  <p data-testid={`${TEST_ID}.updated`}>
                    {t('auth.overview.updated', { time: formatTime(overview.state.at) })}
                  </p>
                  {shown?.behind.map((line) => (
                    <p
                      key={line}
                      className="flex items-center gap-1 font-semibold text-warning"
                      data-testid={`${TEST_ID}.behind`}
                    >
                      <TriangleAlert size={16} className="shrink-0" aria-hidden />
                      {line}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
            {shown === null ? (
              overview.state.kind === 'loading' ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(26rem,1fr))] gap-4">
                  <Skeleton className="h-40" />
                  <Skeleton className="h-40" />
                  <Skeleton className="h-40" />
                </div>
              ) : (
                // In the cards' place, so a saved chart's figure is not read as the period's.
                <p
                  className="rounded-md border border-border px-4 py-8 text-center text-body text-text-muted"
                  data-testid={`${TEST_ID}.noFigures`}
                >
                  {t(`auth.overview.none.${overview.period}`)}
                </p>
              )
            ) : shown.cards.length === 0 ? (
              <StatePanel
                icon={ChartColumn}
                title={t('auth.overview.empty')}
                testId={`${TEST_ID}.cardsEmpty`}
              />
            ) : (
              <div
                className={clsx(
                  // Cards wrap and the last row's cards widen, so no card sits beside an empty hole.
                  'flex flex-wrap items-stretch gap-4 transition-opacity',
                  // The cards of the last switch stay, quieter, until the new ones arrive.
                  overview.state.kind === 'loading' && 'opacity-50',
                )}
                data-testid={`${TEST_ID}.cards`}
              >
                {shown.cards.map((card) => (
                  <FigureCard
                    key={card.id}
                    figure={card.figure}
                    days={card.days}
                    comparison={card.comparison}
                    aside={card.aside}
                    legend={card.legend}
                    onOpen={opensOf(card)}
                    asideAction={
                      card.unpriced === null ? null : (
                        <Unpriced
                          unpriced={card.unpriced}
                          onOpen={(partId) => onOpen('price', partId, null)}
                        />
                      )
                    }
                    testId={`${TEST_ID}.card.${card.id}`}
                    className={clsx(
                      'min-w-0',
                      // Wide enough that a title and its action share one line, so the totals of
                      // cards side by side stay level.
                      card.figure.days === null ? 'flex-[1_1_26rem]' : 'basis-full',
                    )}
                    action={
                      card.place === null || card.openLabel === null ? null : (
                        <Button
                          edge="end"
                          variant="text"
                          label={card.openLabel}
                          onClick={() => {
                            if (card.place !== null) onOpen(card.place, null, card.store);
                          }}
                          data-testid={`${TEST_ID}.card.${card.id}.open`}
                        />
                      )
                    }
                  />
                ))}
              </div>
            )}
            {/* No heading over nothing: when the charts could not be read, the banner says why. */}
            {assistant === undefined ||
            (charts.state.kind !== 'loading' && !('charts' in charts.state)) ? null : (
              <h2 className="mt-2 text-heading font-semibold text-text">
                {t('auth.overview.savedCharts')}
              </h2>
            )}
            {assistant === undefined ? null : charts.state.kind === 'loading' ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] gap-4">
                <Skeleton className="h-56" />
                <Skeleton className="h-56" />
              </div>
            ) : 'charts' in charts.state ? (
              charts.state.charts.length === 0 ? (
                <StatePanel
                  icon={ChartColumn}
                  title={t('auth.charts.empty')}
                  hint={t('auth.charts.emptyBody')}
                  action={
                    <Button
                      variant="primary"
                      icon={MessageCircleQuestion}
                      label={t('auth.charts.openAssistant')}
                      onClick={onAsk}
                    />
                  }
                  testId={`${TEST_ID}.empty`}
                />
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] items-start gap-4">
                  {charts.state.charts.map((chart) => (
                    <Chart key={chart.id} chart={chart} onRemove={() => setRemoving(chart)} />
                  ))}
                </div>
              )
            ) : null}
          </div>
          {alerts.length === 0 ? null : (
            <aside
              // In one column the money about to run short goes over the figures, the rest under them.
              className="contents @[56rem]:flex @[56rem]:min-w-0 @[56rem]:flex-col @[56rem]:gap-4"
              aria-label={t('auth.overview.standsOut')}
            >
              {alerts}
            </aside>
          )}
        </div>
      </div>
      {figures.records.figure === null ? null : (
        <RecordsDialog
          title={figures.records.figure.title}
          about={figures.records.figure.about}
          records={figures.records}
          onLeave={figures.leave}
          testId={`${TEST_ID}.records`}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('auth.charts.removeTitle')}
        message={t('auth.charts.removeBody', { title: removing?.title ?? '' })}
        confirmLabel={t('auth.charts.remove')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (removing !== null) charts.remove(removing.id);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
        testId={`${TEST_ID}.removeConfirm`}
      />
    </div>
  );
}

/**
 * Under Laba rugi's warning, the parts with no buy price: each opens to be priced when they are this
 * PC's store's; otherwise one sentence names them, with the store to choose when every store is shown.
 */
function Unpriced({
  unpriced: { parts, more, opens, note },
  onOpen,
}: {
  readonly unpriced: UnpricedParts;
  readonly onOpen: (partId: string) => void;
}): React.JSX.Element {
  const moreText = more > 0 ? t('auth.overview.profit.more', { count: more }) : null;
  return (
    <div className="mb-1 flex flex-col gap-0.5 pl-[18px]" data-testid={`${TEST_ID}.unpriced`}>
      {opens ? (
        <div className="flex flex-wrap items-center gap-x-1">
          <span className="text-small text-text-muted">{t('auth.overview.profit.priceThese')}</span>
          {parts.map((part) => (
            <Button
              key={part.id}
              variant="text"
              size="sm"
              edge="start"
              label={part.name}
              onClick={() => onOpen(part.id)}
              data-testid={`${TEST_ID}.unpriced.part`}
            />
          ))}
          {moreText === null ? null : (
            <span className="text-small text-text-muted">{moreText}</span>
          )}
        </div>
      ) : (
        <p className="text-balance break-words text-small text-text">{note}</p>
      )}
    </div>
  );
}

/**
 * A saved chart, counted now, removed from the menu on its title. One no longer readable says so
 * under its name.
 */
function Chart({
  chart,
  onRemove,
}: {
  readonly chart: SavedChart;
  readonly onRemove: () => void;
}): React.JSX.Element {
  // Seldom done, so in a menu rather than on every card.
  const more = (
    <Menu
      trigger={
        <IconButton
          icon={Ellipsis}
          label={t('auth.charts.more', { title: chart.title })}
          data-testid={`${TEST_ID}.chartMore`}
        />
      }
      items={[
        {
          key: 'remove',
          label: t('auth.charts.remove'),
          icon: Trash2,
          tone: 'danger',
          onSelect: onRemove,
          testId: `${TEST_ID}.remove`,
        },
      ]}
    />
  );
  return chart.figure === null ? (
    <div
      className="flex flex-col gap-1 rounded-md border border-border bg-surface p-4"
      data-testid={`${TEST_ID}.chart`}
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-body font-semibold text-text">{chart.title}</p>
        <div className="-my-2 shrink-0">{more}</div>
      </div>
      <p className="text-small text-text-muted">{t('auth.charts.gone')}</p>
    </div>
  ) : (
    <FigureCard figure={chart.figure} action={more} testId={`${TEST_ID}.chart`} />
  );
}

/** The latest evening summary: what needs a look, and the way into it in Tanya AI. */
function SummaryCard({
  latest: { title, day, summary },
  onOpen,
}: {
  readonly latest: LatestSummary;
  readonly onOpen: (day: string) => void;
}): React.JSX.Element {
  const shown = summary.looks.slice(0, SUMMARY_LOOKS);
  const more = summary.looks.length - shown.length;
  const week = summary.week?.card ?? null;
  return (
    <section
      className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4"
      data-testid={`${TEST_ID}.summary`}
    >
      <h2 className="text-body font-semibold text-text">{title}</h2>
      {shown.length === 0 && week === null ? (
        <p className="text-body text-text-muted">{t('auth.assistant.summary.nothing')}</p>
      ) : (
        <ul className="columns-[22rem] gap-x-6 [&>li]:mb-1.5 [&>li]:break-inside-avoid">
          {week === null ? null : (
            <li className="flex gap-2" data-testid={`${TEST_ID}.summaryWeek`}>
              <Sparkles size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold text-text">{week.text}</span>
                <span className="text-small text-text-muted">{week.detail}</span>
              </span>
            </li>
          )}
          {shown.map((look) => (
            <li key={look.key} className="flex gap-2" data-testid={`${TEST_ID}.summaryLook`}>
              <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold text-text">{look.text}</span>
                <span className="text-small text-text-muted">{look.detail}</span>
              </span>
            </li>
          ))}
          {more > 0 ? (
            <li className="pl-6 text-body text-text-muted">
              {t('auth.assistant.summary.more', { count: more })}
            </li>
          ) : null}
        </ul>
      )}
      <Button
        variant="text"
        edge="start"
        icon={ClipboardCheck}
        label={t('auth.assistant.summary.openCard')}
        onClick={() => onOpen(day)}
        className="self-start"
        data-testid={`${TEST_ID}.summaryOpen`}
      />
    </section>
  );
}
