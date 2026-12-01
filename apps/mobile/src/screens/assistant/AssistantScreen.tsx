/**
 * "Tanya AI" (docs/ai.md): an owner or Manajer asks about the business's figures in their own words.
 * The answer the server worded sits on top; under it, each figure it was worded from, so every
 * number can be checked. ONLINE ONLY: the question is answered on the server.
 */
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
import {
  AppShell,
  Banner,
  Button,
  ActionChip,
  TextInput,
  Icon,
  Text,
  color,
  radius,
  space,
  numeric,
  size,
  touch,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export interface AssistantScreenProps {
  readonly controls: AssistantControls;
  readonly onClose: () => void;
}

export function AssistantScreen({ controls, onClose }: AssistantScreenProps): React.JSX.Element {
  const ask = useAsk<AssistantOutcome>(controls.ask, ASSISTANT_QUESTION_MAX);
  const outcome = ask.asked?.outcome ?? null;
  return (
    <AppShell
      scrollable
      title={t('auth.assistant.title')}
      titleVariant="detail"
      onBack={onClose}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="assistant-no-avatar" />}
      banner={
        outcome === null || outcome.kind === 'answered' ? undefined : (
          <Banner
            variant={outcome.kind === 'offline' ? 'warning' : 'danger'}
            message={assistantFailure(outcome.kind)}
            testID="assistant-failure"
          />
        )
      }
      bottomAction={
        <Button
          label={ask.asking === null ? t('auth.assistant.ask') : t('auth.assistant.asking')}
          onPress={ask.submit}
          busy={ask.asking !== null}
          disabled={!ask.canAsk && ask.asking === null}
          testID="assistant-ask"
        />
      }
      testID="assistant-screen"
    >
      <View style={styles.page}>
        <TextInput
          label={t('auth.assistant.field')}
          placeholder={t('auth.assistant.placeholder')}
          value={ask.question}
          onChangeText={ask.setQuestion}
          multiline="fit"
          maxLength={ASSISTANT_QUESTION_MAX}
          autoCapitalize="sentences"
          onSubmitEditing={ask.submit}
          testID="assistant-question"
        />
        {ask.asked !== null ? null : (
          <View style={styles.examples}>
            <Text style={styles.intro}>{t('auth.assistant.intro')}</Text>
            <View style={styles.chips}>
              {ASSISTANT_EXAMPLES.map((example) => (
                <ActionChip
                  key={example.id}
                  icon="search"
                  label={example.question()}
                  onPress={() => ask.setQuestion(example.question())}
                  testID={`assistant-example-${example.id}`}
                />
              ))}
            </View>
          </View>
        )}
        {ask.asked === null || outcome?.kind !== 'answered' ? null : (
          <View style={styles.result} testID="assistant-result">
            <View style={styles.answerCard}>
              <Text style={styles.answerLabel}>{t('auth.assistant.answerLabel')}</Text>
              {/* The question it answers, once the field holds another. */}
              {ask.asked.question === ask.question.trim() ? null : (
                <Text style={styles.asked}>{ask.asked.question}</Text>
              )}
              <Text style={styles.answer} testID="assistant-answer">
                {outcome.answer.answer ?? t('auth.assistant.noAnswer')}
              </Text>
            </View>
            {outcome.answer.figures.length === 0 ? null : (
              <Text style={styles.heading} accessibilityRole="header">
                {t('auth.assistant.figures')}
              </Text>
            )}
            {outcome.answer.figures.map((figure) => (
              <FigureCard key={figure.key} figure={figure} />
            ))}
          </View>
        )}
      </View>
    </AppShell>
  );
}

