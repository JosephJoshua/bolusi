/**
 * "Tanya AI" (docs/ai.md, "Conversations"): an owner or Manajer asks about the business's figures
 * in their own words and follows on from each answer. Every answer sits above the figures it was
 * worded from, so each number can be checked; earlier conversations open from the header. ONLINE
 * ONLY: questions are answered and conversations kept on the server.
 */
import type {
  AssistantControls,
  OpenConversationOutcome,
  Opening as OpeningListed,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import type { AnswerData } from '@bolusi/device/models/assistant/answer';
import type {
  SummaryFindingView,
  SummaryView,
  SummaryWeek,
} from '@bolusi/device/models/assistant/summary';
import type { ChartsFailure, ReminderRefusal } from '@bolusi/device/bootstrap/ai-transport';
import {
  receiptTurns,
  ASSISTANT_EXAMPLES,
  ASSISTANT_QUESTION_MAX,
  askStepText,
  assistantFailure,
  assistantKept,
  endedDrafts,
  forgetQuestion,
  forgottenLater,
  memoryGroups,
  openChoices,
  retriable,
  transcribedText,
  type AnsweredDraft,
  type AnsweredWork,
  voiceFailure,
  voiceListening,
  type AssistantConversation,
  type AssistantMemory,
  type AssistantOutcome,
} from '@bolusi/device/models/assistant/model';
import { openingGreeting, type OpeningPoint } from '@bolusi/device/models/assistant/opening';
import { answerBlocks } from '@bolusi/device/models/assistant/answer';
import type { AssistantReminder } from '@bolusi/device/models/assistant/reminders';
import { t } from '@bolusi/i18n';
import {
  draftReceipt,
  keptFiles,
  keptPhotos,
  useChartSaves,
  useChat,
  type ChatPhotoParts,
  useKeptHistory,
  useLoaded,
  useHeld,
  useMemories,
  useReminders,
  useLearned,
  DraftPlaceContext,
  DraftDropContext,
  useDraftEnds,
  type ChatMemories,
  type DraftEnd,
  useFindingVerdicts,
  useVoice,
  useVoiceLevel,
  type ChartSaveState,
  type KeptHistory,
  type ChatTurn,
  type FindingVerdicts,
  type HeldRecords,
  type LeftChat,
  type Voice,
  type VoiceRecorder,
} from '@bolusi/modules/screen-kit';
import type { ScreenOpener } from '@bolusi/modules/repair';
import { type AiMemory, type AskChoice } from '@bolusi/schemas';
import {
  ActionChip,
  AppShell,
  Banner,
  ChatComposer,
  ConfirmSheet,
  Icon,
  type IconName,
  InlineAction,
  ListRow,
  EmptyState,
  bleedMargins,
  bleedPadding,
  useBleed,
  RowDivider,
  Rows,
  SearchField,
  Section,
  SwitchRow,
  Text,
  TextButton,
  ToggleChip,
  VoicePanel as SharedVoicePanel,
  color,
  numeric,
  radius,
  size,
  space,
  touch,
  type,
  Button,
  ButtonRow,
  useOutOfSight,
} from '@bolusi/ui';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useRoomSizes } from '../chat/room-size.js';
import { AnswerBlocks, AnswerFoot, FindingRecords, type SourceProps } from './AnswerView.js';
import { AskedPhotos, AskedPhotoViewer, StagedPhotos, type PhotosOpen } from './QuestionPhotos.js';
import {
  AskedFiles,
  attachFrom,
  AttachSheet,
  attachSources,
  StagedFiles,
  StagedNotes,
} from './QuestionFiles.js';
import {
  ReminderDraftCard,
  ReminderHeading,
  ReminderList,
  ReminderNews,
  SwitchedReminder,
} from './Reminders.js';

export interface AssistantScreenProps {
  readonly controls: AssistantControls;
  /** The phone's microphone, bound at index.ts; absent where nothing can record. */
  readonly useVoiceRecorder?: (() => VoiceRecorder | undefined) | undefined;
  readonly onClose: () => void;
  /** The phone's camera and gallery; absent, a question carries no photo. */
  readonly photoParts?: ChatPhotoParts | undefined;
  /** The card a drafted piece of work is checked and saved on; absent where none can be. */
  readonly draftCards?: DraftCards | undefined;
  /** Finds the records an answer lists on this phone and opens them; absent, they are only read. */
  readonly records?: HeldRecords | undefined;
  /** Opens the screen an answer is about; absent, it is only told where that is. */
  readonly screenOpener?: ScreenOpener | undefined;
  /** The conversation left to open a record from it, to go on in. */
  readonly left?: LeftChat | undefined;
  /** Opens on this store day's summary (from the evening notification or Beranda). */
  readonly summaryDay?: string | undefined;
  /** Opens the conversation a reminder was told in (from its notification). */
  readonly toldIn?: string | undefined;
  /** The phone has no connection now: said as the screen opens, and asking waits for one. */
  readonly offline?: boolean | undefined;
}

const NO_RECORDER = (): undefined => undefined;
/**
 * The card for a drafted piece of work, or null where this person or device cannot save it.
 * `leave` before going to its record, so Tanya AI opened next goes on in this conversation.
 */
export type DraftCards = (
  draft: AnsweredWork,
  leave: () => void,
  /** Why it is no longer to be saved; undefined while it is. */
  corrected: DraftEnd | undefined,
) => ReactNode;

/** Nowhere to save drafted work: it shows no card. */
const NO_CARDS: DraftCards = () => null;

/** What `opening` holds while today's summary is being counted. */
const SUMMARY_OPENING = 'summary';

