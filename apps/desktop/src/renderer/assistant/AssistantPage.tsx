// "Tanya AI" on the PC (docs/ai.md, "Conversations"): an owner or Manajer asks about the business's
// figures in their own words and follows on from the answer. Each answer sits beside the figures it
// came from, so every number can be checked; earlier conversations are listed on the left, read
// from the server. Online only; the shared hooks hold the conversation, the shared model the words.
import type {
  AssistantControls,
  OpenConversationOutcome,
  Opening as OpeningListed,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import { clsx } from 'clsx';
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
import type { ScreenOpener } from '@bolusi/modules/repair';
import { ASK_ATTACHED_MAX, type AiMemory, type AskChoice } from '@bolusi/schemas';
import { holdLastWord, t } from '@bolusi/i18n';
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
  type ChatState,
  type ChatTurn,
  type FindingVerdicts,
  type HeldRecords,
  type KeptHistory,
  type LeftChat,
  type Voice,
} from '@bolusi/modules/screen-kit';
import {
  Banner,
  Button,
  ConfirmDialog,
  IconButton,
  PageHeader,
  SearchField,
  Section,
  Spinner,
  Switch,
  ToggleChip,
  ChatComposer,
  VoiceBar as SharedVoiceBar,
} from '@bolusi/ui-web';
import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CornerDownRight,
  MessageCircleQuestion,
  MessageSquarePlus,
  Bell,
  Bookmark,
  BookmarkX,
  Paperclip,
  Plus,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  WifiOff,
  ClipboardCheck,
  TriangleAlert,
  Sparkles,
  Banknote,
  Package,
  ReceiptText,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { useWindowVoiceRecorder } from '../window-voice.js';
import { AnswerBlocks, AnswerFoot, FindingRecords, type SourceProps } from './AnswerView.js';
import { AskedFiles, Attach, StagedFiles, StagedNotes, takeIn } from './QuestionFiles.js';
import { AskedPhotos, StagedPhotos } from './QuestionPhotos.js';
import {
  ReminderDraftCard,
  ReminderHeading,
  ReminderNews,
  Reminders,
  SwitchedReminder,
} from './Reminders.js';

const TEST_ID = 'desktop.assistant';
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