/** One figure: what it counts, over which days and stores, its total, and its breakdown. */
function FigureCard({ figure }: { readonly figure: AssistantFigure }): React.JSX.Element {
  // A month of days reads as columns; its rows wait behind "Rincian per hari".
  const [dayRows, setDayRows] = useState(false);
  const rows = figure.days === null || dayRows ? figure.rows : [];
  return (
    <View style={styles.figure} testID={`assistant-figure-${figure.key}`}>
      <View style={styles.figureHead}>
        {/* The total moves under the title when both do not fit one line, never cut. */}
        <Text style={styles.figureName}>{figure.title}</Text>
        <Text style={styles.total}>{figure.totalText}</Text>
      </View>
      {/* Its own line, the full width, so the period and stores never squeeze the title. */}
      <Text style={styles.figureMeta}>{`${figure.period} · ${figure.stores}`}</Text>
      {figure.days === null ? null : <DayColumns days={figure.days} figureKey={figure.key} />}
      {figure.days === null || figure.rows.length === 0 ? null : (
        // A full-width row, as on the PC: the days' rows open right under it.
        <Pressable
          onPress={() => setDayRows((open) => !open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: dayRows }}
          style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
          testID={`assistant-day-rows-${figure.key}`}
        >
          <Text style={styles.toggleLabel}>
            {dayRows ? t('auth.assistant.dayRowsHide') : t('auth.assistant.dayRows')}
          </Text>
          <Icon name={dayRows ? 'collapse' : 'expand'} size={size.iconChip} color={color.primary} />
        </Pressable>
      )}
      {rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <View style={styles.rowLine}>
            <Text style={[styles.rowLabel, row.quiet && styles.rest]}>{row.label}</Text>
            <Text style={[styles.rowValue, row.quiet && styles.rest]}>{row.value}</Text>
          </View>
          {!figure.bars || row.share === 0 ? null : (
            <View style={[styles.bar, { width: `${row.share * 100}%` }]} />
          )}
        </View>
      ))}
    </View>
  );
}

/** One column per day, the tallest reaching the top line, which carries its amount. */
function DayColumns({
  days,
  figureKey,
}: {
  readonly days: NonNullable<AssistantFigure['days']>;
  readonly figureKey: string;
}): React.JSX.Element {
  return (
    <View style={styles.days} testID={`assistant-days-${figureKey}`}>
      <Text style={styles.axis}>{days.peak}</Text>
      <View>
        <View
          style={styles.columns}
          accessible
          accessibilityLabel={days.columns.map((column) => column.label).join(', ')}
        >
          {days.columns.map((column) => (
            <View key={column.day} style={styles.columnSlot}>
              {column.share === 0 ? null : (
                <View style={[styles.column, { height: `${column.share * 100}%` }]} />
              )}
            </View>
          ))}
        </View>
        <View style={styles.baseline} />
      </View>
      <View style={styles.dayEnds}>
        <Text style={styles.axis}>{days.first}</Text>
        <Text style={styles.axis}>{days.last}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // A readable column on a tablet; the phone fills it.
  page: { paddingTop: space.md, gap: space.lg, width: '100%', maxWidth: 720, alignSelf: 'center' },
  examples: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  intro: { ...type.bodySm, color: color.textMuted },
  answerLabel: { ...type.caption, color: color.primary, fontWeight: '700' },
  result: { gap: space.md },
  answerCard: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
    borderLeftWidth: 4,
    borderLeftColor: color.primary,
  },
  asked: { ...type.bodySm, color: color.textMuted },
  answer: { ...type.body, color: color.text },
  heading: { ...type.heading, color: color.text, marginTop: space.sm },
  figure: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    gap: space.xs,
  },
  figureHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: space.md,
  },
  figureName: { ...type.bodyBold, color: color.text, flexGrow: 1, flexShrink: 1 },
  figureMeta: { ...type.bodySm, color: color.textMuted },
  total: { ...type.heading, color: color.text, ...numeric },
  row: {
    gap: space.xs,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  rowLabel: { ...type.body, color: color.text, flex: 1 },
  rowValue: { ...type.body, color: color.text, ...numeric },
  rest: { color: color.textMuted },
  rowLine: { flexDirection: 'row', gap: space.md },
  bar: { height: 6, minWidth: 2, borderRadius: 3, backgroundColor: color.primary },
  toggle: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  toggleLabel: { ...type.bodyBold, color: color.primary, flex: 1 },
  pressed: { opacity: 0.6 },
  days: { gap: space.xs, paddingVertical: space.xs },
  axis: { ...type.caption, color: color.textMuted, ...numeric },
  columns: {
    height: 96,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  baseline: { height: 1, backgroundColor: color.border },
  columnSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  column: {
    minHeight: 2,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    backgroundColor: color.primary,
  },
  dayEnds: { flexDirection: 'row', justifyContent: 'space-between' },
});
