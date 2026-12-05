// Beranda on the PC (docs/ai.md, "Beranda"): the first page for an owner or Manajer. A period and a
// store switch over the built-in cards, each said against the period before, then the charts they
// kept from Tanya AI. Every figure is counted on the server as it opens. Online only: no figure is
// kept on the PC, so with no connection the page says so and offers to try again.
import { chartsFailure, type AssistantControls } from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import type { SavedChart } from '@bolusi/device/models/assistant/charts';
import type { OverviewModel, OverviewPlace } from '@bolusi/device/models/assistant/overview';
import { formatTime, t } from '@bolusi/i18n';
import { useOverview, useSavedCharts } from '@bolusi/modules/screen-kit';
import { OVERVIEW_PERIODS, type OverviewPeriod } from '@bolusi/schemas';
import {
  Banner,
  Button,
  ConfirmDialog,
  PageHeader,
  Segmented,
  Skeleton,
  StatePanel,
} from '@bolusi/ui-web';
import { ChartColumn, CircleAlert, MessageCircleQuestion, WifiOff } from 'lucide-react';
import { clsx } from 'clsx';
import { useEffect, useState } from 'react';

import { FigureCard } from './FigureCard.js';

const TEST_ID = 'desktop.beranda';

export function BerandaPage({
  controls,
  onAsk,
  onOpen,
}: {
  readonly controls: AssistantControls;
  /** Opens Tanya AI, where charts are made. */
  readonly onAsk: () => void;
  /** Opens the list a card of this PC's store comes from. */
  readonly onOpen: (place: OverviewPlace) => void;
}): React.JSX.Element {
  const charts = useSavedCharts<SavedChart, ChartsFailure>(controls.charts, controls.removeChart);
  const overview = useOverview<OverviewModel, OverviewPeriod, ChartsFailure>(
    controls.overview,
    'today',
  );
  const [removing, setRemoving] = useState<SavedChart | null>(null);
  // The store switch offers what the cards for every store covered, kept while one store is shown.
  const [stores, setStores] = useState<OverviewModel['stores']>([]);
  useEffect(() => {
    if (overview.storeId === null && overview.state.kind === 'listed') {
      setStores(overview.state.overview.stores);
    }
  }, [overview.state, overview.storeId]);
  const shown = 'overview' in overview.state ? overview.state.overview : overview.state.last;
  const overviewFailed =
    overview.state.kind === 'listed' || overview.state.kind === 'loading'
      ? null
      : overview.state.kind;
  const failure = overviewFailed ?? chartsFailure(charts.state) ?? charts.removeFailed;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader
        title={t('auth.charts.title')}
        actions={
          <Button
            variant="primary"
            icon={MessageCircleQuestion}
            label={t('auth.assistant.title')}
            onClick={onAsk}
            data-testid={`${TEST_ID}.ask`}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="flex flex-col gap-4">
          {failure === null ? null : (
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
                    overview.reload();
                    charts.reload();
                  }}
                  data-testid={`${TEST_ID}.retry`}
                />
              }
            />
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              options={OVERVIEW_PERIODS.map((period) => ({
                value: period,
                label: t(`auth.overview.period.${period}`),
              }))}
              value={overview.period}
              onChange={overview.setPeriod}
              label={t('auth.overview.periodLabel')}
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
                testId={`${TEST_ID}.store`}
              />
            ) : null}
            {overview.state.kind === 'listed' ? (
              <p className="ml-auto text-small text-text-muted" data-testid={`${TEST_ID}.updated`}>
                {t('auth.overview.updated', { time: formatTime(overview.state.at) })}
              </p>
            ) : null}
          </div>
          {shown === null ? (
            overview.state.kind === 'loading' ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] gap-4">
                <Skeleton className="h-40" />
                <Skeleton className="h-40" />
                <Skeleton className="h-40" />
              </div>
            ) : null
          ) : shown.cards.length === 0 ? (
            <StatePanel
              icon={ChartColumn}
              title={t('auth.overview.empty')}
              testId={`${TEST_ID}.cardsEmpty`}
            />
          ) : (
            <div
              className={clsx(
                'grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))] items-stretch gap-4 transition-opacity',
                // The cards of the last switch stay, quieter, until the new ones arrive.
                overview.state.kind === 'loading' && 'opacity-50',
              )}
              data-testid={`${TEST_ID}.cards`}
            >
              {shown.cards.map((card) => (
                <FigureCard
                  key={card.id}
                  figure={card.figure}
                  comparison={card.comparison}
                  aside={card.aside}
                  legend={card.legend}
                  testId={`${TEST_ID}.card.${card.id}`}
                  footer={
                    card.place === null ? null : (
                      <div className="mt-auto pt-1">
                        <Button
                          variant="text"
                          label={t(`auth.overview.open.${card.place}`)}
                          onClick={() => {
                            if (card.place !== null) onOpen(card.place);
                          }}
                          data-testid={`${TEST_ID}.card.${card.id}.open`}
                        />
                      </div>
                    )
                  }
                />
              ))}
            </div>
          )}
          <h2 className="mt-2 text-heading font-semibold text-text">
            {t('auth.overview.savedCharts')}
          </h2>
          {charts.state.kind === 'loading' ? (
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
      </div>
      <ConfirmDialog
        open={removing !== null}
        title={t('auth.charts.removeTitle')}
        message={t('auth.charts.removeBody', { title: removing?.title ?? '' })}
        confirmLabel={t('auth.charts.remove')}
        cancelLabel={t('core.action.cancel')}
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
 * A saved chart, counted now; under it, its period and "Hapus". One no longer readable says so under
 * its name.
 */
function Chart({
  chart,
  onRemove,
}: {
  readonly chart: SavedChart;
  readonly onRemove: () => void;
}): React.JSX.Element {
  const footer = (
    <div className="mt-2 flex items-center gap-3 border-t border-border pt-2">
      <p className="min-w-0 flex-1 text-small text-text-muted">{chart.period ?? ''}</p>
      <Button
        variant="dangerText"
        label={t('auth.charts.remove')}
        onClick={onRemove}
        data-testid={`${TEST_ID}.remove`}
      />
    </div>
  );
  return chart.figure === null ? (
    <div
      className="flex flex-col gap-1 rounded-md border border-border bg-surface p-4"
      data-testid={`${TEST_ID}.chart`}
    >
      <p className="text-body font-semibold text-text">{chart.title}</p>
      <p className="text-small text-text-muted">{t('auth.charts.gone')}</p>
      {footer}
    </div>
  ) : (
    <FigureCard figure={chart.figure} footer={footer} testId={`${TEST_ID}.chart`} />
  );
}