export function AssistantPage({
  controls,
  onBack,
  photoParts,
  draftCards = NO_CARDS,
  records,
  screenOpener,
  left,
  summaryDay,
  toldIn,
  offline = false,
}: {
  readonly controls: AssistantControls;
  /** This PC has no connection now: said as the page opens, and asking waits for one. */
  readonly offline?: boolean | undefined;
  /** Back to Beranda, where Tanya AI opens from. */
  readonly onBack: () => void;
  /** This PC's webcam and files; absent, a question carries no photo. */
  readonly photoParts?: ChatPhotoParts | undefined;
  /** The card a drafted piece of work is checked and saved on; absent where none can be. */
  readonly draftCards?: DraftCards | undefined;
  /** Finds the records an answer lists on this PC and opens them; absent, they are only read. */
  readonly records?: HeldRecords | undefined;
  /** Opens the screen an answer is about; absent, it is only told where that is. */
  readonly screenOpener?: ScreenOpener | undefined;
  /** The conversation left to open a record from it, to go on in. */
  readonly left?: LeftChat | undefined;
  /** Opens on this store day's summary (from the evening notification or Beranda). */
  readonly summaryDay?: string | undefined;
  /** Opens the conversation a reminder was told in (from its notification). */
  readonly toldIn?: string | undefined;
}): React.JSX.Element {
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
  const verdicts = useFindingVerdicts(controls.judgeFinding);
  const history = useKeptHistory<AssistantConversation, ChartsFailure>(
    controls.conversations,
    controls.removeConversation,
  );
  const { open: openHistory, gone: historyGone } = history;
  // The history is always beside the conversation on a PC, read again whenever one is kept.
  useEffect(openHistory, [openHistory, chat.conversationId]);
  const [opening, setOpening] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AssistantConversation | null>(null);
  const memories = useMemories<AssistantMemory, ChartsFailure>(controls);
  const { state: memoryState, open: openMemories, close: closeMemories } = memories.list;
  const inMemories = memoryState.kind !== 'closed';
  const reminders = useReminders<AssistantReminder, ChartsFailure, ReminderRefusal>(controls);
  const { open: openReminders, close: closeReminders } = reminders.list;
  const inReminders = reminders.list.state.kind !== 'closed';
  const inList = inMemories || inReminders;
  const [dropping, setDropping] = useState<AssistantReminder | null>(null);
  const { saw: sawTold } = reminders;
  const [forgetting, setForgetting] = useState<Note | null>(null);
  const loadOpening = useHeld<OpeningListed, ChartsFailure>(controls.opening);
  const saves = useChartSaves(controls.saveChart);

  const load = useCallback(
    (id: string, opened: Promise<OpenConversationOutcome>) => {
      setOpening(id);
      setOpenFailed(null);
      closeMemories();
      closeReminders();
      const kept = chat.opening();
      void opened.then((outcome) => {
        setOpening((now) => (now === id ? null : now));
        if (!kept.wanted()) return;
        if (outcome.kind === 'opened') {
          sawTold(outcome.id);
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
        } else {
          setOpenFailed(
            outcome.kind === 'gone'
              ? t('auth.assistant.history.gone')
              : assistantFailure(outcome.kind),
          );
          if (outcome.kind === 'gone') historyGone(id);
        }
      });
    },
    [chat, closeMemories, closeReminders, controls, historyGone, sawTold],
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

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      <PageHeader
        title={t('auth.assistant.title')}
        onBack={onBack}
        backLabel={t('auth.charts.title')}
      />
      <div className="flex min-h-0 flex-1">
        <aside
          className="flex w-64 shrink-0 flex-col gap-3 border-r border-border px-4 pb-4 2xl:w-72"
          aria-label={t('auth.assistant.history.title')}
          data-testid={`${TEST_ID}.history`}
        >
          <Button
            variant="secondary"
            icon={MessageSquarePlus}
            label={t('auth.assistant.newChat')}
            disabled={chat.turns.length === 0 && !inList}
            onClick={() => {
              chat.reset();
              closeMemories();
              closeReminders();
            }}
            data-testid={`${TEST_ID}.new`}
          />
          <Button
            variant="secondary"
            icon={ClipboardCheck}
            label={t('auth.assistant.summary.open')}
            busy={opening === SUMMARY_OPENING}
            onClick={() => openSummary()}
            data-testid={`${TEST_ID}.summaryOpen`}
          />
          <nav className="-mx-2 flex flex-col">
            <ListLink
              icon={Bell}
              label={t('auth.assistant.reminder.title')}
              current={inReminders}
              onOpen={() => {
                closeMemories();
                openReminders();
              }}
              testId={`${TEST_ID}.remindersOpen`}
            />
            <ListLink
              icon={Bookmark}
              label={t('auth.assistant.memory.title')}
              current={inMemories}
              onOpen={() => {
                closeReminders();
                openMemories();
              }}
              testId={`${TEST_ID}.memoriesOpen`}
            />
          </nav>
          <h2 className="text-small font-semibold text-text-muted">
            {t('auth.assistant.history.title')}
          </h2>
          <History
            history={history}
            current={inList ? null : chat.conversationId}
            opening={opening}
            onOpen={open}
            onRemove={setRemoving}
          />
        </aside>
        {inMemories ? (
          <Memories memories={memories} onForget={setForgetting} />
        ) : inReminders ? (
          <Reminders
            reminders={reminders}
            onAsk={(question) => {
              closeReminders();
              chat.reset();
              chat.ask(question);
            }}
            onOpenTold={open}
            onRemove={setDropping}
          />
        ) : (
          <Conversation
            chat={chat}
            loadOpening={loadOpening}
            loadLearned={controls.memories}
            onSawLearned={controls.sawMemories}
            loading={opening !== null}
            onOpenSummary={() => openSummary()}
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
            transcribe={controls.transcribe}
            draftCards={(answered) => {
              const { draft, turnId } = answered;
              const ended = drafts.endOf(turnId);
              if (draft.kind === 'newer') {
                return ended === undefined ? (
                  <p className="flex items-start gap-1 text-small text-warning">
                    <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
                    {t('auth.assistant.newerDraft')}
                  </p>
                ) : null;
              }
              const within = (card: ReactNode): ReactNode => (
                <DraftDropContext.Provider
                  value={
                    turnId === null || draft.kind === 'repair.message'
                      ? null
                      : drafts.dropOf(turnId)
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
            openFailed={openFailed}
            offline={offline}
            verdicts={verdicts}
            records={heldRecords}
            screenOpener={openingScreen}
            figureAction={(key, spec) => (
              <SaveChart state={saves.state(key)} onSave={() => saves.save(key, spec)} />
            )}
          />
        )}
      </div>
      <ConfirmDialog
        open={removing !== null}
        title={t('auth.assistant.history.confirmDelete')}
        message={t('auth.assistant.history.confirmDeleteBody')}
        confirmLabel={t('core.action.delete')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (removing !== null) {
            history.remove(removing.id);
            if (removing.id === chat.conversationId) {
              chat.stop();
              chat.reset();
            }
          }
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
        testId={`${TEST_ID}.confirmDelete`}
      />
      <ConfirmDialog
        open={forgetting !== null}
        title={t('auth.assistant.memory.confirm')}
        message={forgetting === null ? '' : forgetQuestion(forgetting)}
        confirmLabel={t('auth.assistant.memory.forget')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (forgetting !== null) memories.forget(forgetting.id);
          setForgetting(null);
        }}
        onCancel={() => setForgetting(null)}
        testId={`${TEST_ID}.confirmForget`}
      />
      <ConfirmDialog
        open={dropping !== null}
        title={t('auth.assistant.reminder.confirm')}
        message={t('auth.assistant.reminder.confirmBody', { title: dropping?.title ?? '' })}
        confirmLabel={t('core.action.delete')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (dropping !== null) reminders.remove(dropping.id);
          setDropping(null);
        }}
        onCancel={() => setDropping(null)}
        testId={`${TEST_ID}.confirmReminder`}
      />
      <ConfirmDialog
        open={drafts.asked !== null}
        title={t('auth.assistant.dropConfirm')}
        message={t('auth.assistant.dropConfirmBody')}
        confirmLabel={t('auth.assistant.drop')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={drafts.drop}
        onCancel={drafts.keep}
        testId={`${TEST_ID}.confirmDrop`}
      />
    </div>
  );
}

/** One of the lists that stand beside the conversation. */
function ListLink({
  icon: Glyph,
  label,
  current,
  onOpen,
  testId,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly current: boolean;
  readonly onOpen: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-current={current ? 'true' : undefined}
      className={clsx(
        'flex items-center gap-2 rounded-md p-2 text-left text-small font-medium text-text hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary',
        current && 'bg-surface-alt',
      )}
      onClick={onOpen}
      data-testid={testId}
    >
      <Glyph size={16} className="shrink-0 text-primary" aria-hidden />
      {label}
    </button>
  );
}

type Remembering = ChatMemories<AssistantMemory, ChartsFailure>;

/** A note as an answer or the list has it. */
type Note = AiMemory & {
  readonly habit?: boolean;
  /** Said under "Baru diingat", which names what it is. */
  readonly fresh?: boolean;
};

/** What can be done with a note: a yes or no to one for everyone, else having it forgotten. */
function NoteActions({
  note,
  memories,
  main = false,
  onForget,
}: {
  readonly note: Note;
  readonly memories: Remembering;
  /** Whether a yes is the page's main action; in the chat, sending is. */
  readonly main?: boolean;
  readonly onForget: () => void;
}): React.JSX.Element {
  if (!isAsked(note, memories)) {
    return (
      <Button
        variant="text"
        edge="end"
        label={t('auth.assistant.memory.forget')}
        aria-label={t('auth.assistant.memory.forgetOne', { text: note.text })}
        onClick={onForget}
        data-testid={`${TEST_ID}.forget`}
      />
    );
  }
  return (
    <span className="flex shrink-0 items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        label={t('auth.assistant.memory.decline')}
        aria-label={t('auth.assistant.memory.declineOne', { text: note.text })}
        onClick={() => memories.forget(note.id)}
        data-testid={`${TEST_ID}.decline`}
      />
      <Button
        variant={main ? 'primary' : 'secondary'}
        size="sm"
        label={t('auth.assistant.memory.share')}
        aria-label={t('auth.assistant.memory.shareOne', { text: note.text })}
        onClick={() => memories.share(note.id)}
        data-testid={`${TEST_ID}.share`}
      />
    </span>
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
    <span className="block text-small text-danger" role="status">
      {t(failed === 'share' ? 'auth.assistant.memory.shareFailed' : 'auth.assistant.memory.failed')}
    </span>
  );
}

/** Everything Tanya AI remembers for the person and the business, and whether it learns by itself. */
function Memories({
  memories,
  onForget,
}: {
  readonly memories: Remembering;
  readonly onForget: (memory: Note) => void;
}): React.JSX.Element {
  const { state } = memories.list;
  return (
    <section
      className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 [scrollbar-gutter:stable_both-edges]"
      data-testid={`${TEST_ID}.memories`}
    >
      <div className="mx-auto flex max-w-[45rem] flex-col gap-6">
        <h2 className="text-heading font-semibold text-text">{t('auth.assistant.memory.title')}</h2>
        {state.kind === 'closed' || state.kind === 'loading' ? (
          <p className="flex items-center gap-2 text-small text-text-muted" role="status">
            <Spinner size={14} />
            {t('auth.assistant.memory.loading')}
          </p>
        ) : state.kind !== 'listed' ? (
          <Banner
            tone={state.kind === 'offline' ? 'warning' : 'danger'}
            icon={state.kind === 'offline' ? WifiOff : CircleAlert}
            message={assistantFailure(state.kind)}
          />
        ) : (
          <>
            {memories.learns === null ? null : (
              <div className="flex flex-col gap-1">
                <Switch
                  label={t('auth.assistant.memory.learns')}
                  caption={t(
                    memories.learns
                      ? 'auth.assistant.memory.learnsHint'
                      : 'auth.assistant.memory.learnsOff',
                  )}
                  checked={memories.learns}
                  onChange={memories.setLearns}
                  testId={`${TEST_ID}.learns`}
                />
                {memories.learnsFailed ? (
                  <p className="text-small text-danger" role="status">
                    {t('auth.assistant.memory.learnsFailed')}
                  </p>
                ) : null}
              </div>
            )}
            {state.items.length === 0 ? (
              <div data-testid={`${TEST_ID}.memoriesEmpty`}>
                <p className="text-body text-text">{t('auth.assistant.memory.empty')}</p>
                <p className="text-body text-text-muted">{t('auth.assistant.memory.example')}</p>
              </div>
            ) : (
              memoryGroups(state.items).map((group) => (
                <section key={group.key} className="flex flex-col gap-1">
                  <h3 className="text-body font-semibold text-text">{group.title}</h3>
                  <p className="text-small text-text-muted">{group.hint}</p>
                  <ul className="flex flex-col divide-y divide-border">
                    {group.items.map((memory) => (
                      <li
                        key={memory.id}
                        className="flex items-center gap-4 py-3"
                        data-testid={`${TEST_ID}.memory`}
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="break-words text-body text-text">{memory.text}</span>
                          <span className="text-small text-text-muted">{memory.when}</span>
                          <NoteFailure id={memory.id} memories={memories} />
                        </span>
                        {memory.forgettable ? (
                          <NoteActions
                            note={memory}
                            memories={memories}
                            onForget={() => onForget(memory)}
                          />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
          </>
        )}
      </div>
    </section>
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
    <div
      className="flex items-center gap-3 text-small text-text"
      data-testid={`${TEST_ID}.remembered`}
    >
      {forgotten ? (
        <BookmarkX size={18} className="shrink-0" aria-hidden />
      ) : asked ? (
        <MessageCircleQuestion size={18} className="shrink-0 text-primary" aria-hidden />
      ) : (
        <Bookmark size={18} className="shrink-0 text-primary" aria-hidden />
      )}
      <div className="min-w-0 flex-1 break-words" role="status">
        {label === null ? null : asked ? (
          <span className="block font-semibold">{label}</span>
        ) : (
          <span className="font-semibold">{`${label} · `}</span>
        )}
        <span className={forgotten ? 'line-through' : ''}>{holdLastWord(memory.text)}</span>
        {forgotten ? null : <NoteFailure id={memory.id} memories={memories} />}
      </div>
      {forgotten ? null : (
        <NoteActions note={memory} memories={memories} main={main} onForget={onForget} />
      )}
    </div>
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

function History({
  history,
  current,
  opening,
  onOpen,
  onRemove,
}: {
  readonly history: KeptHistory<AssistantConversation, ChartsFailure>;
  readonly current: string | null;
  readonly opening: string | null;
  readonly onOpen: (id: string) => void;
  readonly onRemove: (conversation: AssistantConversation) => void;
}): React.JSX.Element {
  const { state } = history;
  const none = state.kind === 'listed' && state.items.length === 0;
  return (
    <>
      {none && history.search === '' ? null : (
        <SearchField
          value={history.search}
          onChange={history.setSearch}
          placeholder={t('auth.assistant.history.search')}
          label={t('auth.assistant.history.search')}
          clearLabel={t('core.action.clearSearch')}
          testId={`${TEST_ID}.historySearch`}
        />
      )}
      <HistoryRows
        history={history}
        current={current}
        opening={opening}
        onOpen={onOpen}
        onRemove={onRemove}
      />
    </>
  );
}

function HistoryRows({
  history,
  current,
  opening,
  onOpen,
  onRemove,
}: Parameters<typeof History>[0]): React.JSX.Element {
  const { state } = history;
  if (state.kind === 'closed' || state.kind === 'loading') {
    return (
      <p className="flex items-center gap-2 text-small text-text-muted">
        <Spinner size={14} />
        {t('auth.assistant.history.loading')}
      </p>
    );
  }
  if (state.kind !== 'listed') {
    return <p className="text-small text-text-muted">{assistantFailure(state.kind)}</p>;
  }
  if (state.items.length === 0) {
    return (
      <p className="text-small text-text-muted">
        {t(
          history.searched === ''
            ? 'auth.assistant.history.empty'
            : 'auth.assistant.history.noMatch',
        )}
      </p>
    );
  }
  return (
    <ul className="-mx-2 flex min-h-0 flex-col gap-1 overflow-y-auto">
      {state.items.map((conversation) => (
        <li key={conversation.id} className="group relative">
          <button
            type="button"
            aria-current={conversation.id === current ? 'true' : undefined}
            className={`flex w-full flex-col gap-0.5 rounded-md py-2 pl-2 pr-9 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
              conversation.id === current ? 'bg-surface-alt' : ''
            }`}
            onClick={() => onOpen(conversation.id)}
            data-testid={`${TEST_ID}.conversation`}
          >
            <span className="text-pretty text-small font-medium text-text">
              {holdLastWord(conversation.title)}
            </span>
            {conversation.found === null ? null : (
              <span className="text-small text-text">{conversation.found}</span>
            )}
            <span className="flex items-center gap-1.5 text-small text-text-muted">
              {opening === conversation.id ? <Spinner size={12} /> : null}
              {conversation.when}
            </span>
          </button>
          <span className="absolute right-1 top-1.5 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
            <IconButton
              icon={Trash2}
              size="sm"
              label={t('auth.assistant.history.delete')}
              onClick={() => onRemove(conversation)}
              data-testid={`${TEST_ID}.delete`}
            />
          </span>
        </li>
      ))}
      {history.hasMore ? (
        <li className="px-2 py-1">
          <Button
            variant="text"
            edge="start"
            label={t('auth.assistant.history.more')}
            busy={history.loadingMore}
            onClick={history.more}
            data-testid={`${TEST_ID}.historyMore`}
          />
        </li>
      ) : null}
    </ul>
  );
}

const TOPIC_ICONS = {
  repair: Wrench,
  purchasing: ReceiptText,
  inventory: Package,
  money: Banknote,
} as const satisfies Record<OpeningPoint['topic'], LucideIcon>;

/** One section's rows, as one group. */
const CARD =
  'flex flex-col divide-y divide-border overflow-hidden rounded-md border border-border bg-surface';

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
}: {
  readonly load: AssistantControls['opening'];
  /** What their reminders told since they last looked. */
  readonly news: ReactNode;
  readonly loadLearned: AssistantControls['memories'];
  readonly onSawLearned: AssistantControls['sawMemories'];
  readonly learnedNote: (memory: Note, main: boolean) => ReactNode;
  /** Not answered yet by this owner. */
  readonly isWaiting: (memory: Note) => boolean;
  readonly onAsk: (question: string) => void;
  readonly onOpenSummary: () => void;
}): React.JSX.Element {
  const { state } = useLoaded<OpeningListed, ChartsFailure>(load);
  const { loading, learned } = useLearned(loadLearned, onSawLearned, state.kind !== 'loading');
  const proposals = learned.filter(isWaiting);
  const news = learned.filter((one) => !isWaiting(one));
  const opening = state.kind === 'listed' ? state.opening : null;
  const points = opening?.points ?? [];
  return (
    <div className="flex items-start gap-3 pt-[6vh]" data-testid={`${TEST_ID}.examples`}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-info-bg text-primary">
        <Sparkles size={20} aria-hidden />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-8">
        <div className="flex min-h-10 flex-col justify-center" aria-live="polite">
          <h2 className="text-title font-bold text-text">{openingGreeting(Date.now())}</h2>
          {state.kind === 'loading' ? (
            <p className="flex items-center gap-2 text-body text-text-muted">
              <Spinner size={14} />
              {t('auth.assistant.opening.checking')}
            </p>
          ) : points.length > 0 ? null : (
            <p className="text-body text-text-muted">
              {opening?.quiet === true
                ? t('auth.assistant.opening.nothing')
                : t('auth.assistant.welcome')}
            </p>
          )}
        </div>
        {state.kind === 'loading' ? null : told}
        {points.length === 0 ? null : (
          <Section
            title={t('auth.assistant.summary.looks')}
            action={
              opening?.more !== true ? null : (
                <Button
                  variant="text"
                  edge="end"
                  label={t('auth.assistant.opening.more')}
                  onClick={onOpenSummary}
                  data-testid={`${TEST_ID}.openingMore`}
                />
              )
            }
          >
            <ul className={CARD}>
              {points.map((point) => {
                const Glyph = TOPIC_ICONS[point.topic];
                return (
                  <li key={point.key}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                      onClick={() => onAsk(point.question)}
                      data-testid={`${TEST_ID}.point`}
                    >
                      <Glyph size={18} className="shrink-0 text-warning" aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-body font-semibold text-text">{point.text}</span>
                        {point.detail === null ? null : (
                          <span className="text-small text-text-muted">{point.detail}</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}
        {state.kind === 'loading' || proposals.length === 0 ? null : (
          <Section title={t('auth.assistant.opening.approval')} testId={`${TEST_ID}.proposals`}>
            <ul className={CARD}>
              {proposals.map((one) => (
                <li key={one.id} className="px-4 py-3">
                  {learnedNote(one, true)}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {state.kind === 'loading' || news.length === 0 ? null : (
          <Section title={t('auth.assistant.opening.learned')} testId={`${TEST_ID}.learned`}>
            <ul className={CARD}>
              {news.map((one) => (
                <li key={one.id} className="px-4 py-3">
                  {learnedNote(one, true)}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {state.kind === 'loading' || loading ? null : (
          <Section title={t('auth.assistant.opening.examples')}>
            <ul className={CARD}>
              {ASSISTANT_EXAMPLES.map((example) => (
                <li key={example.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-body text-text hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    onClick={() => onAsk(example.question())}
                    data-testid={`${TEST_ID}.example`}
                  >
                    <MessageCircleQuestion
                      size={18}
                      className="shrink-0 text-primary"
                      aria-hidden
                    />
                    {example.question()}
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}

function Conversation({
  chat,
  loadOpening,
  loadLearned,
  onSawLearned,
  loading,
  onOpenSummary,
  news,
  switched,
  remembered,
  isWaiting,
  transcribe,
  draftCards,
  openFailed,
  offline,
  verdicts,
  records,
  screenOpener,
  figureAction,
}: SourceProps & {
  readonly chat: ChatState<AssistantOutcome>;
  readonly loadOpening: AssistantControls['opening'];
  readonly loadLearned: AssistantControls['memories'];
  readonly onSawLearned: AssistantControls['sawMemories'];
  /** A kept conversation is on its way: nothing is said before it. */
  readonly loading: boolean;
  readonly onOpenSummary: () => void;
  readonly news: ReactNode;
  readonly offline: boolean;
  readonly verdicts: FindingVerdicts;
  readonly transcribe: AssistantControls['transcribe'];
  readonly draftCards: (draft: AnsweredDraft) => ReactNode;
  readonly switched: (reminderId: string) => ReactNode;
  readonly remembered: (memory: Note, main: boolean) => ReactNode;
  readonly isWaiting: (memory: Note) => boolean;
  readonly openFailed: string | null;
}): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [dropping, setDropping] = useState(false);
  const { question, setQuestion } = chat;
  const voice = useVoice({
    recorder: useWindowVoiceRecorder(),
    transcribe,
    textOf: transcribedText,
    // The words join what is typed, for the person to check and then ask.
    onText: useCallback(
      (text: string) => {
        setQuestion(question.trim() === '' ? text : `${question.trim()} ${text}`);
        requestAnimationFrame(() => field.current?.focus());
      },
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
  const asked = chat.turns.length;
  // The latest question and its answer take at least the whole view, so a new question scrolls to
  // its top with "Memeriksa…" under it, and the answer then reads down from there.
  const [viewport, setViewport] = useState(0);
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(() => setViewport(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // It stays there while the cards of the questions before it take their height, until the person
  // moves the page.
  const held = useRef(false);
  const letGo = (): void => {
    held.current = false;
  };
  useEffect(() => {
    const at = scroller.current?.querySelector(`[data-turn="${String(asked - 1)}"]`);
    if (asked < 2 || !(at instanceof HTMLElement)) return undefined;
    held.current = true;
    at.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const observer = new ResizeObserver(() => {
      if (held.current) at.scrollIntoView({ block: 'start' });
    });
    for (const turn of at.parentElement?.children ?? []) if (turn !== at) observer.observe(turn);
    return () => observer.disconnect();
  }, [asked]);
  const last = chat.turns[chat.turns.length - 1];
  // An answer that drafted one thing is read to its end, so the button that saves it is in view.
  // Several are read from the top: at the end, the first would be missed.
  const drafted =
    last?.outcome?.kind === 'answered' && !last.hidden && last.outcome.answer.drafts.length === 1
      ? last.key
      : null;
  useEffect(() => {
    if (drafted === null) return undefined;
    const cards = scroller.current?.querySelectorAll(`[data-testid="${TEST_ID}.draft"]`);
    const card = cards?.[cards.length - 1];
    if (!(card instanceof HTMLElement)) return undefined;
    // The card takes its height once this device has read what became of the draft.
    const observer = new ResizeObserver(() => {
      if (card.offsetHeight === 0) return;
      observer.disconnect();
      held.current = false;
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [drafted]);
  const followUps =
    last?.outcome?.kind === 'answered' && !last.hidden ? last.outcome.answer.followUps : [];
  const choices = chat.asking ? [] : openChoices(chat.turns);
  const followUpList =
    choices.length > 0 ? (
      <Choices choices={choices} onAnswer={chat.ask} disabled={offline} />
    ) : followUps.length === 0 || chat.asking ? null : (
      <div className="flex flex-col gap-2" data-testid={`${TEST_ID}.followUps`}>
        <p className="text-small font-semibold text-text-muted">{t('auth.assistant.followUp')}</p>
        <div className="flex flex-wrap gap-2">
          {followUps.map((question) => (
            <Suggestion
              key={question}
              label={question}
              onAsk={chat.ask}
              testId={`${TEST_ID}.followUp`}
            />
          ))}
        </div>
      </div>
    );
  return (
    <div
      className="relative flex min-w-0 flex-1 flex-col"
      onDragOver={(event) => {
        if (offline || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(event) => {
        // Moving onto something inside is not leaving.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        setDropping(false);
        if (offline || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        if (takeIn(event.dataTransfer.files, chat.photos, chat.files)) field.current?.focus();
      }}
    >
      {dropping ? (
        <div
          className="pointer-events-none absolute inset-0 z-10 bg-surface p-4"
          data-testid={`${TEST_ID}.drop`}
        >
          <p
            className={clsx(
              'flex h-full flex-col items-center justify-center gap-3 rounded-md border-2 border-dashed text-title font-semibold text-text',
              chat.full ? 'border-border' : 'border-primary',
            )}
          >
            <Paperclip
              size={32}
              className={chat.full ? 'text-text-muted' : 'text-primary'}
              aria-hidden
            />
            {chat.full
              ? t('auth.assistant.photo.most', { count: ASK_ATTACHED_MAX })
              : t('auth.assistant.file.drop')}
          </p>
        </div>
      ) : null}
      <div
        ref={scroller}
        onWheel={letGo}
        onPointerDown={letGo}
        onKeyDown={letGo}
        className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 [scrollbar-gutter:stable_both-edges]"
      >
        <div className="mx-auto flex max-w-[45rem] flex-col gap-6">
          {openFailed !== null ? (
            <Banner tone="danger" icon={CircleAlert} message={openFailed} />
          ) : offline ? (
            <Banner tone="warning" icon={WifiOff} message={assistantFailure('offline')} />
          ) : null}
          {chat.turns.length > 0 || loading ? null : (
            <Opening
              load={loadOpening}
              loadLearned={loadLearned}
              onSawLearned={onSawLearned}
              learnedNote={remembered}
              isWaiting={isWaiting}
              news={news}
              onAsk={chat.ask}
              onOpenSummary={onOpenSummary}
            />
          )}
          {chat.turns.map((turn, index) => {
            const latest = index === chat.turns.length - 1;
            return (
              <div
                key={turn.key}
                className="flex scroll-mt-4 flex-col gap-6"
                data-turn={index}
                // The view less the page's bottom padding.
                style={latest && index > 0 ? { minHeight: Math.max(0, viewport - 24) } : undefined}
              >
                <Turn
                  turn={turn}
                  asking={chat.asking}
                  onAgain={() => chat.again(turn.key)}
                  onRate={(helpful) => chat.rate(turn.key, helpful)}
                  draftCards={draftCards}
                  switched={switched}
                  remembered={remembered}
                  verdicts={verdicts}
                  records={records}
                  screenOpener={screenOpener}
                  figureAction={figureAction}
                />
                {latest ? followUpList : null}
              </div>
            );
          })}
        </div>
      </div>
      <form
        className="border-t border-border bg-surface px-6 py-3"
        onPaste={(event) => {
          // Cells and formatted text come with a picture of themselves: the text is what is pasted.
          if (offline || event.clipboardData.getData('text/plain') !== '') return;
          if (takeIn(event.clipboardData.files, chat.photos, chat.files)) event.preventDefault();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!voice.busy && !offline) chat.submit();
        }}
      >
        <div className="mx-auto flex max-w-[45rem] flex-col gap-2">
          {voiceProblem === null ? null : (
            <Banner
              tone="danger"
              message={voiceProblem}
              onDismiss={voice.dismiss}
              dismissLabel={t('core.action.close')}
            />
          )}
          <StagedPhotos photos={chat.photos} />
          <StagedFiles files={chat.files} />
          <StagedNotes photos={chat.photos} files={chat.files} full={chat.full} long={chat.long} />
          {voice.busy ? (
            <VoiceBar voice={voice} />
          ) : (
            <ChatComposer
              ref={field}
              value={chat.question}
              onChange={(text) => {
                chat.setQuestion(text);
                voice.dismiss();
              }}
              placeholder={t(
                choices.length > 0 ? 'auth.assistant.choice.own' : 'auth.assistant.placeholder',
              )}
              label={t('auth.assistant.field')}
              leading={
                offline ||
                (chat.photos.sources.length === 0 && chat.files.add === undefined) ? undefined : (
                  <Attach
                    photos={chat.photos}
                    files={chat.files}
                    onAdded={() => field.current?.focus()}
                  />
                )
              }
              maxLength={ASSISTANT_QUESTION_MAX}
              onSend={chat.submit}
              canSend={chat.canAsk && !offline}
              send={t('auth.assistant.send')}
              stop={
                chat.asking ? { label: t('auth.assistant.stop'), onClick: chat.stop } : undefined
              }
              speak={
                voice.available && !chat.asking && !offline
                  ? { label: t('auth.assistant.voice.speak'), onClick: voice.start }
                  : undefined
              }
              testId={`${TEST_ID}.composer`}
            />
          )}
        </div>
      </form>
    </div>
  );
}

/** The microphone listening, then its words being written down: in place of the question field. */
function VoiceBar({ voice }: { readonly voice: Voice<unknown> }): React.JSX.Element {
  const level = useVoiceLevel(voice);
  return (
    <SharedVoiceBar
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
      cancel={{ label: t('auth.assistant.voice.cancel'), onClick: voice.cancel }}
      done={{ label: t('auth.assistant.voice.done'), onClick: voice.finish }}
      testId={`${TEST_ID}.voice`}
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
    <ul className="-mt-2 flex max-w-[30rem] flex-col gap-2" data-testid={`${TEST_ID}.choices`}>
      {choices.map((choice, at) => (
        <li key={choice.label}>
          <button
            type="button"
            disabled={disabled}
            className={clsx(
              'flex w-full items-start gap-3 rounded-md border px-4 py-3 text-left hover:border-primary active:bg-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-50',
              at === 0
                ? 'border-primary bg-info-bg'
                : 'border-border bg-surface hover:bg-surface-alt',
            )}
            onClick={() => onAnswer(choice.label)}
            data-testid={`${TEST_ID}.choice`}
          >
            <CornerDownRight className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex flex-wrap items-center gap-x-2">
                <span className="break-words text-body font-semibold text-text">
                  {choice.label}
                </span>
                {at > 0 ? null : (
                  <span className="rounded-full bg-surface px-2 py-0.5 text-small font-semibold text-primary">
                    {t('auth.assistant.choice.suggested')}
                  </span>
                )}
              </span>
              {choice.why === undefined ? null : (
                <span className="break-words text-small text-text-muted">{choice.why}</span>
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Suggestion({
  label,
  onAsk,
  testId,
}: {
  readonly label: string;
  readonly onAsk: (question: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="rounded-full border border-border bg-surface px-3 py-1.5 text-left text-small text-text hover:border-primary hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      onClick={() => onAsk(label)}
      data-testid={testId}
    >
      <CornerDownRight className="mr-1.5 inline size-3.5 align-[-2px] text-primary" aria-hidden />
      {label}
    </button>
  );
}

function Turn({
  turn,
  asking,
  onAgain,
  onRate,
  draftCards,
  switched,
  remembered,
  verdicts,
  records,
  screenOpener,
  figureAction,
}: SourceProps & {
  readonly turn: ChatTurn<AssistantOutcome>;
  readonly asking: boolean;
  readonly onAgain: () => void;
  readonly onRate: (helpful: boolean) => void;
  readonly draftCards: (draft: AnsweredDraft) => ReactNode;
  readonly switched: (reminderId: string) => ReactNode;
  readonly remembered: (memory: Note, main: boolean) => ReactNode;
  readonly verdicts: FindingVerdicts;
}): React.JSX.Element {
  const outcome = turn.outcome;
  const summary = outcome?.kind === 'answered' && !turn.hidden ? outcome.answer.summary : null;
  // The summary is opened, not asked: its title heads the card instead of a question bubble.
  if (summary !== null && outcome?.kind === 'answered') {
    return (
      <article className="flex flex-col gap-3" data-testid={`${TEST_ID}.turn`}>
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
      </article>
    );
  }
  return (
    <article className="flex flex-col gap-3" data-testid={`${TEST_ID}.turn`}>
      {turn.reminded !== null ? (
        <ReminderHeading title={turn.question} at={turn.reminded} />
      ) : (
        <>
          <AskedPhotos photos={turn.photos} />
          <AskedFiles files={turn.files} />
          <p
            className="max-w-[85%] self-end whitespace-pre-wrap rounded-md rounded-br-xs bg-info-bg px-4 py-2 text-body text-text"
            data-testid={`${TEST_ID}.asked`}
          >
            {turn.question}
          </p>
        </>
      )}
      {outcome === null ? (
        turn.stopped ? (
          <div className="flex flex-wrap items-center gap-x-3" data-testid={`${TEST_ID}.stopped`}>
            <p className="text-small text-text-muted">{t('auth.assistant.stopped')}</p>
            {asking ? null : (
              <Button
                variant="text"
                icon={RotateCcw}
                label={t('auth.assistant.askAgain')}
                onClick={onAgain}
                data-testid={`${TEST_ID}.askAgain`}
              />
            )}
          </div>
        ) : turn.written === '' ? (
          <p
            className="flex items-center gap-2 text-small text-text-muted"
            role="status"
            data-testid={`${TEST_ID}.asking`}
          >
            <Spinner size={14} />
            {turn.step === null ? t('auth.assistant.asking') : askStepText(turn.step)}
          </p>
        ) : (
          <div className="flex flex-col gap-3" data-testid={`${TEST_ID}.writing`}>
            <AnswerBlocks
              blocks={answerBlocks(turn.written, [], true)}
              writing
              records={undefined}
              screenOpener={undefined}
              figureAction={() => null}
            />
          </div>
        )
      ) : outcome.kind !== 'answered' ? (
        <Banner
          tone={outcome.kind === 'offline' ? 'warning' : 'danger'}
          icon={outcome.kind === 'offline' ? WifiOff : CircleAlert}
          message={assistantFailure(outcome.kind)}
          action={
            asking || !retriable(outcome.kind) ? null : (
              <Button
                variant="secondary"
                size="sm"
                label={t('auth.assistant.askAgain')}
                onClick={onAgain}
                data-testid={`${TEST_ID}.askAgain`}
              />
            )
          }
        />
      ) : turn.hidden ? (
        <p className="text-small italic text-text-muted">{t('auth.assistant.hidden')}</p>
      ) : (
        <>
          <section className="flex flex-col gap-3" data-testid={`${TEST_ID}.answer`}>
            {outcome.answer.blocks.length === 0 ? (
              <p className="text-body text-text">{t('auth.assistant.noAnswer')}</p>
            ) : (
              <AnswerBlocks
                blocks={outcome.answer.blocks}
                records={records}
                screenOpener={screenOpener}
                figureAction={(key, spec) => figureAction(`${turn.key}:${key}`, spec)}
              />
            )}
          </section>
          {outcome.answer.drafts.map((draft, index, all) => {
            const card = draftCards(draft);
            return card === null ? null : (
              <div key={draft.key} data-testid={`${TEST_ID}.draft`}>
                <DraftPlaceContext.Provider value={{ at: index + 1, of: all.length }}>
                  {card}
                </DraftPlaceContext.Provider>
              </div>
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
            figureAction={(key, spec) => figureAction(`${turn.key}:${key}`, spec)}
          />
        </>
      )}
    </article>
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
  const chips = (
    <span className="flex flex-wrap items-center gap-2">
      <ToggleChip
        label={t('auth.assistant.summary.useful')}
        selected={verdict === 'useful'}
        onToggle={() =>
          verdicts.give(finding.key, finding.verdict, verdict === 'useful' ? null : 'useful')
        }
        testId={`${TEST_ID}.findingUseful`}
      />
      <ToggleChip
        label={t('auth.assistant.summary.notIssue')}
        selected={verdict === 'notIssue'}
        onToggle={() =>
          verdicts.give(finding.key, finding.verdict, verdict === 'notIssue' ? null : 'notIssue')
        }
        testId={`${TEST_ID}.findingNotIssue`}
      />
      {verdicts.failed(finding.key) ? (
        <span className="text-small text-danger" role="status">
          {t('auth.assistant.summary.judgeFailed')}
        </span>
      ) : null}
    </span>
  );
  return (
    <li className="flex gap-2" data-testid={`${TEST_ID}.finding`}>
      {/* The AI's mark in the icon column the counted looks use: these words are a model's. */}
      <Sparkles size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex flex-col">
          {finding.store === null ? null : (
            <span className="text-small font-semibold text-text-muted">{finding.store}</span>
          )}
          {title === null ? null : (
            <span className="text-body font-semibold text-text">{title}</span>
          )}
          <span className="text-body text-text">{finding.text}</span>
        </span>
        {sources.length === 0 ? (
          chips
        ) : (
          <FindingRecords sources={sources} records={records} verdicts={chips} />
        )}
      </div>
    </li>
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
      {week.findings.length === 0 ? null : (
        <ul className="flex flex-col gap-4">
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
        </ul>
      )}
      {week.more.length === 0 ? null : (
        <div className="flex">
          <Button
            variant="text"
            edge="start"
            label={
              open
                ? t('auth.assistant.list.less')
                : t('auth.assistant.summary.week.more', { count: week.more.length })
            }
            icon={open ? ChevronUp : ChevronDown}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            data-testid={`${TEST_ID}.weekMore`}
          />
        </div>
      )}
      {week.note === null ? null : (
        <p
          className={
            week.findings.length === 0 ? 'text-body text-text' : 'text-small text-text-muted'
          }
        >
          {week.note}
        </p>
      )}
    </>
  );
}

/**
 * The evening summary: what needs a look first, then each store's day side by side, every figure
 * beside the store's usual day so a number is read against what is normal there.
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
    <section className="flex flex-col gap-5" data-testid={`${TEST_ID}.summary`}>
      <h2 className="text-heading font-semibold text-text">{title}</h2>
      {summary.week === null ? null : (
        <div className="flex flex-col gap-3" data-testid={`${TEST_ID}.week`}>
          <h3 className="text-small font-semibold text-text-muted">
            {summary.week.heading}
            {summary.week.findings.length === 0 ? null : (
              <span className="font-normal">{` · ${t('auth.assistant.summary.foundNote')}`}</span>
            )}
          </h3>
          <WeekFindings week={summary.week} verdicts={verdicts} records={records} />
        </div>
      )}
      <div
        className={clsx(
          'flex flex-col gap-2',
          summary.week !== null && 'border-t border-border pt-4',
        )}
      >
        <h3 className="text-small font-semibold text-text-muted">
          {t('auth.assistant.summary.looks')}
        </h3>
        {summary.looks.length === 0 ? (
          <p className="text-body text-text">{t('auth.assistant.summary.nothing')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {summary.looks.map((look) => (
              <li key={look.key} className="flex gap-2" data-testid={`${TEST_ID}.summaryLook`}>
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <span className="text-body font-semibold text-text">{look.text}</span>
                  <span className="text-small text-text-muted">{look.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {summary.findings.length === 0 ? null : (
        <div
          className="flex flex-col gap-3 border-t border-border pt-4"
          data-testid={`${TEST_ID}.findings`}
        >
          <h3 className="text-small font-semibold text-text-muted">
            {t('auth.assistant.summary.found')}
            <span className="font-normal">{` · ${t('auth.assistant.summary.foundNote')}`}</span>
          </h3>
          <ul className="flex flex-col gap-4">
            {summary.findings.map((finding) => (
              <Finding key={finding.key} finding={finding} verdicts={verdicts} />
            ))}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-10 gap-y-4 border-t border-border pt-4">
        {summary.stores.map((store) => (
          <div
            key={store.key}
            className="flex flex-col gap-2"
            data-testid={`${TEST_ID}.summaryStore`}
          >
            <h3 className="text-small font-semibold text-text-muted">{store.name}</h3>
            <dl className="flex flex-col gap-1.5">
              {store.rows.map((row) => (
                <div key={row.key} className="flex items-start justify-between gap-3">
                  <dt className="flex min-w-0 flex-col">
                    <span className="text-body text-text">{row.label}</span>
                    {row.usual === null ? null : (
                      <span
                        className={
                          row.stands === null
                            ? 'text-small text-text-muted'
                            : 'text-small text-warning'
                        }
                      >
                        {row.usual}
                      </span>
                    )}
                  </dt>
                  <dd
                    className={
                      row.stands === null
                        ? 'shrink-0 text-body tabular-nums text-text'
                        : 'flex shrink-0 items-center gap-1 text-body font-semibold tabular-nums text-warning'
                    }
                  >
                    {row.stands === null ? null : (
                      <TriangleAlert
                        size={14}
                        aria-label={t(`auth.assistant.summary.${row.stands}`)}
                      />
                    )}
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {footer}
    </section>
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
    <div className="-mb-1 -ml-2 flex items-center gap-1">
      <IconButton
        icon={ThumbsUp}
        size="sm"
        label={t('auth.assistant.helpful')}
        aria-pressed={helpful === true}
        className={helpful === true ? 'text-primary' : undefined}
        onClick={() => onRate(true)}
        data-testid={`${TEST_ID}.helpful`}
      />
      <IconButton
        icon={ThumbsDown}
        size="sm"
        label={t('auth.assistant.notHelpful')}
        aria-pressed={helpful === false}
        className={helpful === false ? 'text-primary' : undefined}
        onClick={() => onRate(false)}
        data-testid={`${TEST_ID}.notHelpful`}
      />
      {helpful === null ? null : (
        <p className="ml-1 text-caption text-text-muted" role="status">
          {t('auth.assistant.rated')}
        </p>
      )}
    </div>
  );
}

/** Keeping a figure on Beranda: the button, then that it is kept, or why it is not. */
function SaveChart({
  state,
  onSave,
}: {
  readonly state: ChartSaveState<SaveChartOutcome>;
  readonly onSave: () => void;
}): React.JSX.Element {
  if (state === 'saved') {
    return (
      <p
        className="flex items-center gap-2 py-2 text-small text-text-muted"
        data-testid={`${TEST_ID}.saved`}
      >
        <CircleCheck size={16} className="text-success" aria-hidden />
        {t('auth.charts.saved')}
      </p>
    );
  }
  return (
    <div className="-mr-2 flex flex-col items-end">
      <Button
        variant="text"
        icon={Plus}
        label={t('auth.charts.save')}
        busy={state === 'saving'}
        onClick={onSave}
        data-testid={`${TEST_ID}.save`}
      />
      {state === 'idle' || state === 'saving' ? null : (
        <p className="max-w-xs pb-2 pr-2 text-right text-small text-danger">
          {t(`auth.charts.saveFailed.${state}`)}
        </p>
      )}
    </div>
  );
}
