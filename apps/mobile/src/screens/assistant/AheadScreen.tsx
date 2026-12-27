/**
 * Perkiraan uang on the phone (docs/ai.md, "Perkiraan uang"): Beranda's section for whoever keeps the
 * books. One headline says whether the money will be enough, over the 30 days drawn; then what the
 * owner can do about it, what must be paid, the money there is now and a usual week, and the
 * settings. Counted on the server as it opens and never kept on the device: with no connection the
 * screen says so and offers to try again.
 */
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
import { formatMoney, formatNumber, formatTime, t } from '@bolusi/i18n';
import {
  PAYDAY_CHOICES,
  useAhead,
  useAheadForm,
  useKeepFresh,
  type AheadForm,
  type PageLive,
} from '@bolusi/modules/screen-kit';
import { appFront } from '@bolusi/modules/screen-kit/screens/front';
import {
  AmountRow,
  AppShell,
  Banner,
  Button,
  Chip,
  Icon,
  LoadingState,
  Rows,
  Section,
  SegmentedControl,
  Sheet,
  Text,
  TextButton,
  TextInput,
  TrendChart,
  color,
  numeric,
  radius,
  size,
  space,
  type,
  type IconName,
} from '@bolusi/ui';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useStoreChoice } from './store-choice.js';

export interface AheadScreenProps {
  readonly controls: OverviewControls;
  /** What tells the open page to count again (keep-fresh.tsx). */
  readonly live: PageLive;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** Beranda's sections (`BerandaSections`), first on the page. */
  readonly sections: ReactNode;
  /** Opens the list a step is worked off in. */
  readonly onOpen: (place: AheadPlace) => void;
}

const TONE: Readonly<
  Record<AheadTone, { readonly icon: IconName; readonly fg: string; readonly bg: string }>
> = {
  short: { icon: 'warning', fg: color.onDangerBg, bg: color.dangerBg },
  enough: { icon: 'success', fg: color.onSuccessBg, bg: color.successBg },
  early: { icon: 'clock', fg: color.textMuted, bg: color.surfaceAlt },
};

const STEP_ICON: Readonly<Record<AheadStepModel['kind'], IconName>> = {
  pickup: 'handPhone',
  owing: 'customer',
  bill: 'bill',
  owner: 'money',
  stock: 'buy',
  idle: 'parts',
};

export function AheadScreen({
  controls,
  live,
  syncChip,
  avatar,
  sections,
  onOpen,
}: AheadScreenProps): React.JSX.Element {
  const ahead = useAhead<AheadModel, ChartsFailure>(controls.ahead);
  const { shown, failed, stores, state } = ahead;
  useKeepFresh(live, appFront, { failure: failed, refresh: ahead.refresh, changed: ahead.refresh });
  const form = useAheadForm(controls.aheadSettings, shown?.settings.current ?? null, ahead.reload);
  // When the figures shown were counted; not while others are asked for.
  const at = state.kind === 'loading' ? null : state.at;
  const steps =
    shown === null || shown.steps.length === 0 ? null : (
      <Section title={t('auth.ahead.steps')} testID="ahead-steps">
        <Rows>
          {shown.steps.map((step) => (
            <Step key={step.kind} step={step} onOpen={onOpen} />
          ))}
        </Rows>
      </Section>
    );
  const chart =
    shown === null || shown.chart === null ? null : (
      <View style={[styles.card, styles.chart]}>
        <TrendChart
          points={shown.chart.points}
          kind={shown.chart.kind}
          formatTick={axisTick(shown.chart.whole)}
          legend={shown.chart.legend}
          resting={shown.chart.resting}
          accessibilityLabel={`${shown.chart.label}. ${shown.headline.title}`}
          testID="ahead-chart"
        />
        <Text style={styles.note}>
          {[
            shown.chart.note,
            at !== null
              ? t('auth.overview.updated', { time: formatTime(at) }).replace(' ', '\u00a0')
              : '',
          ]
            .filter((part) => part !== '')
            .join(' ')}
        </Text>
      </View>
    );
  const storeChoice = useStoreChoice({
    ...ahead,
    stores,
    allLabel: t('auth.ahead.allStores'),
    testID: 'ahead',
  });
  return (
    <AppShell
      scrollable
      title={t('auth.charts.title')}
      syncChip={syncChip}
      avatar={avatar}
      banner={
        failed === null ? undefined : (
          <Banner
            variant={failed === 'offline' ? 'warning' : 'danger'}
            message={t(`auth.ahead.failure.${failed}`)}
            actionLabel={t('auth.charts.retry')}
            onAction={ahead.reload}
            testID="ahead-failure"
          />
        )
      }
      overlay={
        form.open && shown !== null ? (
          <SettingsSheet form={form} suggested={shown.settings.suggested} />
        ) : (
          storeChoice.sheet
        )
      }
      testID="ahead-screen"
    >
      <View style={styles.page}>
        {sections}
        {storeChoice.control}
        {form.notice === null ? null : (
          <Banner variant="info" message={form.notice} testID="ahead-notice" />
        )}
        {shown === null ? (
          state.kind === 'loading' ? (
            <LoadingState variant="skeleton" testID="ahead-loading" />
          ) : null
        ) : (
          <View style={state.kind === 'loading' && styles.stale}>
            <View style={styles.card} testID="ahead-headline">
              <Headline headline={shown.headline} />
            </View>
            {shown.headline.tone === 'short' ? steps : null}
            {chart}
            {shown.headline.tone === 'short' ? null : steps}
            <Coming coming={shown.coming} />
            <Section title={t('auth.ahead.now')} testID="ahead-now">
              <Rows>
                <AmountRow
                  label={t('auth.ahead.drawers')}
                  value={shown.now.drawers}
                  testID="ahead-now-drawers"
                />
                <AmountRow
                  label={t('auth.ahead.accounts')}
                  value={shown.now.accounts}
                  testID="ahead-now-accounts"
                />
                <AmountRow
                  label={t('auth.ahead.nowTotal')}
                  value={shown.now.total}
                  strong
                  testID="ahead-now-total"
                />
              </Rows>
              {shown.now.unset === null ? null : (
                <Banner variant="warning" message={shown.now.unset} testID="ahead-unset" />
              )}
              {shown.owing === null ? null : <Text style={styles.note}>{shown.owing}</Text>}
            </Section>
            {shown.week === null ? null : (
              <Section title={t('auth.ahead.week')} testID="ahead-week">
                <Rows>
                  {shown.week.rows.map((row) => (
                    <AmountRow
                      key={row.key}
                      label={row.label}
                      value={row.amount}
                      signed
                      testID={`ahead-week-${row.key}`}
                    />
                  ))}
                </Rows>
                <Text style={styles.note}>{shown.week.hint}</Text>
              </Section>
            )}
            <Section
              title={t('auth.ahead.settings.title')}
              action={
                shown.settings.canChange ? (
                  <TextButton
                    label={t('auth.ahead.settings.change')}
                    onPress={form.edit}
                    testID="ahead-settings-change"
                  />
                ) : undefined
              }
              testID="ahead-settings"
            >
              <Rows>
                <AmountRow
                  label={t('auth.ahead.settings.payday')}
                  value={shown.settings.payday}
                  testID="ahead-settings-payday"
                />
                <AmountRow
                  label={t('auth.ahead.settings.safe')}
                  detail={shown.settings.note ?? undefined}
                  value={shown.settings.safe}
                  testID="ahead-settings-safe"
                />
              </Rows>
            </Section>
          </View>
        )}
      </View>
    </AppShell>
  );
}

