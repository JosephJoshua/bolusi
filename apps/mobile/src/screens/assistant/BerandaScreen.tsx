/**
 * Beranda (docs/ai.md, "Saved charts"): the first place for an owner or Manajer, holding the charts
 * they kept from Tanya AI, each counted again on the server as it opens. ONLINE ONLY: no figure is
 * kept on the phone, so with no connection the screen says so and offers to try again.
 */
import { chartsFailure, type AssistantControls } from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import type { SavedChart } from '@bolusi/device/models/assistant/charts';
import { t } from '@bolusi/i18n';
import { useSavedCharts } from '@bolusi/modules/screen-kit';
import {
  AppShell,
  Banner,
  Button,
  ConfirmSheet,
  EmptyState,
  LoadingState,
  Text,
  TextButton,
  color,
  radius,
  space,
  type,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { FigureCard } from './FigureCard.js';

export interface BerandaScreenProps {
  readonly controls: AssistantControls;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** Opens Tanya AI, where charts are made. */
  readonly onAsk: () => void;
}

export function BerandaScreen({
  controls,
  syncChip,
  avatar,
  onAsk,
}: BerandaScreenProps): React.JSX.Element {
  const charts = useSavedCharts<SavedChart, ChartsFailure>(controls.charts, controls.removeChart);
  const [removing, setRemoving] = useState<SavedChart | null>(null);
  const failure = chartsFailure(charts.state) ?? charts.removeFailed;
  return (
    <AppShell
      scrollable
      title={t('auth.charts.title')}
      syncChip={syncChip}
      avatar={avatar}
      banner={
        failure === null ? undefined : (
          <Banner
            variant={failure === 'offline' ? 'warning' : 'danger'}
            message={t(`auth.charts.failure.${failure}`)}
            actionLabel={t('auth.charts.retry')}
            onAction={charts.reload}
            testID="beranda-failure"
          />
        )
      }
      bottomAction={
        <Button label={t('auth.assistant.title')} onPress={onAsk} testID="beranda-ask" />
      }
      overlay={
        removing === null ? null : (
          <ConfirmSheet
            title={t('auth.charts.removeTitle')}
            message={t('auth.charts.removeBody', { title: removing.title })}
            confirmLabel={t('auth.charts.remove')}
            tone="destructive"
            onConfirm={() => {
              charts.remove(removing.id);
              setRemoving(null);
            }}
            cancelLabel={t('core.action.cancel')}
            onCancel={() => setRemoving(null)}
            testID="beranda-remove-confirm"
          />
        )
      }
      testID="beranda-screen"
    >
      <View style={styles.page}>
        {charts.state.kind === 'loading' ? (
          <LoadingState variant="skeleton" testID="beranda-loading" />
        ) : 'charts' in charts.state ? (
          charts.state.charts.length === 0 ? (
            <EmptyState
              title={t('auth.charts.empty')}
              hint={t('auth.charts.emptyBody')}
              testID="beranda-empty"
            />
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
      <Text style={styles.period}>{chart.period ?? ''}</Text>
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

const styles = StyleSheet.create({
  // A readable column on a tablet; the phone fills it.
  page: { paddingTop: space.md, gap: space.lg, width: '100%', maxWidth: 720, alignSelf: 'center' },
  chartFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  period: { ...type.bodySm, color: color.textMuted, flex: 1 },
  gone: {
    padding: space.md,
    gap: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
  },
  goneTitle: { ...type.bodyBold, color: color.text },
  goneBody: { ...type.bodySm, color: color.textMuted },
});
