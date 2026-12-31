/**
 * Beranda (docs/ai.md, "Beranda"): the first place for an owner or Manajer. The latest evening
 * summary's points to look at, then a period and a store
 * switch over the built-in cards (money in, servisan, cash, costs, parts, supplier debts), each said
 * against the period before, then the charts they kept from Tanya AI. With Tanya AI off for this
 * person only the cards show. Every figure is counted on
 * the server as it opens and again while it stays open. ONLINE ONLY: no figure is kept on the phone, so with no connection the
 * screen says so and offers to try again.
 */
import {
  chartsFailure,
  NO_AI_PARTS,
  type AssistantControls,
  type LatestSummary,
  type OverviewControls,
} from '@bolusi/device/bootstrap/assistant';
import {
  openedFigure,
  type OpenedFigure,
  type OverviewCardModel,
  type OverviewModel,
  type OverviewPlace,
  type UnpricedParts,
} from '@bolusi/device/models/assistant/overview';
import type { RecordsModel } from '@bolusi/device/models/reports/model';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import type { SavedChart } from '@bolusi/device/models/assistant/charts';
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
  useScrollLeftAs,
  type StoreSwitch,
  type VisitStore,
} from '@bolusi/modules/screen-kit';
import type { MissedRepairControls } from '@bolusi/modules/repair';
import { MissedRepairsCard, useMissedHeadline } from '@bolusi/modules/repair/screens/missed-card';
import { appFront } from '@bolusi/modules/screen-kit/screens/front';
import { OVERVIEW_PERIODS, type OverviewFigure, type OverviewPeriod } from '@bolusi/schemas';
import {
  AppShell,
  Banner,
  Button,
  ConfirmSheet,
  EmptyState,
  Icon,
  InlineAction,
  LoadingState,
  SegmentedControl,
  Text,
  TextButton,
  color,
  radius,
  size,
  space,
  type,
} from '@bolusi/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AheadCard } from './AheadScreen.js';
import { FigureCard } from './FigureCard.js';
import { RecordsSheet } from './RecordsSheet.js';
import { useStoreChoice } from './store-choice.js';

export interface BerandaScreenProps {
  readonly controls: OverviewControls;
  /** What tells the open page to count again (keep-fresh.tsx). */
  readonly live: PageLive;
  /** Tanya AI's parts (Ask, evening summary, saved charts), absent when it is off for this person. */
  readonly assistant?: AssistantControls | undefined;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** Opens Tanya AI, where charts are made. */
  readonly onAsk: () => void;
  /**
   * Opens the list a card comes from, or the part it names; another store's Kas opens as a visit to
   * that store (`store`).
   */
  readonly onOpen: (place: OverviewPlace, partId: string | null, store: VisitStore | null) => void;
  /** Another store being opened from a card, or why it did not open. */
  readonly visit?: Pick<StoreSwitch, 'opening' | 'problem' | 'dismiss'> | undefined;
  /** Opens a store day's evening summary in Tanya AI. */
  readonly onOpenSummary: (day: string) => void;
  /** Beranda's sections (Ringkasan, Laporan), first on the page. */
  readonly sections?: ReactNode;
  /** Opens Perkiraan uang; absent for someone who may not read it, whose page has no card of it. */
  readonly onOpenAhead?: (() => void) | undefined;
  /** "Servisan tanpa nota" and the way into it, for the main owner only. */
  readonly missedRepairs?:
    { readonly controls: MissedRepairControls; readonly onOpen: () => void } | undefined;
  /** Opens Laporan on Laba rugi; absent for someone who may not read it. */
  readonly onOpenProfit?: (() => void) | undefined;
}

/** How many points to look at the card shows before "N lagi". */
const SUMMARY_LOOKS = 3;

