/**
 * "Tanya AI" (docs/ai.md): an owner or Manajer asks about the business's figures in their own words.
 * The answer the server worded sits on top; under it, each figure it was worded from, so every
 * number can be checked. ONLINE ONLY: the question is answered on the server.
 */
import type { AssistantControls, SaveChartOutcome } from '@bolusi/device/bootstrap/assistant';
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_QUESTION_MAX,
  assistantFailure,
  type AssistantOutcome,
} from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import { useAsk, useChartSaves, type ChartSaveState } from '@bolusi/modules/screen-kit';
import {
  AppShell,
  Banner,
  Button,
  ActionChip,
  TextButton,
  TextInput,
  Icon,
  Text,
  color,
  radius,
  space,
  size,
  touch,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { FigureCard } from './FigureCard.js';

export interface AssistantScreenProps {
  readonly controls: AssistantControls;
  readonly onClose: () => void;
}

export function AssistantScreen({ controls, onClose }: AssistantScreenProps): React.JSX.Element {
  const ask = useAsk<AssistantOutcome>(controls.ask, ASSISTANT_QUESTION_MAX);
  const outcome = ask.asked?.outcome ?? null;
  const saves = useChartSaves(controls.saveChart);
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
              <FigureCard
                key={figure.key}
                figure={figure}
                footer={
                  <SaveChart
                    state={saves.state(figure.key)}
                    onSave={() => saves.save(figure.key, figure.spec)}
                    testID={`assistant-save-${figure.key}`}
                  />
                }
              />
            ))}
          </View>
        )}
      </View>
    </AppShell>
  );
}

/** Keeping a figure on Beranda: the button, then that it is kept, or why it is not. */
function SaveChart({
  state,
  onSave,
  testID,
}: {
  readonly state: ChartSaveState<SaveChartOutcome>;
  readonly onSave: () => void;
  readonly testID: string;
}): React.JSX.Element {
  if (state === 'saved') {
    return (
      <View style={styles.saved} testID={`${testID}.saved`}>
        <Icon name="success" size={size.iconChip} color={color.success} />
        <Text style={styles.savedLabel}>{t('auth.charts.saved')}</Text>
      </View>
    );
  }
  return (
    <View style={styles.save}>
      <TextButton
        label={t('auth.charts.save')}
        icon="add"
        onPress={onSave}
        disabled={state === 'saving'}
        edge="start"
        testID={testID}
      />
      {state === 'idle' || state === 'saving' ? null : (
        <Text style={styles.saveFailed}>{t(`auth.charts.saveFailed.${state}`)}</Text>
      )}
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
  save: { alignItems: 'flex-start', gap: space.xs, paddingTop: space.xs },
  saveFailed: { ...type.bodySm, color: color.danger },
  saved: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: touch.min },
  savedLabel: { ...type.bodySm, color: color.textMuted },
});