/** Whether the money will be enough, said first and alone. */
function Headline({ headline }: { readonly headline: AheadHeadline }): React.JSX.Element {
  const tone = TONE[headline.tone];
  return (
    <View style={styles.headline}>
      <View style={styles.headlineTop}>
        <View style={[styles.badge, { backgroundColor: tone.bg }]}>
          <Icon name={tone.icon} size={size.iconInline} color={tone.fg} />
        </View>
        <Text style={styles.headlineTitle} accessibilityRole="header">
          {headline.title}
        </Text>
      </View>
      {headline.details.map((detail) => (
        <Text key={detail} style={styles.detail}>
          {detail}
        </Text>
      ))}
    </View>
  );
}

function Step({
  step,
  onOpen,
}: {
  readonly step: AheadStepModel;
  readonly onOpen: (place: AheadPlace) => void;
}): React.JSX.Element {
  const { open } = step;
  return (
    <View style={styles.step} testID={`ahead-step-${step.kind}`}>
      <View style={[styles.badge, { backgroundColor: color.surfaceAlt }]}>
        <Icon name={STEP_ICON[step.kind]} size={size.iconInline} color={color.primary} />
      </View>
      <View style={styles.stepText}>
        <Text style={styles.stepTitle}>{step.title}</Text>
        <Text style={styles.stepAmount}>{formatMoney(step.amount)}</Text>
        <Text style={styles.stepDetail}>{step.detail}</Text>
        {step.closes === null ? null : (
          <View style={styles.closes}>
            <Chip label={step.closes} icon="check" tone="success" />
          </View>
        )}
        {open === null ? null : (
          <TextButton
            label={open.label}
            onPress={() => onOpen(open.place)}
            edge="start"
            testID={`ahead-step-${step.kind}-open`}
          />
        )}
      </View>
    </View>
  );
}