export function BerandaScreen({
  controls,
  live,
  assistant,
  syncChip,
  avatar,
  onAsk,
  onOpen,
  onOpenSummary,
  sections,
  visit,
  onOpenAhead,
  missedRepairs,
  onOpenProfit,
}: BerandaScreenProps): React.JSX.Element {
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
  const figures = useFigureRecords<OpenedFigure, OverviewPeriod, RecordsModel, ChartsFailure>(
    controls.overviewRecords,
    overview.period,
    overview.storeId,
  );
  const pageScroll = useScrollLeftAs('overview.scroll');
  const [removing, setRemoving] = useState<SavedChart | null>(null);
  // The store switch offers what the cards for every store covered, kept while one store is shown.
  const [stores, setStores] = useLeftAs<OverviewModel['stores']>('overview.stores', []);
  useEffect(() => {
    if (overview.storeId === null && overview.state.kind === 'listed') {
      setStores(overview.state.overview.stores);
    }
  }, [overview.state, overview.storeId, setStores]);
  const storeChoice = useStoreChoice({ ...overview, stores, testID: 'beranda' });
  const shown = 'overview' in overview.state ? overview.state.overview : overview.state.last;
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
  const overviewFailed =
    overview.state.kind === 'listed' || overview.state.kind === 'loading'
      ? null
      : overview.state.kind;
  const readFailure = overviewFailed ?? chartsFailure(charts.state);
  const failure = readFailure ?? charts.removeFailed;
  useKeepFresh(live, appFront, {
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
  return (
    <AppShell
      scrollable
      pageScroll={pageScroll}
      title={t('auth.charts.title')}
      syncChip={syncChip}
      avatar={avatar}
      banner={
        visit?.problem != null ? (
          <Banner
            variant={visit.problem === 'offline' ? 'warning' : 'danger'}
            message={t(visit.problem === 'offline' ? 'core.stores.offline' : 'core.stores.failed')}
            actionLabel={t('core.action.close')}
            onAction={visit.dismiss}
            testID="beranda-visit-problem"
          />
        ) : visit?.opening != null ? (
          <Banner
            variant="info"
            message={t('core.stores.opening')}
            testID="beranda-visit-opening"
          />
        ) : failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={
              overviewFailed === null
                ? t(`auth.charts.failure.${failure}`)
                : t(`auth.overview.failure.${overviewFailed}`)
            }
            actionLabel={t('auth.charts.retry')}
            onAction={() => {
              summary.reload();
              ahead.reload();
              missed.reload();
              overview.reload();
              charts.reload();
            }}
            testID="beranda-failure"
          />
        )
      }
      bottomAction={
        assistant === undefined ? undefined : (
          <Button label={t('auth.assistant.title')} onPress={onAsk} testID="beranda-ask" />
        )
      }
      overlay={
        figures.records.figure !== null ? (
          <RecordsSheet
            title={figures.records.figure.title}
            about={figures.records.figure.about}
            records={figures.records}
            onLeave={figures.leave}
            testID="beranda-records"
          />
        ) : removing === null ? (
          storeChoice.sheet
        ) : (
          <ConfirmSheet
            title={t('auth.charts.removeTitle')}
            message={t('auth.charts.removeBody', { title: removing.title })}
            confirmLabel={t('auth.charts.remove')}
            tone="destructive"
            onConfirm={() => {
              charts.remove(removing.id);
              setRemoving(null);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setRemoving(null)}
            testID="beranda-remove-confirm"
          />
        )
      }
      testID="beranda-screen"
    >
      <View style={styles.page}>
        {sections}
        {'summary' in summary.state && !summary.state.summary.blank ? (
          <SummaryCard latest={summary.state} onOpen={onOpenSummary} />
        ) : null}
        {missed.lines.length === 0 || missedRepairs === undefined ? null : (
          <MissedRepairsCard lines={missed.lines} onOpen={missedRepairs.onOpen} />
        )}
        {ahead.headline === null || onOpenAhead === undefined ? null : (
          <AheadCard headline={ahead.headline} onOpen={onOpenAhead} />
        )}
        <SegmentedControl
          options={OVERVIEW_PERIODS.map((period) => ({
            value: period,
            label: t(`auth.overview.period.${period}`),
          }))}
          value={overview.period}
          onChange={overview.setPeriod}
          layout="scroll"
          size="compact"
          testID="beranda-period"
        />
        {storeChoice.control}
        {shown === null || shown.cards.length === 0 ? null : (
          <Text style={styles.period} testID="beranda-days">
            {shown.period}
          </Text>
        )}
        {/* Before the figures it is missing from. */}
        {shown?.behind.map((line) => (
          <View key={line} style={styles.behind}>
            <View style={styles.behindIcon}>
              <Icon name="warning" size={size.iconChip} color={color.warning} />
            </View>
            <Text style={styles.behindText} testID="beranda-behind">
              {line}
            </Text>
          </View>
        ))}
        {shown === null ? (
          overview.state.kind === 'loading' ? (
            <LoadingState variant="skeleton" testID="beranda-loading" />
          ) : (
            // In the cards' place, so a saved chart's figure is not read as the period's.
            <View style={styles.noFigures} testID="beranda-no-figures">
              <Text style={styles.noFiguresText}>{t(`auth.overview.none.${overview.period}`)}</Text>
            </View>
          )
        ) : shown.cards.length === 0 ? (
          <EmptyState title={t('auth.overview.empty')} testID="beranda-cards-empty" />
        ) : (
          <View
            style={[styles.cards, overview.state.kind === 'loading' && styles.stale]}
            testID="beranda-cards"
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
                      disabled={visit?.opening != null}
                      onOpen={(partId) => onOpen('price', partId, null)}
                    />
                  )
                }
                footer={
                  card.place === null || card.openLabel === null ? null : (
                    <TextButton
                      label={card.openLabel}
                      onPress={() => {
                        if (card.place !== null) onOpen(card.place, null, card.store);
                      }}
                      disabled={visit?.opening != null}
                      edge="start"
                      testID={`beranda-open-${card.id}`}
                    />
                  )
                }
              />
            ))}
          </View>
        )}
        {overview.state.kind !== 'loading' && overview.state.at !== null ? (
          <Text style={styles.updated} testID="beranda-updated">
            {t('auth.overview.updated', { time: formatTime(overview.state.at) })}
          </Text>
        ) : null}
        {/* No heading over nothing: when the charts could not be read, the banner says why. */}
        {assistant === undefined ||
        (charts.state.kind !== 'loading' && !('charts' in charts.state)) ? null : (
          <Text style={styles.heading} accessibilityRole="header">
            {t('auth.overview.savedCharts')}
          </Text>
        )}
        {assistant === undefined ? null : charts.state.kind === 'loading' ? (
          <LoadingState variant="skeleton" testID="beranda-charts-loading" />
        ) : 'charts' in charts.state ? (
          charts.state.charts.length === 0 ? (
            <Text style={styles.chartsEmpty} testID="beranda-empty">
              {t('auth.charts.emptyBody')}
            </Text>
          ) : (
            charts.state.charts.map((chart) => (
              <Chart key={chart.id} chart={chart} onRemove={() => setRemoving(chart)} />
            ))
          )
        ) : null}
      </View>
    </AppShell>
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
    <View style={styles.summary} testID="beranda-summary">
      <Text style={styles.summaryTitle} accessibilityRole="header">
        {title}
      </Text>
      {week === null ? null : (
        <View style={styles.summaryLook} testID="beranda-summary-week">
          <View style={styles.summaryLookIcon}>
            <Icon name="aiFinding" size={size.iconChip} color={color.primary} />
          </View>
          <View style={styles.summaryLookText}>
            <Text style={styles.summaryLookValue}>{week.text}</Text>
            <Text style={styles.summaryStore}>{week.detail}</Text>
          </View>
        </View>
      )}
      {shown.length === 0 && week === null ? (
        <Text style={styles.summaryNothing}>{t('auth.assistant.summary.nothing')}</Text>
      ) : (
        shown.map((look) => (
          <View key={look.key} style={styles.summaryLook} testID="beranda-summary-look">
            <View style={styles.summaryLookIcon}>
              <Icon name="warning" size={size.iconChip} color={color.warning} />
            </View>
            <View style={styles.summaryLookText}>
              <Text style={styles.summaryLookValue}>{look.text}</Text>
              <Text style={styles.summaryStore}>{look.detail}</Text>
            </View>
          </View>
        ))
      )}
      {/* "N lagi" and the way in share the last row. */}
      <InlineAction
        action={
          <TextButton
            label={t('auth.assistant.summary.openCard')}
            onPress={() => onOpen(day)}
            edge="end"
            testID="beranda-summary-open"
          />
        }
      >
        {more > 0 ? (
          <Text style={styles.summaryNothing}>
            {t('auth.assistant.summary.more', { count: more })}
          </Text>
        ) : null}
      </InlineAction>
    </View>
  );
}

