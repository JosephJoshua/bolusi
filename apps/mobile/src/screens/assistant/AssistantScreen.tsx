/**
 * "Tanya AI" (docs/ai.md, "Conversations"): an owner or Manajer asks about the business's figures
 * in their own words and follows on from each answer. Every answer sits above the figures it was
 * worded from, so each number can be checked; earlier conversations open from the header. ONLINE
 * ONLY: questions are answered and conversations kept on the server.
 */
import type {
  AssistantControls,
  ConversationsOutcome,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_QUESTION_MAX,
  assistantFailure,
  assistantKept,
  type AssistantConversation,
  type AssistantOutcome,
} from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import {
  useChartSaves,
  useChat,
  useChatHistory,
  type ChartSaveState,
  type ChatHistory,
  type ChatTurn,
} from '@bolusi/modules/screen-kit';
import { AI_CONVERSATION_KEEP_DAYS, type ChartSpec } from '@bolusi/schemas';
import {
  ActionChip,
  AppShell,
  Banner,
  Button,
  ConfirmSheet,
  Icon,
  ListRow,
  Text,
  TextButton,
  TextInput,
  color,
  radius,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { FigureCard } from './FigureCard.js';

export interface AssistantScreenProps {
  readonly controls: AssistantControls;
  readonly onClose: () => void;
}

export function AssistantScreen({ controls, onClose }: AssistantScreenProps): React.JSX.Element {
  const chat = useChat<AssistantOutcome>({
    ask: controls.ask,
    keptOf: assistantKept,
    rate: controls.rateTurn,
    maxLength: ASSISTANT_QUESTION_MAX,
  });
  const history = useChatHistory<AssistantConversation, ChartsFailure>(
    controls.conversations as () => Promise<ConversationsOutcome>,
    controls.removeConversation,
  );
  const saves = useChartSaves(controls.saveChart);
  const [opening, setOpening] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AssistantConversation | null>(null);
  const inHistory = history.state.kind !== 'closed';

  const open = useCallback(
    (id: string) => {
      setOpening(id);
      setOpenFailed(null);
      void controls.openConversation(id).then((outcome) => {
        setOpening(null);
        if (outcome.kind === 'opened') {
          chat.load(
            outcome.id,
            outcome.turns.map((turn) => ({ ...turn, stopped: false })),
          );
          history.close();
        } else {
          setOpenFailed(
            outcome.kind === 'gone'
              ? t('auth.assistant.history.gone')
              : assistantFailure(outcome.kind),
          );
          if (outcome.kind === 'gone') history.open();
        }
      });
    },
    [chat, controls, history],
  );

  return (
    <AppShell
      title={inHistory ? t('auth.assistant.history.title') : t('auth.assistant.title')}
      titleVariant="detail"
      onBack={inHistory ? history.close : onClose}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={
        inHistory ? (
          <View testID="assistant-no-avatar" />
        ) : (
          <View style={styles.headerActions}>
            {chat.turns.length === 0 ? null : (
              <ActionChip
                icon="newChat"
                label={t('auth.assistant.newChat')}
                labelShown={false}
                onPress={chat.reset}
                testID="assistant-new"
              />
            )}
            <ActionChip
              icon="history"
              label={t('auth.assistant.history.open')}
              labelShown={false}
              onPress={() => {
                setOpenFailed(null);
                history.open();
              }}
              testID="assistant-history"
            />
          </View>
        )
      }
      banner={
        openFailed === null ? undefined : (
          <Banner variant="danger" message={openFailed} testID="assistant-open-failed" />
        )
      }
      bottomAction={
        inHistory ? undefined : (
          <View style={styles.composer}>
            <TextInput
              label={
                chat.turns.length === 0
                  ? t('auth.assistant.field')
                  : t('auth.assistant.placeholderFollowUp')
              }
              placeholder={t('auth.assistant.placeholder')}
              value={chat.question}
              onChangeText={chat.setQuestion}
              multiline="fit"
              maxLength={ASSISTANT_QUESTION_MAX}
              autoCapitalize="sentences"
              onSubmitEditing={chat.submit}
              testID="assistant-question"
            />
            {chat.asking ? (
              <Button
                label={t('auth.assistant.stop')}
                variant="secondary"
                onPress={chat.stop}
                testID="assistant-stop"
              />
            ) : (
              <Button
                label={t('auth.assistant.ask')}
                onPress={chat.submit}
                disabled={!chat.canAsk}
                testID="assistant-ask"
              />
            )}
          </View>
        )
      }
      overlay={
        removing === null ? undefined : (
          <ConfirmSheet
            title={t('auth.assistant.history.confirmDelete')}
            message={t('auth.assistant.history.confirmDeleteBody')}
            confirmLabel={t('core.action.delete')}
            tone="destructive"
            onConfirm={() => {
              history.remove(removing.id);
              if (removing.id === chat.conversationId) chat.reset();
              setRemoving(null);
            }}
            cancelLabel={t('core.action.cancel')}
            onCancel={() => setRemoving(null)}
            testID="assistant-confirm-delete"
          />
        )
      }
      testID="assistant-screen"
    >
      {inHistory ? (
        <HistoryList history={history} opening={opening} onOpen={open} onRemove={setRemoving} />
      ) : (
        <Conversation
          turns={chat.turns}
          asking={chat.asking}
          onAsk={chat.ask}
          onRate={chat.rate}
          figureFooter={(key, spec) => (
            <SaveChart
              state={saves.state(key)}
              onSave={() => saves.save(key, spec)}
              testID={`assistant-save-${key}`}
            />
          )}
        />
      )}
    </AppShell>
  );
}

function Conversation({
  turns,
  asking,
  onAsk,
  onRate,
  figureFooter,
}: {
  readonly turns: readonly ChatTurn<AssistantOutcome>[];
  readonly asking: boolean;
  readonly onAsk: (question: string) => void;
  readonly onRate: (key: string, helpful: boolean) => void;
  readonly figureFooter: (key: string, spec: ChartSpec) => React.ReactNode;
}): React.JSX.Element {
  const scroller = useRef<ScrollView>(null);
  const tops = useRef(new Map<number, number>());
  const asked = turns.length;
  // A new question scrolls up to the top with its "Menghitung…"; the answer then reads from there.
  const [follow, setFollow] = useState<number | null>(null);
  useEffect(() => setFollow(asked - 1), [asked]);
  const last = turns[turns.length - 1];
  const followUps =
    last?.outcome?.kind === 'answered' && !last.hidden ? last.outcome.answer.followUps : [];
  return (
    <ScrollView
      ref={scroller}
      style={styles.scroll}
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      testID="assistant-conversation"
    >
      {turns.length > 0 ? null : (
        <View style={styles.welcome} testID="assistant-examples">
          <View style={styles.welcomeIcon}>
            <Icon name="ask" size={size.iconInline + 4} color={color.primary} />
          </View>
          <Text style={styles.welcomeText} accessibilityRole="header">
            {t('auth.assistant.intro')}
          </Text>
          <View style={styles.suggestions}>
            {ASSISTANT_EXAMPLES.map((example) => (
              <Suggestion
                key={example.id}
                icon="search"
                label={example.question()}
                onPress={() => onAsk(example.question())}
                testID={`assistant-example-${example.id}`}
              />
            ))}
          </View>
        </View>
      )}
      {turns.map((turn, index) => (
        <View
          key={turn.key}
          onLayout={(event) => {
            tops.current.set(index, event.nativeEvent.layout.y);
            if (follow === index) {
              scroller.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true });
              setFollow(null);
            }
          }}
        >
          <Turn
            turn={turn}
            onRate={(helpful) => onRate(turn.key, helpful)}
            figureFooter={figureFooter}
          />
        </View>
      ))}
      {followUps.length === 0 || asking ? null : (
        <View style={styles.followUps} testID="assistant-follow-ups">
          <Text style={styles.followUpsLabel}>{t('auth.assistant.followUp')}</Text>
          {followUps.map((question, index) => (
            <Suggestion
              key={question}
              icon="followUp"
              label={question}
              onPress={() => onAsk(question)}
              testID={`assistant-follow-up-${String(index)}`}
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

/** A question to ask as it is: an example, or one that follows on from an answer. */
function Suggestion({
  icon,
  label,
  onPress,
  testID,
}: {
  readonly icon: 'search' | 'followUp';
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.suggestion, pressed ? styles.pressed : null]}
      testID={testID}
    >
      <Icon name={icon} size={size.iconChip} color={color.primary} />
      <Text style={styles.suggestionLabel}>{label}</Text>
    </Pressable>
  );
}

function Turn({
  turn,
  onRate,
  figureFooter,
}: {
  readonly turn: ChatTurn<AssistantOutcome>;
  readonly onRate: (helpful: boolean) => void;
  readonly figureFooter: (key: string, spec: ChartSpec) => React.ReactNode;
}): React.JSX.Element {
  const outcome = turn.outcome;
  return (
    <View style={styles.turn} testID="assistant-turn">
      <View style={styles.asked}>
        <Text style={styles.askedText} testID="assistant-asked">
          {turn.question}
        </Text>
      </View>
      {outcome === null ? (
        turn.stopped ? (
          <Text style={styles.muted} testID="assistant-stopped">
            {t('auth.assistant.stopped')}
          </Text>
        ) : (
          <View style={styles.asking} accessibilityLiveRegion="polite" testID="assistant-asking">
            <ActivityIndicator size="small" color={color.primary} />
            <Text style={styles.muted}>{t('auth.assistant.asking')}</Text>
          </View>
        )
      ) : outcome.kind !== 'answered' ? (
        <Banner
          variant={outcome.kind === 'offline' ? 'warning' : 'danger'}
          message={assistantFailure(outcome.kind)}
          testID="assistant-failure"
        />
      ) : turn.hidden ? (
        <Text style={styles.muted}>{t('auth.assistant.hidden')}</Text>
      ) : (
        <>
          <View style={styles.answerCard} testID="assistant-result">
            <Text style={styles.answerLabel}>{t('auth.assistant.answerLabel')}</Text>
            <Text style={styles.answer} testID="assistant-answer">
              {outcome.answer.answer ?? t('auth.assistant.noAnswer')}
            </Text>
            {outcome.answer.turnId === null ? null : (
              <Rating helpful={turn.helpful} onRate={onRate} />
            )}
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
              footer={figureFooter(`${turn.key}:${figure.key}`, figure.spec)}
            />
          ))}
        </>
      )}
    </View>
  );
}

/** Thumbs up or down on an answer; once given, a short thanks beside them. */
function Rating({
  helpful,
  onRate,
}: {
  readonly helpful: boolean | null;
  readonly onRate: (helpful: boolean) => void;
}): React.JSX.Element {
  return (
    <View style={styles.rating}>
      {(
        [
          [true, 'helpful', 'helpfulChosen', t('auth.assistant.helpful')],
          [false, 'notHelpful', 'notHelpfulChosen', t('auth.assistant.notHelpful')],
        ] as const
      ).map(([value, icon, chosen, label]) => (
        <Pressable
          key={icon}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ selected: helpful === value }}
          onPress={() => onRate(value)}
          style={({ pressed }) => [styles.thumb, pressed ? styles.pressed : null]}
          testID={`assistant-${icon}`}
        >
          <Icon
            name={helpful === value ? chosen : icon}
            size={size.iconChip}
            color={helpful === value ? color.primary : color.textMuted}
          />
        </Pressable>
      ))}
      {helpful === null ? null : (
        <Text style={styles.rated} accessibilityLiveRegion="polite">
          {t('auth.assistant.rated')}
        </Text>
      )}
    </View>
  );
}