export function AssistantScreen({
  controls,
  useVoiceRecorder = NO_RECORDER,
  onClose,
  photoParts,
  draftCards = NO_CARDS,
  records,
  screenOpener,
  left,
  summaryDay,
  toldIn,
  offline = false,
}: AssistantScreenProps): React.JSX.Element {
  const sizes = useRoomSizes();
  const writing = useRef<ScrollView>(null);
  const chat = useChat<AssistantOutcome>({
    ask: controls.ask,
    newId: controls.newAskId,
    keptOf: assistantKept,
    rate: controls.rateTurn,
    maxLength: ASSISTANT_QUESTION_MAX,
    photoQuestion: t('auth.assistant.photo.question'),
    fileQuestion: t('auth.assistant.file.question'),
    photoParts,
  });
  const { photos, files } = chat;
  const attachable = attachSources(photos, files);
  const [attaching, setAttaching] = useState(false);
  const [viewing, setViewing] = useState<PhotosOpen | null>(null);
  const attach = (): void => {
    const [only, ...others] = attachable;
    if (only === undefined) return;
    if (others.length === 0) attachFrom(only, photos, files);
    else setAttaching(true);
  };
  const { question, setQuestion } = chat;
  const verdicts = useFindingVerdicts(controls.judgeFinding);
  // The microphone closes when a lock hides the screen.
  const recorder = useVoiceRecorder();
  const voice = useVoice({
    recorder: useOutOfSight() ? undefined : recorder,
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
  const history = useKeptHistory<AssistantConversation, ChartsFailure>(
    controls.conversations,
    controls.removeConversation,
  );
  const memories = useMemories<AssistantMemory, ChartsFailure>(controls);
  const [forgetting, setForgetting] = useState<Note | null>(null);
  const loadOpening = useHeld<OpeningListed, ChartsFailure>(controls.opening);
  const saves = useChartSaves(controls.saveChart);
  const [opening, setOpening] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [bannerTall, setBannerTall] = useState(0);
  const [removing, setRemoving] = useState<AssistantConversation | null>(null);
  const inMemories = memories.list.state.kind !== 'closed';
  const reminders = useReminders<AssistantReminder, ChartsFailure, ReminderRefusal>(controls);
  const { close: closeReminders } = reminders.list;
  const { saw: sawTold } = reminders;
  const [dropping, setDropping] = useState<AssistantReminder | null>(null);
  const inReminders = reminders.list.state.kind !== 'closed';
  const inHistory = history.state.kind !== 'closed' && !inMemories && !inReminders;
  const reading = inHistory || inMemories || inReminders;

  const load = useCallback(
    (id: string, opened: Promise<OpenConversationOutcome>) => {
      setOpening(id);
      setOpenFailed(null);
      const kept = chat.opening();
      void opened.then((outcome) => {
        setOpening((now) => (now === id ? null : now));
        if (!kept.wanted()) return;
        if (outcome.kind === 'opened') {
          kept.show(
            outcome.id,
            outcome.turns.map(({ photos, files, ...turn }) => ({
              ...turn,
              files: keptFiles(files),
              photos: keptPhotos(photos, (id) => controls.questionPhoto(outcome.id, id)),
              offered: false,
              stopped: false,
              step: null,
              written: '',
            })),
          );
          history.close();
          closeReminders();
          sawTold(outcome.id);
        } else {
          setOpenFailed(
            outcome.kind === 'gone'
              ? t('auth.assistant.history.gone')
              : assistantFailure(outcome.kind),
          );
          if (outcome.kind === 'gone') {
            history.gone(id);
            history.open();
          }
        }
      });
    },
    [chat, closeReminders, controls, history, sawTold],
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
    if (started.current) return;
    started.current = true;
    const last = left?.take() ?? null;
    if (summaryDay !== undefined) openSummary(summaryDay);
    else if (toldIn !== undefined) open(toldIn);
    else if (last !== null && !chat.resumed) open(last);
  }, [chat.resumed, left, open, openSummary, summaryDay, toldIn]);
  const { conversationId } = chat;
  const drafts = useDraftEnds(
    useMemo(() => endedDrafts(chat.turns), [chat.turns]),
    useCallback(
      async (turnId: string) => {
        if (conversationId === null) return 'failed';
        const how = await controls.dropDraft(conversationId, turnId);
        return how === 'dropped' || how === 'offline' ? how : 'failed';
      },
      [controls, conversationId],
    ),
  );
  const later = useMemo(() => forgottenLater(chat.turns), [chat.turns]);
  const heldRecords = useMemo((): HeldRecords | undefined => {
    if (records === undefined) return undefined;
    const { lookup, opener, openMessage } = records;
    return {
      lookup,
      ...(opener === undefined
        ? {}
        : {
            opener: {
              kinds: opener.kinds,
              open: (record) => {
                left?.keep(conversationId);
                opener.open(record);
              },
            },
          }),
      ...(openMessage === undefined
        ? {}
        : {
            openMessage: (message) => {
              left?.keep(conversationId);
              openMessage(message);
            },
          }),
    };
  }, [conversationId, left, records]);
  // Back from a screen an answer opened is on that answer again.
  const openingScreen = useMemo((): ScreenOpener | undefined => {
    if (screenOpener === undefined) return undefined;
    return (screen) => {
      const open = screenOpener(screen);
      if (open === undefined) return undefined;
      return () => {
        left?.keep(conversationId);
        open();
      };
    };
  }, [conversationId, left, screenOpener]);

  const banner =
    openFailed !== null ? (
      <Banner variant="danger" message={openFailed} testID="assistant-open-failed" />
    ) : offline ? (
      <Banner variant="warning" message={assistantFailure('offline')} testID="assistant-offline" />
    ) : undefined;

  return (
    <AppShell
      title={
        inMemories
          ? t('auth.assistant.memory.title')
          : inReminders
            ? t('auth.assistant.reminder.title')
            : inHistory
              ? t('auth.assistant.history.title')
              : t('auth.assistant.title')
      }
      titleVariant="detail"
      onBack={
        inMemories
          ? memories.list.close
          : inReminders
            ? closeReminders
            : inHistory
              ? history.close
              : onClose
      }
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={
        reading ? (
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
        banner === undefined ? undefined : (
          <View onLayout={(event) => setBannerTall(event.nativeEvent.layout.height)}>{banner}</View>
        )
      }
      bottomAction={
        reading ? undefined : (
          // No taller than the room over the keyboard: the end, with its button, is what shows.
          <ScrollView
            ref={writing}
            style={{ maxHeight: sizes.writing(banner === undefined ? 0 : bannerTall) }}
            contentContainerStyle={styles.composerStack}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onContentSizeChange={() => writing.current?.scrollToEnd({ animated: false })}
            onLayout={() => writing.current?.scrollToEnd({ animated: false })}
            testID="assistant-writing"
          >
            {voiceProblem === null ? null : (
              <Banner
                variant="danger"
                message={voiceProblem}
                actionLabel={t('core.action.retry')}
                onAction={voice.start}
                testID="assistant-voice-problem"
              />
            )}
            <StagedPhotos
              photos={photos}
              onOpen={(index) => setViewing({ photos: photos.staged, index })}
            />
            <StagedFiles files={files} />
            <StagedNotes photos={photos} files={files} full={chat.full} long={chat.long} />
            {voice.busy ? (
              <VoicePanel voice={voice} />
            ) : (
              <ChatComposer
                value={chat.question}
                onChangeText={(text) => {
                  chat.setQuestion(text);
                  voice.dismiss();
                }}
                placeholder={t(
                  !chat.asking && openChoices(chat.turns).length > 0
                    ? 'auth.assistant.choice.own'
                    : 'auth.assistant.placeholder',
                )}
                accessibilityLabel={t('auth.assistant.field')}
                maxLength={ASSISTANT_QUESTION_MAX}
                onSend={chat.submit}
                canSend={chat.canAsk && !offline}
                send={t('auth.assistant.send')}
                stop={
                  chat.asking ? { label: t('auth.assistant.stop'), onPress: chat.stop } : undefined
                }
                speak={
                  voice.available && !chat.asking && !offline
                    ? { label: t('auth.assistant.voice.speak'), onPress: voice.start }
                    : undefined
                }
                attach={
                  attachable.length === 0 || offline
                    ? undefined
                    : attachable.includes('document')
                      ? {
                          icon: 'attachment',
                          label: t('auth.assistant.file.add'),
                          onPress: attach,
                        }
                      : { icon: 'camera', label: t('auth.chat.photo.add'), onPress: attach }
                }
                testID="assistant-composer"
              />
            )}
          </ScrollView>
        )
      }
      overlay={
        viewing !== null ? (
          <AskedPhotoViewer open={viewing} onClose={() => setViewing(null)} />
        ) : attaching ? (
          <AttachSheet
            sources={attachable}
            onPick={(source) => {
              setAttaching(false);
              attachFrom(source, photos, files);
            }}
            onClose={() => setAttaching(false)}
          />
        ) : forgetting !== null ? (
          <ConfirmSheet
            title={t('auth.assistant.memory.confirm')}
            message={forgetQuestion(forgetting)}
            confirmLabel={t('auth.assistant.memory.forget')}
            tone="destructive"
            onConfirm={() => {
              memories.forget(forgetting.id);
              setForgetting(null);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setForgetting(null)}
            testID="assistant-confirm-forget"
          />
        ) : dropping !== null ? (
          <ConfirmSheet
            title={t('auth.assistant.reminder.confirm')}
            message={t('auth.assistant.reminder.confirmBody', { title: dropping.title })}
            confirmLabel={t('core.action.delete')}
            tone="destructive"
            onConfirm={() => {
              reminders.remove(dropping.id);
              setDropping(null);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setDropping(null)}
            testID="assistant-confirm-reminder"
          />
        ) : drafts.asked !== null ? (
          <ConfirmSheet
            title={t('auth.assistant.dropConfirm')}
            message={t('auth.assistant.dropConfirmBody')}
            confirmLabel={t('auth.assistant.drop')}
            tone="destructive"
            onConfirm={drafts.drop}
            cancelLabel={t('core.action.back')}
            onCancel={drafts.keep}
            testID="assistant-confirm-drop"
          />
        ) : removing === null ? undefined : (
          <ConfirmSheet
            title={t('auth.assistant.history.confirmDelete')}
            message={t('auth.assistant.history.confirmDeleteBody')}
            confirmLabel={t('core.action.delete')}
            tone="destructive"
            onConfirm={() => {
              history.remove(removing.id);
              if (removing.id === chat.conversationId) {
                chat.stop();
                chat.reset();
              }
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
      {inMemories ? (
        <MemoryList memories={memories} onForget={setForgetting} />
      ) : inReminders ? (
        <ReminderList
          reminders={reminders}
          opening={opening}
          onAsk={(question) => {
            closeReminders();
            history.close();
            chat.reset();
            chat.ask(question);
          }}
          onOpenTold={open}
          onRemove={setDropping}
        />
      ) : inHistory ? (
        <HistoryList
          history={history}
          opening={opening}
          onOpen={open}
          onRemove={setRemoving}
          onOpenMemories={memories.list.open}
          onOpenReminders={reminders.list.open}
        />
      ) : (
        <Conversation
          turns={chat.turns}
          asking={chat.asking}
          offline={offline}
          onAsk={chat.ask}
          onAgain={chat.again}
          onOpenPhotos={setViewing}
          onRate={chat.rate}
          draftCards={(answered) => {
            const { draft, turnId } = answered;
            const ended = drafts.endOf(turnId);
            if (draft.kind === 'newer') {
              return ended === undefined ? (
                <View style={styles.newer}>
                  <Icon name="warning" size={size.iconInline} color={color.warning} />
                  <Text style={styles.newerText}>{t('auth.assistant.newerDraft')}</Text>
                </View>
              ) : null;
            }
            const within = (card: ReactNode): ReactNode => (
              <DraftDropContext.Provider
                value={
                  turnId === null || draft.kind === 'repair.message' ? null : drafts.dropOf(turnId)
                }
              >
                {card}
              </DraftDropContext.Provider>
            );
            if (draft.kind !== 'assistant.reminder') {
              const receipt = draftReceipt(receiptTurns(chat.turns), { ...answered, draft });
              return within(
                draftCards(
                  { ...answered, draft, receipt },
                  () => left?.keep(conversationId),
                  ended,
                ),
              );
            }
            return turnId === null
              ? null
              : within(
                  <ReminderDraftCard
                    draft={draft}
                    turnId={turnId}
                    corrected={ended}
                    reminders={reminders}
                  />,
                );
          }}
          news={<ReminderNews news={reminders.news} onOpen={open} />}
          isWaiting={(one) => isAsked(one, memories)}
          switched={(id) => <SwitchedReminder id={id} reminders={reminders} />}
          remembered={(one, main) => (
            <Remembered
              memory={one}
              memories={memories}
              // Once something waits to be sent, sending it is.
              main={main && !chat.canAsk}
              gone={later.has(one.id)}
              onForget={() => setForgetting(one)}
            />
          )}
          loadOpening={loadOpening}
          loadLearned={controls.memories}
          onSawLearned={controls.sawMemories}
          loading={opening !== null && opening !== SUMMARY_OPENING}
          onOpenSummary={() => openSummary()}
          summaryOpening={opening === SUMMARY_OPENING}
          verdicts={verdicts}
          records={heldRecords}
          screenOpener={openingScreen}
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

const TOPIC_ICONS = {
  repair: 'repair',
  purchasing: 'bill',
  inventory: 'parts',
  money: 'money',
} as const satisfies Record<OpeningPoint['topic'], IconName>;

/**
 * What Tanya AI says first, a titled section for each kind: what needs a look in the stores now,
 * each a tap from its question, what their reminders told, what waits for this owner's yes, what was
 * just remembered, then questions to start from. Where nothing can be counted, only the questions.
 */
function Opening({
  load,
  loadLearned,
  onSawLearned,
  learnedNote,
  isWaiting,
  news: told,
  onAsk,
  onOpenSummary,
  summaryOpening,
}: {
  readonly load: AssistantControls['opening'];
  readonly loadLearned: AssistantControls['memories'];
  readonly onSawLearned: AssistantControls['sawMemories'];
  readonly learnedNote: (memory: Note, main: boolean) => ReactNode;
  /** Not answered yet by this owner. */
  readonly isWaiting: (memory: Note) => boolean;
  /** What their reminders told since they last looked. */
  readonly news: ReactNode;
  readonly onAsk: (question: string) => void;
  readonly onOpenSummary: () => void;
  readonly summaryOpening: boolean;
}): React.JSX.Element {
  const { state } = useLoaded<OpeningListed, ChartsFailure>(load);
  const { loading, learned } = useLearned(loadLearned, onSawLearned, state.kind !== 'loading');
  const proposals = learned.filter(isWaiting);
  const news = learned.filter((one) => !isWaiting(one));
  const opening = state.kind === 'listed' ? state.opening : null;
  const points = opening?.points ?? [];
  const summary = (
    <Suggestion
      icon="summary"
      label={t('auth.assistant.summary.open')}
      onPress={onOpenSummary}
      busy={summaryOpening}
      testID="assistant-summary-open"
    />
  );
  return (
    <View testID="assistant-examples">
      <View style={styles.openingSaid} accessibilityLiveRegion="polite">
        <Text style={styles.openingGreeting} accessibilityRole="header">
          {openingGreeting(Date.now())}
        </Text>
        {state.kind === 'loading' ? (
          <View style={styles.asking}>
            <ActivityIndicator size="small" color={color.primary} />
            <Text style={styles.muted}>{t('auth.assistant.opening.checking')}</Text>
          </View>
        ) : points.length > 0 ? null : (
          <Text style={styles.answer}>
            {opening?.quiet === true
              ? t('auth.assistant.opening.nothing')
              : t('auth.assistant.welcome')}
          </Text>
        )}
        {state.kind === 'loading' ? null : <View style={styles.openingSummary}>{summary}</View>}
      </View>
      {state.kind === 'loading' ? null : told}
      {points.length === 0 ? null : (
        <Section
          title={t('auth.assistant.summary.looks')}
          action={
            opening?.more !== true ? undefined : (
              <TextButton
                label={t('auth.assistant.opening.more')}
                onPress={onOpenSummary}
                disabled={summaryOpening}
                testID="assistant-points-more"
              />
            )
          }
          testID="assistant-points"
        >
          <Rows style={styles.card}>
            {points.map((point) => (
              <Pressable
                key={point.key}
                accessibilityRole="button"
                onPress={() => onAsk(point.question)}
                style={({ pressed }) => [styles.point, pressed ? styles.pressed : null]}
                testID="assistant-point"
              >
                <Icon
                  name={TOPIC_ICONS[point.topic]}
                  size={size.iconInline}
                  color={color.warning}
                />
                <View style={styles.summaryLookText}>
                  <Text style={styles.summaryLookValue}>{point.text}</Text>
                  {point.detail === null ? null : <Text style={styles.muted}>{point.detail}</Text>}
                </View>
              </Pressable>
            ))}
          </Rows>
        </Section>
      )}
      {state.kind === 'loading' || proposals.length === 0 ? null : (
        <Section title={t('auth.assistant.opening.approval')} testID="assistant-proposals">
          <Rows style={styles.card}>
            {proposals.map((one) => (
              <View key={one.id} style={styles.noteRow}>
                {learnedNote(one, true)}
              </View>
            ))}
          </Rows>
        </Section>
      )}
      {state.kind === 'loading' || news.length === 0 ? null : (
        <Section title={t('auth.assistant.opening.learned')} testID="assistant-learned">
          <Rows style={styles.card}>
            {news.map((one) => (
              <View key={one.id} style={styles.noteRow}>
                {learnedNote(one, true)}
              </View>
            ))}
          </Rows>
        </Section>
      )}
      {state.kind === 'loading' || loading ? null : (
        <Section title={t('auth.assistant.opening.examples')}>
          <View style={styles.suggestions}>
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
        </Section>
      )}
    </View>
  );
}

function Conversation({
  loadOpening,
  loadLearned,
  onSawLearned,
  loading,
  turns,
  asking,
  offline,
  onAsk,
  onAgain,
  onOpenPhotos,
  onRate,
  draftCards,
  switched,
  remembered,
  isWaiting,
  news,
  onOpenSummary,
  summaryOpening,
  verdicts,
  records,
  screenOpener,
  figureFooter,
}: SourceProps & {
  readonly turns: readonly ChatTurn<AssistantOutcome>[];
  readonly asking: boolean;
  readonly offline: boolean;
  readonly onAsk: (question: string) => void;
  /** Asks one of the turns again, by its key. */
  readonly onAgain: (key: string) => void;
  readonly onOpenPhotos: (open: PhotosOpen) => void;
  readonly onRate: (key: string, helpful: boolean) => void;
  readonly draftCards: (draft: AnsweredDraft) => ReactNode;
  readonly switched: (reminderId: string) => ReactNode;
  readonly remembered: (memory: Note, main: boolean) => ReactNode;
  readonly isWaiting: (memory: Note) => boolean;
  readonly news: ReactNode;
  readonly loadOpening: AssistantControls['opening'];
  readonly loadLearned: AssistantControls['memories'];
  readonly onSawLearned: AssistantControls['sawMemories'];
  /** A kept conversation is on its way: nothing is said before it. */
  readonly loading: boolean;
  readonly onOpenSummary: () => void;
  readonly summaryOpening: boolean;
  readonly verdicts: FindingVerdicts;
}): React.JSX.Element {
  const scroller = useRef<ScrollView>(null);
  // The latest question and its answer take at least the whole view, so a new question can sit at
  // its top with "Memeriksa…" under it, and the answer then reads down from there. It stays there
  // while the cards of the questions before it take their height, until the person touches the page.
  const [viewport, setViewport] = useState(0);
  const asked = turns.length;
  const scrollTo = useRef<number | null>(null);
  useEffect(() => {
    scrollTo.current = asked - 1;
  }, [asked]);
  const last = turns[turns.length - 1];
  // An answer that drafted one thing is read to its end, so the button that saves it is in view.
  // Several are read from the top: at the end, the first would be missed.
  const drafted =
    last?.outcome?.kind === 'answered' && !last.hidden && last.outcome.answer.drafts.length === 1
      ? last.key
      : null;
  const revealed = useRef<string | null>(null);
  // Its card takes its height once this device has read what became of the draft.
  const reveal = (): void => {
    if (drafted === null || revealed.current === drafted) return;
    revealed.current = drafted;
    scrollTo.current = null;
    scroller.current?.scrollToEnd({ animated: true });
  };
  const followUps =
    last?.outcome?.kind === 'answered' && !last.hidden ? last.outcome.answer.followUps : [];
  const choices = asking ? [] : openChoices(turns);
  return (
    <ScrollView
      ref={scroller}
      style={styles.scroll}
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      onLayout={(event) => setViewport(event.nativeEvent.layout.height)}
      onTouchStart={() => {
        scrollTo.current = null;
      }}
      testID="assistant-conversation"
    >
      {turns.length > 0 || loading ? null : (
        <Opening
          load={loadOpening}
          loadLearned={loadLearned}
          onSawLearned={onSawLearned}
          learnedNote={remembered}
          isWaiting={isWaiting}
          news={news}
          onAsk={onAsk}
          onOpenSummary={onOpenSummary}
          summaryOpening={summaryOpening}
        />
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
              if (index > 0) {
                scroller.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: true });
              }
            }}
          >
            <Turn
              turn={turn}
              asking={asking}
              onAgain={() => onAgain(turn.key)}
              onOpenPhotos={onOpenPhotos}
              onRate={(helpful) => onRate(turn.key, helpful)}
              draftCards={draftCards}
              onDraftShown={latest ? reveal : undefined}
              switched={switched}
              remembered={remembered}
              verdicts={verdicts}
              records={records}
              screenOpener={screenOpener}
              figureFooter={figureFooter}
            />
            {!latest || choices.length === 0 ? null : (
              <Choices choices={choices} onAnswer={onAsk} disabled={offline} />
            )}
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
  return (
    <SharedVoicePanel
      recording={voice.state.kind === 'recording'}
      level={level}
      state={voice.state.kind}
      title={
        voice.state.kind === 'recording'
          ? voiceListening(voice.state.seconds)
          : voice.state.kind === 'writing'
            ? t('auth.assistant.voice.writing')
            : t('auth.assistant.voice.speak')
      }
      hint={t('auth.assistant.voice.limit')}
      cancel={{ label: t('auth.assistant.voice.cancel'), onPress: voice.cancel }}
      done={{ label: t('auth.assistant.voice.done'), onPress: voice.finish }}
      testID="assistant-voice"
    />
  );
}

/** The answers to a question back, each a tap: its best guess first. Writing one's own always works. */
function Choices({
  choices,
  onAnswer,
  disabled,
}: {
  readonly choices: readonly AskChoice[];
  readonly onAnswer: (label: string) => void;
  readonly disabled: boolean;
}): React.JSX.Element {
  return (
    <View style={styles.choices} testID="assistant-choices">
      {choices.map((choice, at) => (
        <Pressable
          key={choice.label}
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => onAnswer(choice.label)}
          style={({ pressed }) => [
            styles.choice,
            at === 0 ? styles.bestChoice : null,
            pressed ? styles.pressed : null,
            disabled ? styles.choiceOff : null,
          ]}
          testID={`assistant-choice-${String(at)}`}
        >
          <View style={styles.summaryLookIcon}>
            <Icon name="followUp" size={size.iconChip} color={color.primary} />
          </View>
          <View style={styles.summaryLookText}>
            <View style={styles.choiceTop}>
              <Text style={styles.choiceLabel}>{choice.label}</Text>
              {at > 0 ? null : (
                <View style={styles.suggested}>
                  <Text style={styles.suggestedLabel}>{t('auth.assistant.choice.suggested')}</Text>
                </View>
              )}
            </View>
            {choice.why === undefined ? null : <Text style={styles.muted}>{choice.why}</Text>}
          </View>
        </Pressable>
      ))}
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
  onAgain,
  onOpenPhotos,
  onRate,
  draftCards,
  onDraftShown,
  switched,
  remembered,
  verdicts,
  records,
  screenOpener,
  figureFooter,
}: SourceProps & {
  readonly turn: ChatTurn<AssistantOutcome>;
  readonly asking: boolean;
  readonly onAgain: () => void;
  readonly onOpenPhotos: (open: PhotosOpen) => void;
  readonly onRate: (helpful: boolean) => void;
  readonly draftCards: (draft: AnsweredDraft) => ReactNode;
  readonly onDraftShown?: (() => void) | undefined;
  readonly switched: (reminderId: string) => ReactNode;
  readonly remembered: (memory: Note, main: boolean) => ReactNode;
  readonly verdicts: FindingVerdicts;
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
          records={records}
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
      {turn.reminded !== null ? (
        <ReminderHeading title={turn.question} at={turn.reminded} />
      ) : (
        <>
          <AskedPhotos
            photos={turn.photos}
            onOpen={(index) => onOpenPhotos({ photos: turn.photos, index })}
          />
          <AskedFiles files={turn.files} />
          <View style={styles.asked}>
            <Text style={styles.askedText} testID="assistant-asked">
              {turn.question}
            </Text>
          </View>
        </>
      )}
      {outcome === null ? (
        turn.stopped ? (
          <InlineAction
            action={
              asking ? null : (
                <TextButton
                  label={t('auth.assistant.askAgain')}
                  icon="retry"
                  onPress={onAgain}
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
          {...(asking || !retriable(outcome.kind)
            ? {}
            : { actionLabel: t('auth.assistant.askAgain'), onAction: onAgain })}
          testID="assistant-failure"
        />
      ) : turn.hidden ? (
        <Text style={styles.muted}>{t('auth.assistant.hidden')}</Text>
      ) : (
        <>
          <View style={styles.blocks} testID="assistant-answer">
            {outcome.answer.blocks.length === 0 ? (
              <Text style={styles.answer}>{t('auth.assistant.noAnswer')}</Text>
            ) : (
              <AnswerBlocks
                blocks={outcome.answer.blocks}
                records={records}
                screenOpener={screenOpener}
                figureFooter={(key, spec) => figureFooter(`${turn.key}:${key}`, spec)}
              />
            )}
          </View>
          {outcome.answer.drafts.map((draft, index, all) => {
            const card = draftCards(draft);
            return card === null ? null : (
              <View
                key={draft.key}
                onLayout={(event) => {
                  if (event.nativeEvent.layout.height > 0) onDraftShown?.();
                }}
                testID="assistant-draft"
              >
                <DraftPlaceContext.Provider value={{ at: index + 1, of: all.length }}>
                  {card}
                </DraftPlaceContext.Provider>
              </View>
            );
          })}
          {outcome.answer.switched.map((id) => (
            <Fragment key={id}>{switched(id)}</Fragment>
          ))}
          {outcome.answer.remembered.map((one) => (
            <Fragment key={one.id}>{remembered(one, false)}</Fragment>
          ))}
          {/* Rated once the whole answer, its lists and charts too, has been read. */}
          <AnswerFoot
            sources={outcome.answer.others}
            rating={
              // A question back is answered, not rated.
              outcome.answer.turnId === null || outcome.answer.choices.length > 0 ? null : (
                <Rating helpful={turn.helpful} onRate={onRate} />
              )
            }
            records={records}
            screenOpener={screenOpener}
            figureFooter={(key, spec) => figureFooter(`${turn.key}:${key}`, spec)}
          />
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
    <View style={styles.blocks} testID="assistant-writing">
      <AnswerBlocks
        blocks={answerBlocks(turn.written, [], true)}
        writing
        records={undefined}
        screenOpener={undefined}
        figureFooter={() => null}
      />
    </View>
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
  records,
  footer,
}: {
  readonly title: string;
  readonly summary: SummaryView;
  readonly verdicts: FindingVerdicts;
  readonly records: SourceProps['records'];
  readonly footer: React.ReactNode;
}): React.JSX.Element {
  return (
    <View style={styles.answerBlock} testID="assistant-summary">
      <Text style={styles.summaryTitle} accessibilityRole="header">
        {title}
      </Text>
      {summary.week === null ? null : (
        <View style={styles.summarySection} testID="assistant-week">
          <Text style={styles.summaryHeading}>
            {summary.week.heading}
            {summary.week.findings.length === 0 ? null : (
              <Text style={styles.foundNote}>{` · ${t('auth.assistant.summary.foundNote')}`}</Text>
            )}
          </Text>
          <WeekFindings week={summary.week} verdicts={verdicts} records={records} />
        </View>
      )}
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

/** What the weekly check found: the most important ones, and the rest behind one press. */
function WeekFindings({
  week,
  verdicts,
  records,
}: {
  readonly week: SummaryWeek;
  readonly verdicts: FindingVerdicts;
  readonly records: SourceProps['records'];
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      {(open ? [...week.findings, ...week.more] : week.findings).map((finding) => (
        <Finding
          key={finding.key}
          finding={finding}
          title={finding.title}
          sources={finding.sources}
          records={records}
          verdicts={verdicts}
        />
      ))}
      {week.more.length === 0 ? null : (
        <TextButton
          label={
            open
              ? t('auth.assistant.list.less')
              : t('auth.assistant.summary.week.more', { count: week.more.length })
          }
          icon={open ? 'collapse' : 'expand'}
          onPress={() => setOpen(!open)}
          edge="start"
          testID="assistant-week-more"
        />
      )}
      {week.note === null ? null : <Text style={styles.answer}>{week.note}</Text>}
    </>
  );
}

/** One thing AI found, in its words, the person's word on it, and the records it was found in. */
function Finding({
  finding,
  verdicts,
  title = null,
  sources = [],
  records,
}: {
  readonly finding: SummaryFindingView;
  readonly verdicts: FindingVerdicts;
  /** What stood out, where it is said apart from the rest. */
  readonly title?: string | null;
  readonly sources?: readonly AnswerData[];
  readonly records?: SourceProps['records'];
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
          {title === null ? null : <Text style={styles.summaryLookValue}>{title}</Text>}
          <Text style={styles.answer}>{finding.text}</Text>
        </View>
        {sources.length === 0 ? null : <FindingRecords sources={sources} records={records} />}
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

type Remembering = ChatMemories<AssistantMemory, ChartsFailure>;

/** A note as an answer or the list has it. */
type Note = AiMemory & {
  readonly habit?: boolean;
  /** Said under "Baru diingat", which names what it is. */
  readonly fresh?: boolean;
};

/** Having a note forgotten. */
function ForgetButton({
  note,
  onForget,
}: {
  readonly note: Note;
  readonly onForget: () => void;
}): React.JSX.Element {
  return (
    <TextButton
      label={t('auth.assistant.memory.forget')}
      accessibilityLabel={t('auth.assistant.memory.forgetOne', { text: note.text })}
      edge="end"
      onPress={onForget}
      testID="assistant-forget"
    />
  );
}

/** An owner's no or yes to a note for everyone. */
function ProposalAnswer({
  note,
  memories,
  main = false,
}: {
  readonly note: Note;
  readonly memories: Remembering;
  /** Whether "Setujui" is the page's main action; in the chat, sending is. */
  readonly main?: boolean;
}): React.JSX.Element {
  return (
    <ButtonRow>
      <Button
        variant="secondary"
        size="compact"
        label={t('auth.assistant.memory.decline')}
        accessibilityLabel={t('auth.assistant.memory.declineOne', { text: note.text })}
        onPress={() => memories.forget(note.id)}
        testID="assistant-decline"
      />
      <Button
        variant={main ? 'primary' : 'secondary'}
        size="compact"
        label={t('auth.assistant.memory.share')}
        accessibilityLabel={t('auth.assistant.memory.shareOne', { text: note.text })}
        onPress={() => memories.share(note.id)}
        testID="assistant-share"
      />
    </ButtonRow>
  );
}

/** Why a note stands as it was. */
function NoteFailure({
  id,
  memories,
}: {
  readonly id: string;
  readonly memories: Remembering;
}): React.JSX.Element | null {
  const failed = memories.failed(id);
  if (failed === null) return null;
  return (
    <Text style={styles.saveFailed} accessibilityLiveRegion="polite">
      {t(failed === 'share' ? 'auth.assistant.memory.shareFailed' : 'auth.assistant.memory.failed')}
    </Text>
  );
}

/** Everything Tanya AI remembers for the person and the business, and whether it learns by itself. */
function MemoryList({
  memories,
  onForget,
}: {
  readonly memories: Remembering;
  readonly onForget: (memory: Note) => void;
}): React.JSX.Element {
  const { state } = memories.list;
  const bleed = useBleed();
  return (
    <ScrollView
      style={[styles.scroll, bleedMargins(bleed)]}
      contentContainerStyle={[styles.page, bleedPadding(bleed)]}
      testID="assistant-memories"
    >
      {state.kind === 'closed' || state.kind === 'loading' ? (
        <View style={styles.asking}>
          <ActivityIndicator size="small" color={color.primary} />
          <Text style={styles.muted}>{t('auth.assistant.memory.loading')}</Text>
        </View>
      ) : state.kind !== 'listed' ? (
        <Banner
          variant={state.kind === 'offline' ? 'warning' : 'danger'}
          message={assistantFailure(state.kind)}
        />
      ) : (
        <>
          {memories.learns === null ? null : (
            <View>
              <SwitchRow
                label={t('auth.assistant.memory.learns')}
                caption={t(
                  memories.learns
                    ? 'auth.assistant.memory.learnsHint'
                    : 'auth.assistant.memory.learnsOff',
                )}
                value={memories.learns}
                onValueChange={memories.setLearns}
                testID="assistant-learns"
              />
              {memories.learnsFailed ? (
                <Text style={styles.saveFailed} accessibilityLiveRegion="polite">
                  {t('auth.assistant.memory.learnsFailed')}
                </Text>
              ) : null}
            </View>
          )}
          {state.items.length === 0 ? (
            <EmptyState
              title={t('auth.assistant.memory.empty')}
              hint={t('auth.assistant.memory.example')}
              testID="assistant-memories-empty"
            />
          ) : (
            memoryGroups(state.items).map((group) => (
              <View key={group.key}>
                <Text style={styles.memoryTitle} accessibilityRole="header">
                  {group.title}
                </Text>
                <Text style={styles.kept}>{group.hint}</Text>
                <Rows>
                  {group.items.map((memory) => (
                    <View key={memory.id} style={styles.memory} testID="assistant-memory">
                      <View style={styles.memoryText}>
                        <Text style={styles.answer}>{memory.text}</Text>
                        <InlineAction
                          action={
                            memory.forgettable && !memory.proposed ? (
                              <ForgetButton note={memory} onForget={() => onForget(memory)} />
                            ) : null
                          }
                        >
                          <Text style={styles.muted}>{memory.when}</Text>
                        </InlineAction>
                        <NoteFailure id={memory.id} memories={memories} />
                      </View>
                      {memory.proposed ? (
                        <ProposalAnswer note={memory} memories={memories} main />
                      ) : null}
                    </View>
                  ))}
                </Rows>
              </View>
            ))
          )}
        </>
      )}
    </ScrollView>
  );
}

/** What was remembered, said where it was, so nothing is kept unseen, with a way to take it back. */
function Remembered({
  memory,
  memories,
  gone = false,
  main,
  onForget,
}: {
  readonly memory: Note;
  readonly memories: Remembering;
  /** A later answer here forgot it, or remembered it anew. */
  readonly gone?: boolean | undefined;
  /** Whether a yes to it is the page's main action. */
  readonly main: boolean;
  readonly onForget: () => void;
}): React.JSX.Element {
  const forgotten = gone || memories.forgotten(memory.id);
  const label = rememberedLabel(memory, memories, forgotten);
  const asked = isAsked(memory, memories) && !gone;
  return (
    <View style={styles.learned} testID="assistant-remembered">
      <InlineAction
        action={forgotten || asked ? null : <ForgetButton note={memory} onForget={onForget} />}
      >
        <View style={styles.remembered}>
          <View style={styles.summaryLookIcon}>
            <Icon
              name={forgotten ? 'forgotten' : asked ? 'ask' : 'remembered'}
              size={size.iconInline}
              color={forgotten ? color.textMuted : color.primary}
            />
          </View>
          <Text style={styles.rememberedText} accessibilityLiveRegion="polite">
            {label === null ? null : <Text style={styles.rememberedLabel}>{`${label}\n`}</Text>}
            <Text style={forgotten ? styles.struck : null}>{memory.text}</Text>
          </Text>
        </View>
        {forgotten ? null : <NoteFailure id={memory.id} memories={memories} />}
      </InlineAction>
      {asked ? <ProposalAnswer note={memory} memories={memories} main={main} /> : null}
    </View>
  );
}

/** Waiting for this owner's yes before it is used for everyone. */
const isAsked = (note: Note, memories: Remembering): boolean =>
  note.proposed === true && !memories.shared(note.id) && !memories.forgotten(note.id);

const rememberedLabel = (note: Note, memories: Remembering, forgotten: boolean): string | null => {
  if (forgotten) {
    return t(
      note.proposed === true && !memories.shared(note.id)
        ? 'auth.assistant.memory.declined'
        : 'auth.assistant.memory.forgotten',
    );
  }
  if (isAsked(note, memories)) return t('auth.assistant.memory.proposed');
  if (note.shared === true) return t('auth.assistant.memory.keptAll');
  return note.fresh === true ? null : t('auth.assistant.memory.kept');
};

function HistoryList({
  history,
  opening,
  onOpen,
  onRemove,
  onOpenMemories,
  onOpenReminders,
}: {
  readonly history: KeptHistory<AssistantConversation, ChartsFailure>;
  readonly opening: string | null;
  readonly onOpen: (id: string) => void;
  readonly onRemove: (conversation: AssistantConversation) => void;
  readonly onOpenMemories: () => void;
  readonly onOpenReminders: () => void;
}): React.JSX.Element {
  const state = history.state;
  const bleed = useBleed();
  return (
    <ScrollView
      style={[styles.scroll, bleedMargins(bleed)]}
      contentContainerStyle={[styles.page, bleedPadding(bleed)]}
      testID="assistant-history-list"
    >
      <View style={bleedMargins(bleed)}>
        <ListRow
          leading={<Icon name="notifications" size={size.iconInline} color={color.primary} />}
          primaryText={t('auth.assistant.reminder.title')}
          secondaryText={t('auth.assistant.reminder.entry')}
          emphasis
          onPress={onOpenReminders}
          showChevron
          bleed={bleed}
          testID="assistant-reminders-open"
        />
        <RowDivider />
        <ListRow
          leading={<Icon name="remembered" size={size.iconInline} color={color.primary} />}
          primaryText={t('auth.assistant.memory.title')}
          secondaryText={t('auth.assistant.memory.entry')}
          emphasis
          onPress={onOpenMemories}
          showChevron
          bleed={bleed}
          testID="assistant-memories-open"
        />
        <RowDivider />
      </View>
      <Section first title={t('auth.assistant.history.list')}>
        <View style={styles.historyList}>
          {history.search === '' && state.kind === 'listed' && state.items.length === 0 ? null : (
            <SearchField
              value={history.search}
              onChangeText={history.setSearch}
              placeholder={t('auth.assistant.history.search')}
              accessibilityLabel={t('auth.assistant.history.search')}
              clearLabel={t('core.action.clearSearch')}
              testID="assistant-history-search"
            />
          )}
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
          ) : state.items.length === 0 ? (
            <Text style={styles.muted} testID="assistant-history-empty">
              {t(
                history.searched === ''
                  ? 'auth.assistant.history.empty'
                  : 'auth.assistant.history.noMatch',
              )}
            </Text>
          ) : (
            <Rows style={bleedMargins(bleed)}>
              {state.items.map((conversation) => (
                <ListRow
                  bleed={bleed}
                  key={conversation.id}
                  primaryText={conversation.title}
                  secondaryText={
                    conversation.found === null
                      ? conversation.when
                      : `${conversation.found}\n${conversation.when}`
                  }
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
            </Rows>
          )}
          {state.kind === 'listed' && history.hasMore ? (
            <Button
              variant="secondary"
              label={t('auth.assistant.history.more')}
              busy={history.loadingMore}
              onPress={history.more}
              testID="assistant-history-more"
            />
          ) : null}
        </View>
      </Section>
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
  // At the bar's bare end: the last button stops where the content under it does.
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginRight: space.md,
  },
  // To the shell's lines, its room inside, so what scrolls is cut at the line, not short of it.
  scroll: { flex: 1, marginVertical: -space.lg },
  // A readable column on a tablet; the phone fills it.
  page: {
    paddingTop: space.lg + space.md,
    paddingBottom: space.lg * 2,
    gap: space.xl,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  composerStack: { gap: space.sm },
  openingSaid: { gap: space.xs },
  openingGreeting: { ...type.title, color: color.text },
  openingSummary: { marginTop: space.md },
  card: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
    overflow: 'hidden',
  },
  point: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: touch.min,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
  },
  historyList: { gap: space.md },
  noteRow: { paddingVertical: space.md, paddingHorizontal: space.md },
  // Close under the question they answer.
  choices: { gap: space.sm, marginTop: space.md - space.xl },
  choice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    minHeight: touch.min,
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  bestChoice: { borderColor: color.primary, backgroundColor: color.infoBg },
  choiceOff: { opacity: 0.5 },
  // "Disarankan" drops under a label it does not fit beside.
  choiceTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm },
  choiceLabel: { ...type.bodyBold, color: color.text, flexShrink: 1 },
  suggested: {
    paddingHorizontal: space.sm,
    borderRadius: radius.full,
    backgroundColor: color.surface,
  },
  suggestedLabel: { ...type.caption, color: color.primary, fontWeight: '700' },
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
  newer: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  newerText: { ...type.bodySm, color: color.warning, flexShrink: 1 },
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
  finding: { flex: 1, gap: space.sm, paddingBottom: space.md },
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
  blocks: { gap: space.md },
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
  kept: { ...type.bodySm, color: color.textMuted },
  memory: { paddingVertical: space.md, gap: space.md },
  memoryText: { gap: space.xs },
  memoryTitle: { ...type.body, color: color.text, fontWeight: '700' },
  learned: { gap: space.sm },
  struck: { textDecorationLine: 'line-through' },
  remembered: { flexDirection: 'row', gap: space.md },
  rememberedText: { ...type.bodySm, color: color.text, flexShrink: 1 },
  rememberedLabel: { ...type.bodySm, color: color.text, fontWeight: '700' },
  save: { alignItems: 'flex-start', gap: space.xs, paddingTop: space.xs },
  saveFailed: { ...type.bodySm, color: color.danger },
  saved: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: touch.min },
  savedLabel: { ...type.bodySm, color: color.textMuted },
});
