// "Tanya AI" on the PC (docs/ai.md, "Conversations"): an owner or Manajer asks about the business's
// figures in their own words and follows on from the answer. Each answer sits beside the figures it
// came from, so every number can be checked; earlier conversations are listed on the left, read
// from the server. Online only; the shared hooks hold the conversation, the shared model the words.
import type {
  AssistantControls,
  ConversationsOutcome,
  OpenConversationOutcome,
  SaveChartOutcome,
} from '@bolusi/device/bootstrap/assistant';
import type { SummaryView } from '@bolusi/device/models/assistant/summary';
import type { ChartsFailure } from '@bolusi/device/bootstrap/ai-transport';
import {
  ASSISTANT_EXAMPLES,
  ASSISTANT_QUESTION_MAX,
  assistantFailure,
  assistantKept,
  transcribedText,
  type AnsweredDraft,
  voiceFailure,
  voiceListening,
  type AssistantConversation,
  type AssistantOutcome,
} from '@bolusi/device/models/assistant/model';
import { AI_CONVERSATION_KEEP_DAYS, type AiDraft } from '@bolusi/schemas';
import { t } from '@bolusi/i18n';
import {
  useChartSaves,
  useChat,
  useChatHistory,
  useVoice,
  useVoiceLevel,
  type ChartSaveState,
  type ChatState,
  type ChatTurn,
  type Voice,
} from '@bolusi/modules/screen-kit';
import {
  Banner,
  Button,
  ConfirmDialog,
  IconButton,
  PageHeader,
  Spinner,
  TextArea,
  useWebVoiceRecorder,
} from '@bolusi/ui-web';
import {
  CircleAlert,
  Check,
  CircleCheck,
  CornerDownRight,
  Mic,
  MessageCircleQuestion,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  SendHorizontal,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  WifiOff,
  X,
  ArrowRight,
  ClipboardCheck,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { FigureCard } from './FigureCard.js';

const TEST_ID = 'desktop.assistant';

/** What `opening` holds while today's summary is being counted. */
const SUMMARY_OPENING = 'summary';

export function AssistantPage({
  controls,
  onBack,
  onOpenDraft,
  summaryDay,
}: {
  readonly controls: AssistantControls;
  /** Back to Beranda, where Tanya AI opens from. */
  readonly onBack: () => void;
  /** Opens a drafted piece of work filled on its usual page; absent where it cannot open. */
  readonly onOpenDraft?: ((draft: AiDraft) => void) | undefined;
  /** Opens on this store day's summary (from the evening notification or Beranda). */
  readonly summaryDay?: string | undefined;
}): React.JSX.Element {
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
  const { open: openHistory } = history;
  // The history is always beside the conversation on a PC, read again whenever one is kept.
  useEffect(openHistory, [openHistory, chat.conversationId]);
  const [opening, setOpening] = useState<string | null>(null);
  const [openFailed, setOpenFailed] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AssistantConversation | null>(null);
  const saves = useChartSaves(controls.saveChart);

  const load = useCallback(
    (id: string, opened: Promise<OpenConversationOutcome>) => {
      setOpening(id);
      setOpenFailed(null);
      void opened.then((outcome) => {
        setOpening(null);
        if (outcome.kind === 'opened') {
          chat.load(
            outcome.id,
            outcome.turns.map((turn) => ({ ...turn, stopped: false })),
          );
        } else {
          setOpenFailed(
            outcome.kind === 'gone'
              ? t('auth.assistant.history.gone')
              : assistantFailure(outcome.kind),
          );
          if (outcome.kind === 'gone') openHistory();
        }
      });
    },
    [chat, openHistory],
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
            disabled={chat.turns.length === 0}
            onClick={chat.reset}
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
          <h2 className="text-small font-semibold text-text-muted">
            {t('auth.assistant.history.title')}
          </h2>
          <History
            state={history.state}
            current={chat.conversationId}
            opening={opening}
            onOpen={open}
            onRemove={setRemoving}
          />
          <p className="mt-auto text-small text-text-muted">
            {t('auth.assistant.history.kept', { days: AI_CONVERSATION_KEEP_DAYS })}
          </p>
        </aside>
        <Conversation
          chat={chat}
          transcribe={controls.transcribe}
          onOpenDraft={onOpenDraft}
          openFailed={openFailed}
          figureFooter={(key, spec) => (
            <SaveChart state={saves.state(key)} onSave={() => saves.save(key, spec)} />
          )}
        />
      </div>
      <ConfirmDialog
        open={removing !== null}
        title={t('auth.assistant.history.confirmDelete')}
        message={t('auth.assistant.history.confirmDeleteBody')}
        confirmLabel={t('core.action.delete')}
        cancelLabel={t('core.action.cancel')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (removing !== null) {
            history.remove(removing.id);
            if (removing.id === chat.conversationId) chat.reset();
          }
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
        testId={`${TEST_ID}.confirmDelete`}
      />
    </div>
  );
}

function History({
  state,
  current,
  opening,
  onOpen,
  onRemove,
}: {
  readonly state: ReturnType<typeof useChatHistory<AssistantConversation, ChartsFailure>>['state'];
  readonly current: string | null;
  readonly opening: string | null;
  readonly onOpen: (id: string) => void;
  readonly onRemove: (conversation: AssistantConversation) => void;
}): React.JSX.Element {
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
  if (state.conversations.length === 0) {
    return <p className="text-small text-text-muted">{t('auth.assistant.history.empty')}</p>;
  }
  return (
    <ul className="-mx-2 flex min-h-0 flex-col gap-1 overflow-y-auto">
      {state.conversations.map((conversation) => (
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
            <span className="text-small font-medium text-text">{conversation.title}</span>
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
    </ul>
  );
}

function Conversation({
  chat,
  transcribe,
  onOpenDraft,
  openFailed,
  figureFooter,
}: {
  readonly chat: ChatState<AssistantOutcome>;
  readonly transcribe: AssistantControls['transcribe'];
  readonly onOpenDraft: ((draft: AiDraft) => void) | undefined;
  readonly openFailed: string | null;
  readonly figureFooter: (
    key: string,
    spec: Extract<AssistantOutcome, { kind: 'answered' }>['answer']['figures'][number]['spec'],
  ) => React.ReactNode;
}): React.JSX.Element {
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const { question, setQuestion } = chat;
  const voice = useVoice({
    recorder: useWebVoiceRecorder(),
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
  // its top with "Menghitung…" under it, and the answer then reads down from there.
  const [viewport, setViewport] = useState(0);
  useEffect(() => {
    const element = scroller.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(() => setViewport(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (asked < 2) return;
    const at = scroller.current?.querySelector(`[data-turn="${String(asked - 1)}"]`);
    if (at instanceof HTMLElement) at.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [asked]);
  const last = chat.turns[chat.turns.length - 1];
  // An answer that drafted work is read to its end, so the button that opens the draft is in view.
  const drafted =
    last?.outcome?.kind === 'answered' && !last.hidden && last.outcome.answer.drafts.length > 0
      ? last.key
      : null;
  useEffect(() => {
    if (drafted === null) return;
    const cards = scroller.current?.querySelectorAll(`[data-testid="${TEST_ID}.draft"]`);
    const card = cards?.[cards.length - 1];
    if (card instanceof HTMLElement) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [drafted]);
  const followUps =
    last?.outcome?.kind === 'answered' && !last.hidden ? last.outcome.answer.followUps : [];
  const followUpList =
    followUps.length === 0 || chat.asking ? null : (
      <div className="flex flex-col gap-2" data-testid={`${TEST_ID}.followUps`}>
        <p className="text-small font-semibold text-text-muted">{t('auth.assistant.followUp')}</p>
        <div className="flex flex-wrap gap-2">
          {followUps.map((question) => (
            <Suggestion
              key={question}
              icon="next"
              label={question}
              onAsk={chat.ask}
              testId={`${TEST_ID}.followUp`}
            />
          ))}
        </div>
      </div>
    );
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-6">
          {openFailed === null ? null : (
            <Banner tone="danger" icon={CircleAlert} message={openFailed} />
          )}
          {chat.turns.length > 0 ? null : (
            <div
              className="flex flex-col items-center gap-4 pt-[12vh] text-center"
              data-testid={`${TEST_ID}.examples`}
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-info-bg text-primary">
                <MessageCircleQuestion size={24} aria-hidden />
              </span>
              <p className="text-heading font-semibold text-text">{t('auth.assistant.welcome')}</p>
              <div className="flex max-w-2xl flex-wrap justify-center gap-2">
                {ASSISTANT_EXAMPLES.map((example) => (
                  <Suggestion
                    key={example.id}
                    icon="ask"
                    label={example.question()}
                    onAsk={chat.ask}
                    testId={`${TEST_ID}.example`}
                  />
                ))}
              </div>
            </div>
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
                  onAsk={chat.ask}
                  onRate={(helpful) => chat.rate(turn.key, helpful)}
                  onOpenDraft={onOpenDraft}
                  figureFooter={figureFooter}
                />
                {latest ? followUpList : null}
              </div>
            );
          })}
        </div>
      </div>
      <form
        className="border-t border-border bg-surface px-6 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!voice.busy) chat.submit();
        }}
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          {voiceProblem === null ? null : (
            <Banner
              tone="danger"
              message={voiceProblem}
              onDismiss={voice.dismiss}
              dismissLabel={t('core.action.close')}
            />
          )}
          {voice.busy ? (
            <VoiceBar voice={voice} />
          ) : (
            <div className="flex items-end gap-3">
              <TextArea
                ref={field}
                className="min-w-0 flex-1"
                label={t('auth.assistant.field')}
                labelAside={
                  voice.available && !chat.asking ? (
                    <Button
                      type="button"
                      variant="text"
                      size="sm"
                      icon={Mic}
                      label={t('auth.assistant.voice.speakShort')}
                      aria-label={t('auth.assistant.voice.speak')}
                      onClick={voice.start}
                      data-testid={`${TEST_ID}.speak`}
                    />
                  ) : undefined
                }
                placeholder={t('auth.assistant.placeholder')}
                value={chat.question}
                maxLength={ASSISTANT_QUESTION_MAX}
                rows={1}
                onChange={(event) => {
                  chat.setQuestion(event.target.value);
                  voice.dismiss();
                }}
                onKeyDown={(event) => {
                  // Enter asks; Shift+Enter starts a new line.
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    chat.submit();
                  }
                }}
                data-testid={`${TEST_ID}.question`}
              />
              {chat.asking ? (
                <Button
                  type="button"
                  variant="secondary"
                  icon={Square}
                  label={t('auth.assistant.stop')}
                  onClick={chat.stop}
                  data-testid={`${TEST_ID}.stop`}
                />
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  icon={SendHorizontal}
                  label={t('auth.assistant.ask')}
                  disabled={!chat.canAsk}
                  data-testid={`${TEST_ID}.ask`}
                />
              )}
            </div>
          )}
        </div>
      </form>
    </div>
  );
}

/** The microphone listening, then its words being written down: in place of the question field. */
function VoiceBar({ voice }: { readonly voice: Voice<unknown> }): React.JSX.Element {
  const level = useVoiceLevel(voice);
  const recording = voice.state.kind === 'recording';
  return (
    <div
      className="flex min-h-[4.25rem] items-center gap-4 rounded-md bg-surface-alt px-4 py-3"
      role="status"
      data-testid={`${TEST_ID}.voice`}
      data-state={voice.state.kind}
    >
      {recording ? (
        <span className="relative flex size-6 shrink-0 items-center justify-center" aria-hidden>
          {/* The halo grows with the voice the microphone hears. */}
          <span
            className="absolute size-3 rounded-full bg-danger opacity-25 transition-transform duration-75"
            style={{ transform: `scale(${String(1 + level * 1.4)})` }}
          />
          <span className="relative size-3 rounded-full bg-danger" />
        </span>
      ) : (
        <Spinner size={16} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-body font-semibold text-text">
          {voice.state.kind === 'recording'
            ? voiceListening(voice.state.seconds)
            : voice.state.kind === 'writing'
              ? t('auth.assistant.voice.writing')
              : t('auth.assistant.voice.speak')}
        </p>
        {recording ? (
          <span className="text-small text-text-muted">{t('auth.assistant.voice.limit')}</span>
        ) : null}
      </div>
      <Button
        type="button"
        variant="secondary"
        icon={X}
        label={t('auth.assistant.voice.cancel')}
        onClick={voice.cancel}
        data-testid={`${TEST_ID}.voiceCancel`}
      />
      {recording ? (
        <Button
          type="button"
          variant="primary"
          icon={Check}
          label={t('auth.assistant.voice.done')}
          onClick={voice.finish}
          data-testid={`${TEST_ID}.voiceDone`}
        />
      ) : null}
    </div>
  );
}

function Suggestion({
  icon,
  label,
  onAsk,
  testId,
}: {
  readonly icon: 'ask' | 'next';
  readonly label: string;
  readonly onAsk: (question: string) => void;
  readonly testId: string;
}): React.JSX.Element {
  const Glyph = icon === 'ask' ? MessageCircleQuestion : CornerDownRight;
  return (
    <button
      type="button"
      className="rounded-full border border-border bg-surface px-3 py-1.5 text-left text-small text-text hover:border-primary hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      onClick={() => onAsk(label)}
      data-testid={testId}
    >
      <Glyph className="mr-1.5 inline size-3.5 align-[-2px] text-primary" aria-hidden />
      {label}
    </button>
  );
}

function Turn({
  turn,
  asking,
  onAsk,
  onRate,
  onOpenDraft,
  figureFooter,
}: {
  readonly turn: ChatTurn<AssistantOutcome>;
  readonly asking: boolean;
  readonly onAsk: (question: string) => void;
  readonly onRate: (helpful: boolean) => void;
  readonly onOpenDraft: ((draft: AiDraft) => void) | undefined;
  readonly figureFooter: Parameters<typeof Conversation>[0]['figureFooter'];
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
      <p
        className="max-w-[85%] self-end whitespace-pre-wrap rounded-lg rounded-br-sm bg-info-bg px-4 py-2 text-body text-text"
        data-testid={`${TEST_ID}.asked`}
      >
        {turn.question}
      </p>
      {outcome === null ? (
        turn.stopped ? (
          <div className="flex flex-wrap items-center gap-x-3" data-testid={`${TEST_ID}.stopped`}>
            <p className="text-small text-text-muted">{t('auth.assistant.stopped')}</p>
            {asking ? null : (
              <Button
                variant="text"
                icon={RotateCcw}
                label={t('auth.assistant.askAgain')}
                onClick={() => onAsk(turn.question)}
                data-testid={`${TEST_ID}.askAgain`}
              />
            )}
          </div>
        ) : (
          <p
            className="flex items-center gap-2 text-small text-text-muted"
            role="status"
            data-testid={`${TEST_ID}.asking`}
          >
            <Spinner size={14} />
            {t('auth.assistant.asking')}
          </p>
        )
      ) : outcome.kind !== 'answered' ? (
        <Banner
          tone={outcome.kind === 'offline' ? 'warning' : 'danger'}
          icon={outcome.kind === 'offline' ? WifiOff : CircleAlert}
          message={assistantFailure(outcome.kind)}
        />
      ) : turn.hidden ? (
        <p className="text-small italic text-text-muted">{t('auth.assistant.hidden')}</p>
      ) : (
        <>
          <section
            className="flex flex-col gap-2 rounded-md border border-l-4 border-border border-l-primary bg-surface p-4"
            data-testid={`${TEST_ID}.answer`}
          >
            <p className="text-small font-semibold text-primary">
              {t('auth.assistant.answerLabel')}
            </p>
            <p className="whitespace-pre-wrap text-body text-text">
              {outcome.answer.answer ?? t('auth.assistant.noAnswer')}
            </p>
            {outcome.answer.turnId === null ? null : (
              <Rating helpful={turn.helpful} onRate={onRate} />
            )}
          </section>
          {outcome.answer.drafts.map((draft) => (
            <DraftCard key={draft.key} draft={draft} onOpen={onOpenDraft} />
          ))}
          {outcome.answer.figures.length === 0 ? null : (
            <section className="flex flex-col gap-2">
              <h3 className="text-small font-semibold text-text-muted">
                {t('auth.assistant.figures')}
              </h3>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(18rem,1fr))] items-start gap-3">
                {outcome.answer.figures.map((figure) => (
                  <FigureCard
                    key={figure.key}
                    figure={figure}
                    footer={figureFooter(`${turn.key}:${figure.key}`, figure.spec)}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </article>
  );
}

/**
 * The evening summary: what needs a look first, then each store's day side by side, every figure
 * beside the store's usual day so a number is read against what is normal there.
 */
function SummaryCard({
  title,
  summary,
  footer,
}: {
  readonly title: string;
  readonly summary: SummaryView;
  readonly footer: React.ReactNode;
}): React.JSX.Element {
  return (
    <section
      className="flex flex-col gap-4 rounded-md border border-l-4 border-border border-l-primary bg-surface p-4"
      data-testid={`${TEST_ID}.summary`}
    >
      <h2 className="text-heading font-semibold text-text">{title}</h2>
      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-text">{t('auth.assistant.summary.looks')}</h3>
        {summary.looks.length === 0 ? (
          <p className="text-body text-text">{t('auth.assistant.summary.nothing')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {summary.looks.map((look) => (
              <li key={look.key} className="flex gap-2" data-testid={`${TEST_ID}.summaryLook`}>
                <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <span className="text-body text-text">
                    <span className="font-semibold">{look.text}</span>
                    <span className="text-text-muted"> · {look.store}</span>
                  </span>
                  {look.usual === null ? null : (
                    <span className="text-small text-text-muted">{look.usual}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4 border-t border-border pt-4">
        {summary.stores.map((store) => (
          <div
            key={store.key}
            className="flex flex-col gap-2"
            data-testid={`${TEST_ID}.summaryStore`}
          >
            <h3 className="text-body font-semibold text-text">{store.name}</h3>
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

/** Work the answer filled in, and the button that opens it on its usual page to save. */
function DraftCard({
  draft,
  onOpen,
}: {
  readonly draft: AnsweredDraft;
  readonly onOpen: ((draft: AiDraft) => void) | undefined;
}): React.JSX.Element {
  const [amount, ...rest] = draft.lines;
  return (
    <section
      className="flex items-center gap-4 rounded-md border border-border bg-surface p-4"
      data-testid={`${TEST_ID}.draft`}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-small font-semibold text-text-muted">
          {t('auth.assistant.draft.label')}
        </p>
        <p className="text-body font-semibold text-text">{draft.title}</p>
        <p className="text-heading font-semibold tabular-nums text-text">{amount}</p>
        {rest.length === 0 ? null : <p className="text-body text-text">{rest.join(' · ')}</p>}
      </div>
      {onOpen === undefined ? null : (
        <Button
          variant="primary"
          icon={ArrowRight}
          label={draft.open}
          onClick={() => onOpen(draft.draft)}
          data-testid={`${TEST_ID}.draftOpen`}
        />
      )}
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
    <div className="-mb-1 flex items-center gap-1 border-t border-border pt-2">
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
        className="flex items-center gap-2 border-t border-border pt-2 text-small text-text-muted"
        data-testid={`${TEST_ID}.saved`}
      >
        <CircleCheck size={16} className="text-success" aria-hidden />
        {t('auth.charts.saved')}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2">
      <Button
        variant="text"
        icon={Plus}
        label={t('auth.charts.save')}
        busy={state === 'saving'}
        onClick={onSave}
        data-testid={`${TEST_ID}.save`}
      />
      {state === 'idle' || state === 'saving' ? null : (
        <p className="text-small text-danger">{t(`auth.charts.saveFailed.${state}`)}</p>
      )}
    </div>
  );
}