/**
 * A saved chart, counted now; under it, its period and "Hapus". One the person may no longer read
 * says so under its name.
 */
function Chart({
  chart,
  onRemove,
}: {
  readonly chart: SavedChart;
  readonly onRemove: () => void;
}): React.JSX.Element {
  const footer = (
    <View style={styles.chartFoot}>
      <Text style={styles.chartPeriod}>{chart.period ?? ''}</Text>
      <TextButton
        label={t('auth.charts.remove')}
        tone="danger"
        onPress={onRemove}
        edge="end"
        testID={`beranda-remove-${chart.id}`}
      />
    </View>
  );
  return chart.figure === null ? (
    <View style={styles.gone} testID={`beranda-gone-${chart.id}`}>
      <Text style={styles.goneTitle}>{chart.title}</Text>
      <Text style={styles.goneBody}>{t('auth.charts.gone')}</Text>
      {footer}
    </View>
  ) : (
    <FigureCard figure={chart.figure} footer={footer} />
  );
}

/**
 * Under Laba rugi's warning, the parts with no buy price: each opens to be priced when they are this
 * phone's store's; otherwise one sentence names them, with the store to choose when every store is shown.
 */
function Unpriced({
  unpriced: { parts, more, opens, note },
  disabled,
  onOpen,
}: {
  readonly unpriced: UnpricedParts;
  readonly disabled: boolean;
  readonly onOpen: (partId: string) => void;
}): React.JSX.Element {
  const moreText = more > 0 ? t('auth.overview.profit.more', { count: more }) : null;
  return (
    <View style={styles.unpriced} testID="beranda-unpriced">
      {opens ? (
        <>
          {parts.map((part) => (
            <InlineAction
              key={part.id}
              action={
                <TextButton
                  label={t('auth.overview.profit.price')}
                  accessibilityLabel={t('auth.overview.profit.priceOf', { part: part.name })}
                  onPress={() => onOpen(part.id)}
                  disabled={disabled}
                  edge="end"
                  testID="beranda-unpriced-part"
                />
              }
            >
              <Text style={styles.unpricedPart}>{part.name}</Text>
            </InlineAction>
          ))}
          {moreText === null ? null : <Text style={styles.unpricedText}>{moreText}</Text>}
        </>
      ) : (
        <Text style={styles.unpricedPart}>{note}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Under the warning's text, past its icon.
  // Clear of the period under it, which belongs to the figure, not the warning.
  unpriced: { paddingLeft: size.iconChip + space.xs, marginBottom: space.xs },
  unpricedPart: { ...type.bodySm, color: color.text },
  unpricedText: { ...type.bodySm, color: color.textMuted },
  // A readable column on a tablet; the phone fills it.
  page: { gap: space.md, width: '100%', maxWidth: 720, alignSelf: 'center' },
  cards: { gap: space.md },
  noFigures: {
    paddingHorizontal: space.md,
    paddingVertical: space.xl,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
  },
  noFiguresText: { ...type.bodySm, color: color.textMuted, textAlign: 'center' },
  // The cards of the last switch stay, quieter, until the new ones arrive.
  stale: { opacity: 0.5 },
  updated: { ...type.caption, color: color.textMuted },
  behind: { flexDirection: 'row', gap: space.xs },
  behindIcon: { marginTop: (type.bodySm.lineHeight - size.iconChip) / 2 },
  behindText: { ...type.bodySm, flex: 1, fontWeight: '600', color: color.warning },
  heading: { ...type.heading, color: color.text, marginTop: space.md },
  chartsEmpty: { ...type.bodySm, color: color.textMuted },
  chartFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  period: { ...type.bodySm, fontWeight: '600', color: color.text },
  chartPeriod: { ...type.bodySm, color: color.textMuted, flex: 1 },
  gone: {
    padding: space.md,
    gap: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
  },
  goneTitle: { ...type.bodyBold, color: color.text },
  summary: {
    padding: space.md,
    gap: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  summaryTitle: { ...type.bodyBold, color: color.text },
  summaryNothing: { ...type.bodySm, color: color.textMuted },
  summaryLook: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  summaryLookIcon: { marginTop: (type.bodyBold.lineHeight - size.iconChip) / 2 },
  summaryLookText: { flex: 1, gap: 2 },
  summaryLookValue: { ...type.bodyBold, color: color.text },
  summaryStore: { ...type.bodySm, color: color.textMuted },
  goneBody: { ...type.bodySm, color: color.textMuted },
});
