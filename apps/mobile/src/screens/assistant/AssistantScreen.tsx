/**
 * "Tanya AI" (docs/ai.md): an owner or Manajer asks about the business's figures in their own words.
 * The answer the server worded sits on top; under it, each figure it was worded from, so every
 * number can be checked. ONLINE ONLY: the question is answered on the server.
 */
import type { AssistantControls } from '@bolusi/device/bootstrap/assistant';
import {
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
  Text,
  color,
  radius,
  space,
  numeric,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

/** Questions to start from, shown until the first is asked. */
const EXAMPLES = [
  'auth.assistant.example.week',
  'auth.assistant.example.month',
  'auth.assistant.example.cancelled',
] as const;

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
              {EXAMPLES.map((key) => (
                <ActionChip
                  key={key}
                  icon="search"
                  label={t(key)}
                  onPress={() => ask.setQuestion(t(key))}
                  testID={`assistant-example-${key.split('.').pop() ?? ''}`}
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
              {outcome.answer.figures.length === 0 ? null : (
                <Text style={styles.hint}>{t('auth.assistant.checkHint')}</Text>
              )}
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
  return (
    <View style={styles.figure} testID={`assistant-figure-${figure.key}`}>
      <View style={styles.figureHead}>
        <Text style={styles.figureName}>{figure.title}</Text>
        <Text style={styles.total}>{figure.totalText}</Text>
      </View>
      {/* Its own line, the full width, so the period and stores never squeeze the title. */}
      <Text style={styles.figureMeta}>{`${figure.period} · ${figure.stores}`}</Text>
      {figure.rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <Text style={styles.rowLabel}>{row.label}</Text>
          <Text style={styles.rowValue}>{row.value}</Text>
        </View>
      ))}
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
  hint: { ...type.bodySm, color: color.textMuted },
  heading: { ...type.heading, color: color.text, marginTop: space.sm },
  figure: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    gap: space.xs,
  },
  figureHead: { flexDirection: 'row', alignItems: 'baseline', gap: space.md },
  figureName: { ...type.bodyBold, color: color.text, flex: 1 },
  figureMeta: { ...type.bodySm, color: color.textMuted },
  total: { ...type.heading, color: color.text, ...numeric },
  row: {
    flexDirection: 'row',
    gap: space.md,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  rowLabel: { ...type.body, color: color.text, flex: 1 },
  rowValue: { ...type.body, color: color.text, ...numeric },
});
