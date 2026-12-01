// Beranda on the PC (docs/ai.md, "Saved charts"): the first page for an owner or Manajer, holding
// the charts they kept from Tanya AI, each counted again on the server as it opens. Online only: no
// figure is kept on the PC, so with no connection the page says so and offers to try again.
import { chartsFailure, type AssistantControls } from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import type { SavedChart } from '@bolusi/device/models/assistant/charts';
import { t } from '@bolusi/i18n';
import { useSavedCharts } from '@bolusi/modules/screen-kit';
import { Banner, Button, ConfirmDialog, PageHeader, Skeleton, StatePanel } from '@bolusi/ui-web';
import { ChartColumn, CircleAlert, MessageCircleQuestion, WifiOff } from 'lucide-react';
import { useState } from 'react';

import { FigureCard } from './FigureCard.js';

const TEST_ID = 'desktop.beranda';

export function BerandaPage({
  controls,
  onAsk,
}: {
  readonly controls: AssistantControls;
  /** Opens Tanya AI, where charts are made. */
  readonly onAsk: () => void;
}): React.JSX.Element {
  const charts = useSavedCharts<SavedChart, ChartsFailure>(controls.charts, controls.removeChart);
  const [removing, setRemoving] = useState<SavedChart | null>(null);
  const failure = chartsFailure(charts.state) ?? charts.removeFailed;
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
              message={t(`auth.charts.failure.${failure}`)}
              action={
                <Button
                  variant="text"
                  label={t('auth.charts.retry')}
                  onClick={charts.reload}
                  data-testid={`${TEST_ID}.retry`}
                />
              }
            />
          )}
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