/** What must be paid, in the order it falls due: the first few, then all of it. */
function Coming({ coming }: { readonly coming: AheadModel['coming'] }): React.JSX.Element {
  const [all, setAll] = useState(false);
  const more = coming.lines.length > AHEAD_COMING_SHOWN;
  const lines = all || !more ? coming.lines : coming.lines.slice(0, AHEAD_COMING_SHOWN);
  return (
    <Section title={t('auth.ahead.coming')} testID="ahead-coming">
      {coming.lines.length === 0 ? (
        <Text style={styles.detail}>{t('auth.ahead.comingNone')}</Text>
      ) : (
        <>
          <Rows>
            <AmountRow
              label={t('auth.ahead.comingTotal')}
              value={coming.total}
              strong
              testID="ahead-coming-total"
            />
            {lines.map((line) => (
              <AmountRow
                key={line.key}
                label={line.label}
                detail={line.detail ?? undefined}
                detailTone={line.late ? 'danger' : 'muted'}
                value={line.amount}
                testID="ahead-coming-line"
              />
            ))}
          </Rows>
          {more ? (
            <TextButton
              label={
                all
                  ? t('auth.ahead.showLess')
                  : t('auth.ahead.showAll', { count: coming.lines.length })
              }
              onPress={() => setAll((now) => !now)}
              edge="start"
              testID="ahead-coming-all"
            />
          ) : null}
        </>
      )}
    </Section>
  );
}

function SettingsSheet({
  form,
  suggested,
}: {
  readonly form: AheadForm;
  readonly suggested: number | null;
}): React.JSX.Element {
  return (
    <Sheet
      title={t('auth.ahead.settings.title')}
      closeLabel={t('core.action.close')}
      onClose={form.close}
      footer={
        <Button
          label={t('auth.ahead.settings.save')}
          variant="primary"
          busy={form.busy}
          onPress={form.save}
          fill
          testID="ahead-form-save"
        />
      }
      testID="ahead-form"
    >
      <View style={styles.form}>
        <View style={styles.field}>
          <Text style={styles.fieldTitle}>{t('auth.ahead.settings.payday')}</Text>
          <SegmentedControl
            options={PAYDAY_CHOICES.map((choice) => ({
              value: choice,
              label: t(`auth.ahead.settings.${choice}`),
            }))}
            value={form.payday}
            onChange={form.setPayday}
            layout="fill"
            testID="ahead-form-payday"
          />
          {form.payday === 'other' ? (
            <View style={styles.otherDay}>
              <TextInput
                label={t('auth.ahead.settings.otherDay')}
                value={form.day}
                onChangeText={form.setDay}
                placeholder={t('auth.ahead.settings.dayExample')}
                keyboardType="number-pad"
                maxLength={2}
                errorMessage={form.dayError ?? undefined}
                testID="ahead-form-day"
              />
            </View>
          ) : null}
          <Text style={styles.note}>{t('auth.ahead.settings.slip')}</Text>
        </View>
        <View>
          <TextInput
            label={t('auth.ahead.settings.safe')}
            value={form.safe === null ? '' : formatNumber(form.safe)}
            onChangeText={form.typeSafe}
            keyboardType="number-pad"
            selectTextOnFocus
            prefix={t('auth.ahead.settings.currency')}
            testID="ahead-form-safe"
          />
          <Text style={styles.note}>{t('auth.ahead.settings.safeHint')}</Text>
          {suggested === null || form.safe === suggested ? null : (
            <>
              <TextButton
                label={t('auth.ahead.settings.suggest', { amount: formatMoney(suggested) })}
                onPress={() => form.setSafe(suggested)}
                edge="start"
                testID="ahead-form-suggest"
              />
              <Text style={styles.suggestHint}>{t('auth.ahead.settings.suggestHint')}</Text>
            </>
          )}
        </View>
        {form.error === null ? null : <Banner variant="danger" message={form.error} />}
      </View>
    </Sheet>
  );
}

/** Ringkasan's card: the headline and the way into the page; nothing while there is nothing to say. */
export function AheadCard({
  headline,
  onOpen,
}: {
  readonly headline: AheadHeadline;
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.card} testID="beranda-ahead">
      <Headline headline={{ ...headline, details: [headline.brief] }} />
      <TextButton
        label={t('auth.ahead.card.open')}
        onPress={onOpen}
        edge="start"
        testID="beranda-ahead-open"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // A readable column on a tablet; the phone fills it.
  page: { paddingTop: space.md, gap: space.md, width: '100%', maxWidth: 720, alignSelf: 'center' },
  // The last figures stay, quieter, until the new ones arrive.
  stale: { opacity: 0.5 },
  card: {
    padding: space.md,
    gap: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  chart: { marginTop: space.xl },
  headline: { gap: space.xs },
  headlineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.xs,
  },
  headlineTitle: { ...type.heading, color: color.text, flex: 1 },
  badge: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detail: { ...type.body, color: color.text },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
  step: { flexDirection: 'row', gap: space.md, paddingVertical: space.md },
  stepText: { flex: 1, gap: space.xs },
  stepTitle: { ...type.bodyBold, color: color.text },
  stepAmount: { ...type.body, ...numeric, color: color.text },
  stepDetail: { ...type.bodySm, color: color.textMuted },
  closes: { flexDirection: 'row', marginTop: space.xs },
  form: { gap: space.xl },
  field: { gap: space.sm },
  otherDay: { marginTop: space.sm },
  fieldTitle: { ...type.caption, color: color.textMuted },
  suggestHint: { ...type.caption, color: color.textMuted, marginBottom: space.md },
});
