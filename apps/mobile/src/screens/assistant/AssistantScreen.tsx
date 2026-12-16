/**
 * "Tanya AI" (docs/ai.md, "Conversations"): an owner or Manajer asks about the business's figures
 * in their own words and follows on from each answer. Every answer sits above the figures it was
 * worded from, so each number can be checked; earlier conversations open from the header. ONLINE
 * ONLY: questions are answered and conversations kept on the server.
 */
import type {
  AssistantControls,
  ConversationsOutcome,
  OpenConversationOutcome,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import type { SummaryFindingView, SummaryView } from '@bolusi/device/models/assistant/summary';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_QUESTION_MAX,
  askStepText,
  assistantFailure,
  assistantKept,
  transcribedText,
  draftOpener,
  type AnsweredDraft,
  type DraftOpeners,
  voiceFailure,
  voiceListening,
  type AssistantConversation,
  type AssistantOutcome,
} from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import {
  useChartSaves,
  useChat,
  useChatHistory,
  useFindingVerdicts,
  useOpenAttempt,
  useVoice,
  useVoiceLevel,
  type ChartSaveState,
  type ChatHistory,
  type ChatTurn,
  type FindingVerdicts,
  type Voice,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import { AI_CONVERSATION_KEEP_DAYS, type ChartSpec } from '@bolusi/schemas';
import {
  ActionChip,
  AppShell,
  Banner,
  Button,
  ChatComposer,
  ConfirmSheet,
  Icon,
  InlineAction,
  ListRow,
  Text,
  TextButton,
  ToggleChip,
  color,
  numeric,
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
  /** The phone's microphone, bound at index.ts; absent where nothing can record. */
  readonly useVoiceRecorder?: (() => VoiceRecorder | undefined) | undefined;
  readonly onClose: () => void;
  /** Opens a drafted piece of work filled on its usual screen; absent where it cannot open. */
  readonly draftOpeners?: DraftOpeners | undefined;
  /** Opens on this store day's summary (from the evening notification or Beranda). */
  readonly summaryDay?: string | undefined;
  /** The phone has no connection now: said as the screen opens, and asking waits for one. */
  readonly offline?: boolean | undefined;
}

const NO_RECORDER = (): undefined => undefined;
/** Nowhere to open drafted work: its card shows without the button. */
const NO_OPENERS: DraftOpeners = {};

/** What `opening` holds while today's summary is being counted. */
const SUMMARY_OPENING = 'summary';

export function AssistantScreen({
  controls,
  useVoiceRecorder = NO_RECORDER,
  onClose,
  draftOpeners = NO_OPENERS,
  summaryDay,
  offline = false,
}: AssistantScreenProps): React.JSX.Element {
  const chat = useChat<AssistantOutcome>({
    ask: controls.ask,
    keptOf: assistantKept,
    rate: controls.rateTurn,
    maxLength: ASSISTANT_QUESTION_MAX,
  });
  const { question, setQuestion } = chat;
  const verdicts = useFindingVerdicts(controls.judgeFinding);
  const voice = useVoice({
    recorder: useVoiceRecorder(),
    transcribe: controls.transcribe,
    textOf: transcribedText,
    // The words join what is typed, for the person to check and then ask.
    onText: useCallback(
      (text: string) => setQuestion(question.trim() === '' ? text : `${question.trim()} ${text}`),
      [question, setQuestion],
    ),
  });
  const voiceProblem =
    voice.state.kind === 'problem'
      ? voiceFailure(voice.state.problem)
      : voice.state.kind === 'failed'
        ? voiceFailure(
            voice.state.outcome.kind === 'written' ? 'unavailable' : voice.state.outcome.kind,
          )
        : null;
  const history = useChatHistory<AssistantConversation, ChartsFailure>(
    controls.conversations as () => Promise<ConversationsOutcome>,
    controls.removeConversation,
  );
  const saves = useChartSaves(controls.saveChart);
  const [opening, setOpening] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AssistantConversation | null>(null);
  const inHistory = history.state.kind !== 'closed';

  const load = useCallback(
    (id: string, opened: Promise<OpenConversationOutcome>) => {
      setOpening(id);
      setOpenFailed(null);
      void opened.then((outcome) => {
        setOpening(null);
        if (outcome.kind === 'opened') {
          chat.load(
            outcome.id,
            outcome.turns.map((turn) => ({ ...turn, stopped: false, step: null, written: '' })),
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
    [chat, history],
  );
  const open = useCallback(
    (id: string) => load(id, controls.openConversation(id)),
    [controls, load],
  );
  const openSummary = useCallback(
    (day?: string) => load(SUMMARY_OPENING, controls.openSummary(day)),
    [controls, load],
  );
  const started = useRef(false);
  useEffect(() => {
    if (summaryDay === undefined || started.current) return;
    started.current = true;
    openSummary(summaryDay);
  }, [openSummary, summaryDay]);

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
        openFailed !== null ? (
          <Banner variant="danger" message={openFailed} testID="assistant-open-failed" />
        ) : offline ? (
          <Banner
            variant="warning"
            message={assistantFailure('offline')}
            testID="assistant-offline"
          />
        ) : undefined
      }
      bottomAction={
        inHistory ? undefined : (
          <View style={styles.composerStack}>
            {voiceProblem === null ? null : (
              <Banner
                variant="danger"
                message={voiceProblem}
                actionLabel={t('core.action.retry')}
                onAction={voice.start}
                testID="assistant-voice-problem"
              />
            )}
            {voice.busy ? (
              <VoicePanel voice={voice} />
            ) : (
              <ChatComposer
                value={chat.question}
                onChangeText={(text) => {
                  chat.setQuestion(text);
                  voice.dismiss();
                }}
                placeholder={t('auth.assistant.placeholder')}
                accessibilityLabel={t('auth.assistant.field')}
                maxLength={ASSISTANT_QUESTION_MAX}
                onSend={chat.submit}
                canSend={chat.canAsk && !offline}
                send={t('auth.assistant.send')}
                stop={
                  chat.asking ? { label: t('auth.assistant.stop'), onPress: chat.stop } : undefined
                }
                speak={
                  voice.available && !chat.asking
                    ? { label: t('auth.assistant.voice.speak'), onPress: voice.start }
                    : undefined
                }
                testID="assistant-composer"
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
            cancelLabel={t('core.action.back')}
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
          draftOpeners={draftOpeners}
          onOpenSummary={() => openSummary()}
          summaryOpening={opening === SUMMARY_OPENING}
          verdicts={verdicts}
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
  draftOpeners,
  onOpenSummary,
  summaryOpening,
  verdicts,
  figureFooter,
}: {
  readonly turns: readonly ChatTurn<AssistantOutcome>[];
  readonly asking: boolean;
  readonly onAsk: (question: string) => void;
  readonly onRate: (key: string, helpful: boolean) => void;
  readonly draftOpeners: DraftOpeners;
  readonly onOpenSummary: () => void;
  readonly summaryOpening: boolean;
  readonly verdicts: FindingVerdicts;
  readonly figureFooter: (key: string, spec: ChartSpec) => React.ReactNode;
}): React.JSX.Element {
  const scroller = useRef<ScrollView>(null);
  // The latest question and its answer take at least the whole view, so a new question can sit at
  // its top with "Menghitung…" under it, and the answer then reads down from there.
  const [viewport, setViewport] = useState(0);
  const asked = turns.length;
  const scrollTo = useRef<number | null>(null);
  useEffect(() => {
    scrollTo.current = asked - 1;
  }, [asked]);
  const last = turns[turns.length - 1];
  // An answer that drafted work is read to its end, so the button that opens the draft is in view.
  const drafted =
    last?.outcome?.kind === 'answered' && !last.hidden && last.outcome.answer.drafts.length > 0
      ? last.key
      : null;
  const reveal = useRef<string | null>(null);
  useEffect(() => {
    reveal.current = drafted;
  }, [drafted]);
  const followUps =
    last?.outcome?.kind === 'answered' && !last.hidden ? last.outcome.answer.followUps : [];
  return (
    <ScrollView
      ref={scroller}
      style={styles.scroll}
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      onLayout={(event) => setViewport(event.nativeEvent.layout.height)}
      onContentSizeChange={() => {
        if (reveal.current === null) return;
        reveal.current = null;
        scroller.current?.scrollToEnd({ animated: true });
      }}
      testID="assistant-conversation"
    >
      {turns.length > 0 ? null : (
        <View style={styles.welcome} testID="assistant-examples">
          <View style={styles.welcomeIcon}>
            <Icon name="ask" size={size.iconInline + 4} color={color.primary} />
          </View>
          <Text style={styles.welcomeText} accessibilityRole="header">
            {t('auth.assistant.welcome')}
          </Text>
          <View style={styles.suggestions}>
            {/* Today's summary first: what an owner most often opens Tanya AI for at closing. */}
            <Suggestion
              icon="summary"
              label={t('auth.assistant.summary.open')}
              onPress={onOpenSummary}
              busy={summaryOpening}
              testID="assistant-summary-open"
            />
            {ASSISTANT_EXAMPLES.map((example) => (
              <Suggestion
                key={example.id}
                icon="ask"
                label={example.question()}
                onPress={() => onAsk(example.question())}
                testID={`assistant-example-${example.id}`}
              />
            ))}
          </View>
        </View>
      )}
      {turns.map((turn, index) => {
        const latest = index === turns.length - 1;
        return (
          <View
            key={turn.key}
            style={
              latest ? [styles.latest, index > 0 ? { minHeight: viewport - space.md } : null] : null
            }
            onLayout={(event) => {
              if (scrollTo.current !== index) return;
              scrollTo.current = null;
              if (index > 0) {
                scroller.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true });
              }
            }}
          >
            <Turn
              turn={turn}
              asking={asking}
              onAsk={onAsk}
              onRate={(helpful) => onRate(turn.key, helpful)}
              draftOpeners={draftOpeners}
              verdicts={verdicts}
              figureFooter={figureFooter}
            />
            {!latest || followUps.length === 0 || asking ? null : (
              <View style={styles.followUps} testID="assistant-follow-ups">
                <Text style={styles.followUpsLabel}>{t('auth.assistant.followUp')}</Text>
                {followUps.map((question, i) => (
                  <Suggestion
                    key={question}
                    icon="followUp"
                    label={question}
                    onPress={() => onAsk(question)}
                    testID={`assistant-follow-up-${String(i)}`}
                  />
                ))}
              </View>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

/** A question to ask as it is: an example, or one that follows on from an answer. */
/** The microphone listening, then its words being written down: in place of the question field. */
function VoicePanel({ voice }: { readonly voice: Voice<unknown> }): React.JSX.Element {
  const level = useVoiceLevel(voice);
  const recording = voice.state.kind === 'recording';
  return (
    <View style={styles.voice} testID="assistant-voice" accessibilityLiveRegion="polite">
      <View style={styles.voiceStatus}>
        {recording ? (
          <View style={styles.voiceMark}>
            {/* The halo grows with the voice the microphone hears. */}
            <View style={[styles.voiceHalo, { transform: [{ scale: 1 + level * 1.4 }] }]} />
            <View style={styles.voiceDot} />
          </View>
        ) : (
          <ActivityIndicator color={color.primary} />
        )}
        <View style={styles.voiceWords}>
          <Text style={styles.voiceTitle} testID={`assistant-voice-${voice.state.kind}`}>
            {voice.state.kind === 'recording'
              ? voiceListening(voice.state.seconds)
              : voice.state.kind === 'writing'
                ? t('auth.assistant.voice.writing')
                : t('auth.assistant.voice.speak')}
          </Text>
          {recording ? (
            <Text style={styles.voiceLimit}>{t('auth.assistant.voice.limit')}</Text>
          ) : null}
        </View>
        {recording ? null : (
          <TextButton
            label={t('auth.assistant.voice.cancel')}
            onPress={voice.cancel}
            edge="end"
            testID="assistant-voice-cancel"
          />
        )}
      </View>
      {recording ? (
        <View style={styles.voiceActions}>
          <View style={styles.voiceAction}>
            <Button
              label={t('auth.assistant.voice.cancel')}
              variant="secondary"
              onPress={voice.cancel}
              fill
              testID="assistant-voice-cancel"
            />
          </View>
          <View style={styles.voiceAction}>
            <Button
              label={t('auth.assistant.voice.done')}
              onPress={voice.finish}
              fill
              testID="assistant-voice-done"
            />
          </View>
        </View>
      ) : null}
    </View>
  );
}

function Suggestion({
  icon,
  label,
  onPress,
  busy = false,
  testID,
}: {
  readonly icon: 'ask' | 'followUp' | 'summary';
  readonly label: string;
  readonly onPress: () => void;
  readonly busy?: boolean;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy }}
      onPress={busy ? undefined : onPress}
      style={({ pressed }) => [styles.suggestion, pressed ? styles.pressed : null]}
      testID={testID}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color.primary} />
      ) : (
        <Icon name={icon} size={size.iconChip} color={color.primary} />
      )}
      <Text style={styles.suggestionLabel}>{label}</Text>
    </Pressable>
  );
}

function Turn({
  turn,
  asking,
  onAsk,
  onRate,
  draftOpeners,
  verdicts,
  figureFooter,
}: {
  readonly turn: ChatTurn<AssistantOutcome>;
  readonly asking: boolean;
  readonly onAsk: (question: string) => void;
  readonly onRate: (helpful: boolean) => void;
  readonly draftOpeners: DraftOpeners;
  readonly verdicts: FindingVerdicts;
  readonly figureFooter: (key: string, spec: ChartSpec) => React.ReactNode;
}): React.JSX.Element {
  const outcome = turn.outcome;
  const summary = outcome?.kind === 'answered' && !turn.hidden ? outcome.answer.summary : null;
  // The summary is opened, not asked: its title heads the card instead of a question bubble.
  if (summary !== null && outcome?.kind === 'answered') {
    return (
      <View style={styles.turn} testID="assistant-turn">
        <SummaryCard
          title={turn.question}
          summary={summary}
          verdicts={verdicts}
          footer={
            outcome.answer.turnId === null ? null : (
              <Rating helpful={turn.helpful} onRate={onRate} />
            )
          }
        />
      </View>
    );
  }
  return (
    <View style={styles.turn} testID="assistant-turn">
      <View style={styles.asked}>
        <Text style={styles.askedText} testID="assistant-asked">
          {turn.question}
        </Text>
      </View>
      {outcome === null ? (
        turn.stopped ? (
          <InlineAction
            action={
              asking ? null : (
                <TextButton
                  label={t('auth.assistant.askAgain')}
                  icon="retry"
                  onPress={() => onAsk(turn.question)}
                  testID="assistant-ask-again"
                />
              )
            }
            testID="assistant-stopped"
          >
            <Text style={styles.muted}>{t('auth.assistant.stopped')}</Text>
          </InlineAction>
        ) : (
          <StreamingAnswer turn={turn} />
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
          <View style={styles.answerBlock} testID="assistant-result">
            <Text style={styles.answer} testID="assistant-answer">
              {outcome.answer.answer ?? t('auth.assistant.noAnswer')}
            </Text>
          </View>
          {outcome.answer.drafts.map((draft) => (
            <DraftCard key={draft.key} draft={draft} openers={draftOpeners} />
          ))}
          {outcome.answer.figures.length === 0 ? null : (
            <Text style={styles.sources} accessibilityRole="header">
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
          {/* Rated once the whole answer, its figures too, has been read. */}
          {outcome.answer.turnId === null ? null : (
            <Rating helpful={turn.helpful} onRate={onRate} />
          )}
        </>
      )}
    </View>
  );
}

/**
 * A question being answered: what the assistant is doing until the first words come, then the
 * answer as it is written, a mark at its end.
 */
function StreamingAnswer({
  turn,
}: {
  readonly turn: ChatTurn<AssistantOutcome>;
}): React.JSX.Element {
  if (turn.written === '') {
    return (
      <View style={styles.asking} accessibilityLiveRegion="polite" testID="assistant-asking">
        <View style={styles.askingMark}>
          <ActivityIndicator size="small" color={color.primary} />
        </View>
        <Text style={styles.askingText}>
          {turn.step === null ? t('auth.assistant.asking') : askStepText(turn.step)}
        </Text>
      </View>
    );
  }
  return (
    <Text style={styles.answer} testID="assistant-writing">
      {turn.written}
      <Text style={styles.caret}>{'\u258f'}</Text>
    </Text>
  );
}

/**
 * The evening summary: what needs a look first, then each store's day, every figure beside the
 * store's usual day so a number is read against what is normal there.
 */
function SummaryCard({
  title,
  summary,
  verdicts,
  footer,
}: {
  readonly title: string;
  readonly summary: SummaryView;
  readonly verdicts: FindingVerdicts;
  readonly footer: React.ReactNode;
}): React.JSX.Element {
  return (
    <View style={styles.answerBlock} testID="assistant-summary">
      <Text style={styles.summaryTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.summarySection}>
        <Text style={styles.summaryHeading}>{t('auth.assistant.summary.looks')}</Text>
        {summary.looks.length === 0 ? (
          <Text style={styles.answer}>{t('auth.assistant.summary.nothing')}</Text>
        ) : (
          summary.looks.map((look) => (
            <View key={look.key} style={styles.summaryLook} testID="assistant-summary-look">
              <View style={styles.summaryLookIcon}>
                <Icon name="warning" size={size.iconChip} color={color.warning} />
              </View>
              <View style={styles.summaryLookText}>
                <Text style={styles.summaryLookValue}>{look.text}</Text>
                <Text style={styles.muted}>{look.detail}</Text>
              </View>
            </View>
          ))
        )}
      </View>
      {summary.findings.length === 0 ? null : (
        <View style={styles.summarySection} testID="assistant-findings">
          <Text style={styles.summaryHeading}>
            {t('auth.assistant.summary.found')}
            <Text style={styles.foundNote}>{` · ${t('auth.assistant.summary.foundNote')}`}</Text>
          </Text>
          {summary.findings.map((finding) => (
            <Finding key={finding.key} finding={finding} verdicts={verdicts} />
          ))}
        </View>
      )}
      {summary.stores.map((store) => (
        <View key={store.key} style={styles.summarySection} testID="assistant-summary-store">
          <Text style={styles.summaryHeading}>{store.name}</Text>
          {store.rows.map((row) => (
            <View key={row.key} style={styles.summaryRowBlock}>
              <View style={styles.summaryRow}>
                <Text style={[styles.answer, styles.summaryRowLabel]}>{row.label}</Text>
                {row.stands === null ? (
                  <Text style={styles.summaryValue}>{row.value}</Text>
                ) : (
                  <View
                    style={styles.summaryValueBox}
                    accessible
                    accessibilityLabel={`${t(`auth.assistant.summary.${row.stands}`)}: ${row.value}`}
                  >
                    <Icon name="warning" size={size.iconInline} color={color.warning} />
                    <Text style={styles.summaryValueStands}>{row.value}</Text>
                  </View>
                )}
              </View>
              {row.usual === null ? null : (
                <Text style={row.stands === null ? styles.muted : styles.summaryUsualStands}>
                  {row.usual}
                </Text>
              )}
            </View>
          ))}
        </View>
      ))}
      {footer}
    </View>
  );
}

/** One thing the nightly AI look found, in its words, and the person's word on it. */
function Finding({
  finding,
  verdicts,
}: {
  readonly finding: SummaryFindingView;
  readonly verdicts: FindingVerdicts;
}): React.JSX.Element {
  const verdict = verdicts.verdictOf(finding.key, finding.verdict);
  return (
    <View style={styles.summaryLook} testID="assistant-finding">
      {/* The AI's mark in the icon column the counted looks use: these words are a model's. */}
      <View style={styles.summaryLookIcon}>
        <Icon name="aiFinding" size={size.iconChip} color={color.primary} />
      </View>
      <View style={styles.finding}>
        <View style={styles.summaryLookText}>
          {finding.store === null ? null : <Text style={styles.findingStore}>{finding.store}</Text>}
          <Text style={styles.answer}>{finding.text}</Text>
        </View>
        <View style={styles.verdicts}>
          <ToggleChip
            label={t('auth.assistant.summary.useful')}
            selected={verdict === 'useful'}
            onToggle={() =>
              verdicts.give(finding.key, finding.verdict, verdict === 'useful' ? null : 'useful')
            }
            testID="assistant-finding-useful"
          />
          <ToggleChip
            label={t('auth.assistant.summary.notIssue')}
            selected={verdict === 'notIssue'}
            onToggle={() =>
              verdicts.give(
                finding.key,
                finding.verdict,
                verdict === 'notIssue' ? null : 'notIssue',
              )
            }
            testID="assistant-finding-not-issue"
          />
        </View>
        {verdicts.failed(finding.key) ? (
          <Text style={styles.saveFailed} accessibilityLiveRegion="polite">
            {t('auth.assistant.summary.judgeFailed')}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Work the answer filled in, and the button that opens it on its usual screen to save. */
function DraftCard({
  draft,
  openers,
}: {
  readonly draft: AnsweredDraft;
  readonly openers: DraftOpeners;
}): React.JSX.Element {
  const opening = useOpenAttempt(draftOpener(openers, draft));
  const warning = opening.failed ? draft.openFailed : draft.warning;
  return (
    <View style={styles.draft} testID="assistant-draft">
      <Text style={styles.draftLabel}>{draft.title}</Text>
      <Text style={styles.draftAmount}>{draft.headline}</Text>
      {draft.lines.length === 0 ? null : (
        <View style={styles.draftLines}>
          {draft.lines.map((line, i) => (
            <Text key={i} style={styles.draftLine}>
              {line}
            </Text>
          ))}
        </View>
      )}
      {draft.quote === null ? null : (
        <View style={styles.draftQuote}>
          <Text style={styles.draftLine}>{draft.quote}</Text>
        </View>
      )}
      {warning === null ? null : (
        <View style={styles.draftWarning} accessibilityLiveRegion="polite">
          <View style={styles.summaryLookIcon}>
            <Icon name="warning" size={size.iconChip} color={color.warning} />
          </View>
          <Text style={[styles.draftLine, styles.draftWarningText]}>{warning}</Text>
        </View>
      )}
      {opening.open === null ? null : (
        <Button label={draft.open} onPress={opening.open} testID="assistant-draft-open" />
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('auth.assistant.history.delete')}
                    onPress={() => onRemove(conversation)}
                    style={({ pressed }) => [styles.thumb, pressed ? styles.pressed : null]}
                    testID="assistant-delete"
                  >
                    <Icon name="discard" size={size.iconInline} color={color.textMuted} />
                  </Pressable>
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
  composerStack: { gap: space.sm },
  draft: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  draftLabel: { ...type.caption, color: color.textMuted, fontWeight: '700' },
  draftAmount: { ...type.heading, color: color.text, marginBottom: space.xs },
  draftLines: { gap: space.xs, marginBottom: space.sm },
  draftLine: { ...type.bodySm, color: color.text },
  // The words as the customer will read them, set apart from what the card says about them.
  draftQuote: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
    marginBottom: space.sm,
  },
  voice: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  voiceStatus: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  voiceMark: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  voiceHalo: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: radius.full,
    backgroundColor: color.danger,
    opacity: 0.25,
  },
  voiceDot: { width: 14, height: 14, borderRadius: radius.full, backgroundColor: color.danger },
  voiceWords: { flex: 1, gap: space.xs },
  voiceTitle: { ...type.bodyBold, color: color.text },
  voiceLimit: { ...type.caption, color: color.textMuted },
  voiceActions: { flexDirection: 'row', gap: space.sm },
  voiceAction: { flex: 1 },
  welcome: { alignItems: 'center', gap: space.md, paddingTop: space.md },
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
  latest: { gap: space.xl },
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
  // The spinner sits on the first line when a long step wraps.
  asking: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    paddingVertical: (touch.min - type.bodySm.lineHeight) / 2,
  },
  askingMark: { height: type.bodySm.lineHeight, justifyContent: 'center' },
  askingText: { ...type.bodySm, color: color.textMuted, flex: 1 },
  muted: { ...type.bodySm, color: color.textMuted },
  summaryTitle: { ...type.heading, color: color.text },
  summarySection: {
    gap: space.sm,
    marginTop: space.xs,
    paddingTop: space.md,
    borderTopWidth: 1,
    borderTopColor: color.border,
  },
  // A quiet label over each part, so the bold lines under it lead.
  summaryHeading: { ...type.caption, color: color.textMuted, fontWeight: '700' },
  // The icon sits on the bold line's first row.
  summaryLook: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  summaryLookIcon: { marginTop: (type.bodyBold.lineHeight - size.iconChip) / 2 },
  summaryLookText: { flex: 1, gap: 2 },
  draftWarning: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  draftWarningText: { flex: 1 },
  finding: { flex: 1, gap: space.sm, paddingBottom: space.xs },
  findingStore: { ...type.caption, color: color.textMuted, fontWeight: '700' },
  foundNote: { fontWeight: '400' },
  verdicts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  summaryLookValue: { ...type.bodyBold, color: color.text },
  // A value that no longer fits beside its label drops under it, still at the right edge.
  summaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  summaryRowBlock: { gap: 2 },
  summaryRowLabel: { flexGrow: 1, flexShrink: 1 },
  summaryValueBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 0,
    marginLeft: 'auto',
  },
  summaryValue: { ...type.body, ...numeric, color: color.text, flexShrink: 0, marginLeft: 'auto' },
  summaryValueStands: {
    ...type.bodyBold,
    ...numeric,
    color: color.warning,
  },
  summaryUsualStands: { ...type.bodySm, color: color.warning },
  // An answer reads on the page itself, as a chat answers: no box around it.
  answerBlock: { gap: space.sm },
  caret: { color: color.primary },
  answer: { ...type.body, color: color.text },
  rating: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: -space.sm,
    // The first thumb's glyph starts on the answer's left edge.
    marginLeft: -(touch.min - size.iconChip) / 2,
  },
  thumb: {
    width: touch.min,
    height: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rated: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  sources: { ...type.caption, color: color.textMuted, fontWeight: '700', marginBottom: -space.xs },
  kept: { ...type.bodySm, color: color.textMuted },
  save: { alignItems: 'flex-start', gap: space.xs, paddingTop: space.xs },
  saveFailed: { ...type.bodySm, color: color.danger },
  saved: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: touch.min },
  savedLabel: { ...type.bodySm, color: color.textMuted },
});