function HistoryList({
  history,
  opening,
  onOpen,
  onRemove,
}: {
  readonly history: ChatHistory<AssistantConversation, ChartsFailure>;
  readonly opening: string | null;
  readonly onOpen: (id: string) => void;
  readonly onRemove: (conversation: AssistantConversation) => void;
}): React.JSX.Element {
  const state = history.state;
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.page}
      testID="assistant-history-list"
    >
      {state.kind === 'closed' || state.kind === 'loading' ? (
        <View style={styles.asking}>
          <ActivityIndicator size="small" color={color.primary} />
          <Text style={styles.muted}>{t('auth.assistant.history.loading')}</Text>
        </View>
      ) : state.kind !== 'listed' ? (
        <Banner
          variant={state.kind === 'offline' ? 'warning' : 'danger'}
          message={assistantFailure(state.kind)}
        />
      ) : state.conversations.length === 0 ? (
        <Text style={styles.muted}>{t('auth.assistant.history.empty')}</Text>
      ) : (
        <View>
          {state.conversations.map((conversation) => (
            <ListRow
              key={conversation.id}
              primaryText={conversation.title}
              secondaryText={conversation.when}
              onPress={() => onOpen(conversation.id)}
              trailing={
                opening === conversation.id ? (
                  <ActivityIndicator size="small" color={color.primary} />
                ) : (
                  <TextButton
                    label={t('core.action.delete')}
                    accessibilityLabel={t('auth.assistant.history.delete')}
                    tone="danger"
                    onPress={() => onRemove(conversation)}
                    edge="end"
                    testID="assistant-delete"
                  />
                )
              }
              testID="assistant-conversation"
            />
          ))}
        </View>
      )}
      <Text style={styles.kept}>
        {t('auth.assistant.history.kept', { days: AI_CONVERSATION_KEEP_DAYS })}
      </Text>
    </ScrollView>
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
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  scroll: { flex: 1 },
  // A readable column on a tablet; the phone fills it.
  page: {
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: space.xl,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  composer: { gap: space.sm },
  welcome: { alignItems: 'center', gap: space.md, paddingTop: space.xl },
  welcomeIcon: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcomeText: { ...type.heading, color: color.text, textAlign: 'center' },
  suggestions: { alignSelf: 'stretch', gap: space.sm },
  suggestion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: touch.min,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  suggestionLabel: { ...type.bodySm, color: color.text, flexShrink: 1 },
  pressed: { opacity: 0.6 },
  followUps: { gap: space.sm },
  followUpsLabel: { ...type.caption, color: color.textMuted, fontWeight: '700' },
  turn: { gap: space.md },
  asked: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderBottomRightRadius: radius.xs,
    backgroundColor: color.infoBg,
  },
  askedText: { ...type.body, color: color.text },
  asking: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: touch.min },
  muted: { ...type.bodySm, color: color.textMuted },
  answerLabel: { ...type.caption, color: color.primary, fontWeight: '700' },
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
  answer: { ...type.body, color: color.text },
  rating: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: color.border,
    marginTop: space.xs,
    marginBottom: -space.sm,
    marginLeft: -space.sm,
  },
  thumb: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rated: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  heading: { ...type.heading, color: color.text },
  kept: { ...type.bodySm, color: color.textMuted },
  save: { alignItems: 'flex-start', gap: space.xs, paddingTop: space.xs },
  saveFailed: { ...type.bodySm, color: color.danger },
  saved: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: touch.min },
  savedLabel: { ...type.bodySm, color: color.textMuted },
});
