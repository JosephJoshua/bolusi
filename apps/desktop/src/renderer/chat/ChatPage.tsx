// Chat on the PC (product-scope.md, "Internal chat"): the conversations on the left, the open one
// beside them with its field to write in. What a message offers, who can be picked and how a
// moment reads come from the shared model and hooks the phone draws from too.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  faceOf,
  forwardGone,
  lineActions,
  lineMenu,
  lineReacts,
  reactionCounts,
  namesOf,
  peerAbout,
  peerGone,
  personFace,
  titleMatches,
  type ChatFace,
  type ChatLineAction,
} from '@bolusi/device/models/chat/rules';
import {
  CHAT_SEARCH_FILTERS,
  findsOf,
  heldFinds,
  starredNow,
  type ChatFind,
} from '@bolusi/device/models/chat/search';
import { dayLaterText } from '@bolusi/device/models/chat/day';
import { chatNaming } from '@bolusi/device/models/chat/mentions';
import { refusedNotices } from '@bolusi/device/models/chat/refusals';
import {
  copiedText,
  lineSelects,
  selectedLines,
  selectionOffers,
  type ChatSelectionOffer,
} from '@bolusi/device/models/chat/selection';
import {
  openTaskCount,
  taskActionLabel,
  taskActions,
  type ChatTaskAction,
} from '@bolusi/device/models/chat/tasks';
import { sameTalk, stagedIn, waiting, type ChatState } from '@bolusi/device/models/chat/state';
import {
  conversationsOf,
  endsWithOwn,
  firstUnread,
  readUpTo,
} from '@bolusi/device/models/chat/view';
import {
  actionLabel,
  announcementReaders,
  conversationEntries,
  retryLabel,
  voiceLength,
  conversationSubtitle,
  conversationTitle,
  mentionPeople,
  inboxEntries,
  pinEntries,
  presenceText,
  readerNames,
  typingText,
  type ChatEntry,
  type ChatInboxEntry,
  type ChatPinEntry,
} from '@bolusi/device/models/chat/words';
import { formatNumber, holdLastWord, t } from '@bolusi/i18n';
import {
  ARRIVED_MS,
  useDoneNote,
  useStaffChat,
  useStaffChatDay,
  useStaffChatPins,
  useStaffChatPresence,
  fileTroubleText,
  useStaffChatRoom,
  useStaffChatSearch,
  useStaffChatSelection,
  useStaffChatStart,
  useStaffChatStartOlder,
  useStaffChatTalk,
  useStaffChatTask,
  useStaffChatTyping,
  useStaffChatUnread,
  useVoiceLevel,
  type OverseenStart,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotoSource,
  type StaffChatMediaVisit,
  type StaffChatPhotos,
  type StaffChatPins,
  type StaffChatRoom,
  type StaffChatTarget,
  type StaffChatVideos,
  type StaffChatVoices,
  type ThumbnailLoader,
} from '@bolusi/modules/screen-kit';
import { EverywhereDialog } from '@bolusi/modules/repair/desktop';
import {
  CHAT_BODY_MAX,
  CHAT_PINS_MAX,
  CHAT_REACTIONS,
  CHAT_REACTIONS_ALL,
  CHAT_SELECT_MAX,
  CHAT_TOPS_MAX,
  type ChatReactionEmoji,
  type ChatSearchAsk,
  type ChatSearchKind,
  type ChatPhoto as ChatAttachment,
} from '@bolusi/schemas';
import {
  Banner,
  Button,
  ChatComposer,
  ConfirmDialog,
  IconButton,
  ScrollRow,
  identityColor,
  Menu,
  OverflowText,
  SearchField,
  Spinner,
  StatePanel,
  ToggleChip,
  Tooltip,
  VoiceBar,
  type MenuItem,
} from '@bolusi/ui-web';
import { clsx } from 'clsx';
import {
  ArrowDown,
  Ban,
  Bell,
  AtSign,
  BellOff,
  Camera,
  Check,
  ArrowLeft,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Eye,
  ClipboardCheck,
  ClipboardPen,
  ClipboardX,
  Copy,
  CornerUpLeft,
  Forward,
  Pin,
  PinOff,
  Ellipsis,
  EllipsisVertical,
  MessageSquareDot,
  Headphones,
  History,
  Megaphone,
  FileText,
  FileVideo,
  MapPin,
  Mic,
  ImagePlus,
  Info,
  MessageSquarePlus,
  MessagesSquare,
  Search,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Trash2,
  Users,
  Video,
  WifiOff,
  SearchX,
  SmilePlus,
  Star,
  StarOff,
  ListChecks,
  ClipboardList,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ChatAllPage } from './ChatAllPage.js';
import { MessagePlace } from './hand.js';
import { PhotoNotes, useIncomingFiles } from './incoming.js';
import { MessageLink } from './links.js';
import { DaySearch, UnreadEnd } from './lists.js';
import { useWindowInFront } from './presence.js';
import { DeleteTickedDialog, SelectBar, Tickable, type Ticks } from './select.js';
import {
  ForwardDialog,
  GroupInfoDialog,
  MessageInfoDialog,
  PeopleDialog,
  ReadersDialog,
  TaskDialog,
  TasksDialog,
  VersionsDialog,
  type PeopleStep,
} from './ChatDialogs.js';
import { ChatMediaDialog } from './ChatMediaDialog.js';
import {
  CARD_ICON,
  ChatFaceMark,
  MessageCard,
  MessageFile,
  MessagePhotos,
  MessagePhotoViewer,
  MessageVideo,
  StagedFile,
  StagedPhoto,
  Tick,
} from './parts.js';
import { HeldVoiceBar, MessageVoice } from './voice.js';

/** What is always reached from above the list, in one low row. */
const SHORTCUT =
  'inline-flex h-8 min-w-0 flex-auto cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-border px-1.5 text-small font-semibold text-text transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary';
const TEST_ID = 'desktop.chat';

type MessageEntry = Extract<ChatEntry, { kind: 'message' }>;

/** The conversation each person last had open, which the page opens at when they come back to it. */
const lastOpen = new WeakMap<ChatController, string>();

/** A conversation the server has not taken yet. */
const NOTHING_HERE = { unread: 0, lastSeq: 0 };

const NO_ACTIONS: readonly ChatLineAction[] = [];
const nothing = (): void => undefined;

const bringIntoView = (box: HTMLElement | null): void => box?.scrollIntoView({ block: 'nearest' });

function copyWords(text: string | null): void {
  if (text !== null) void navigator.clipboard.writeText(text).catch(() => undefined);
}

export interface ChatPageProps {
  readonly controller: ChatController;
  /** The clock, read at each draw: "Hari ini" and the 15 minutes to change a message follow it. */
  readonly now: () => number;
  readonly offline: boolean;
  /** The conversation open as the page shows, from its notification; none otherwise. */
  readonly initialOpen?: string | undefined;
  /** Changes each time `initialOpen` is asked for, so it opens from another conversation too. */
  readonly openNonce?: number | undefined;
  /** The message of it to show first. */
  readonly initialFind?: string | undefined;
  /** Back to the Tanya AI answer it was opened from. */
  readonly onReturn?: (() => void) | undefined;
  /** The camera, this PC's pictures and the photos themselves; absent where there are none. */
  readonly photos?: StaffChatPhotos | undefined;
  /** The microphone, the player and the voice notes themselves; absent where there are none. */
  readonly voices?: StaffChatVoices | undefined;
  /** The video recorder and player; absent where the PC has none. */
  readonly videos?: StaffChatVideos | undefined;
  /** This PC's file chooser for a PDF and the way a sent one is saved; absent where there is none. */
  readonly files?: StaffChatFiles | undefined;
  /** Records sent as cards: where one is found, how it reads here and what opens it. */
  readonly cards?: StaffChatCards | undefined;
  /** The person may send an announcement (the role's switch); the server decides again. */
  readonly canAnnounce?: boolean | undefined;
  /** The person may read every conversation, as an owner does. */
  readonly canOversee?: boolean | undefined;
  /** Asked before the page is left: a voice note being recorded is not dropped unasked. */
  readonly onRegisterLeaveGuard?:
    ((guard: ((proceed: () => void) => void) | null) => void) | undefined;
}

/** A message to show in the conversation opened for it; asked for again, it is a new one. */
interface Find {
  readonly messageId: string;
  /** Said as it opens: what was asked for is not quite what opened. */
  readonly note?: string | undefined;
}

export function ChatPage({
  controller,
  now,
  offline,
  initialOpen,
  openNonce,
  initialFind,
  onReturn,
  photos,
  voices,
  videos,
  files,
  cards,
  canAnnounce = false,
  canOversee = false,
  onRegisterLeaveGuard,
}: ChatPageProps): React.JSX.Element {
  const state = useStaffChat(controller);
  const at = now();
  const names = useMemo(() => namesOf(state), [state]);
  const refused = useMemo(() => refusedNotices(state, names)[0], [state, names]);
  // A message of a conversation the person is not in is read as an owner reads it.
  const [overseenStart] = useState((): OverseenStart | undefined =>
    canOversee &&
    initialOpen !== undefined &&
    initialFind !== undefined &&
    !conversationsOf(state).has(initialOpen)
      ? { conversationId: initialOpen, messageId: initialFind }
      : undefined,
  );
  const [openId, setOpenId] = useState<string | null>(
    overseenStart === undefined ? (initialOpen ?? lastOpen.get(controller) ?? null) : null,
  );
  useEffect(() => {
    if (openId === null) lastOpen.delete(controller);
    else lastOpen.set(controller, openId);
  }, [controller, openId]);
  const stateNow = useRef(state);
  stateNow.current = state;
  // The one conversation the search is kept to; null searches them all.
  const [scope, setScope] = useState<string | null>(null);
  const search = useStaffChatSearch({
    search: controller.search,
    held: useCallback((ask: ChatSearchAsk) => heldFinds(stateNow.current, ask), []),
    remember: controller.rememberSearch,
    conversationId: scope,
  });
  const query = search.text;
  const unreadOnly = useStaffChatUnread(search);
  // A chat opened from the unread ones stays among them while it is open, though it is read now.
  const [keptUnread, setKeptUnread] = useState<string | null>(null);
  // The recent searches show once the person goes to the field, and stay while nothing is asked.
  const [wantsRecent, setWantsRecent] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const searchField = useRef<HTMLInputElement>(null);
  // A message found by the search, to bring into view in the conversation opened for it.
  const [finding, setFinding] = useState<Find | null>(
    overseenStart === undefined && initialFind !== undefined ? { messageId: initialFind } : null,
  );
  const [people, setPeople] = useState<PeopleStep | null>(null);
  const [infoOf, setInfoOf] = useState<string | null>(null);
  const [mediaOf, setMediaOf] = useState<StaffChatMediaVisit | null>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  // An owner reading every conversation: it takes the page until they go back.
  const [overseeing, setOverseeing] = useState(overseenStart !== undefined);
  // Asked for while the page is open: what is being typed in that same conversation stays.
  const [askedNonce, setAskedNonce] = useState(openNonce);
  if (openNonce !== askedNonce) {
    setAskedNonce(openNonce);
    setOpenId(initialOpen ?? null);
    setFinding(initialFind === undefined ? null : { messageId: initialFind });
    setInfoOf(null);
    setTasksOpen(false);
    setOverseeing(false);
  }
  // Leaving a voice note being recorded asks first; words and files stay with their conversation.
  const recording = useRef(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const leave = useCallback((proceed: () => void): void => {
    if (recording.current) setLeaving(() => proceed);
    else proceed();
  }, []);
  useEffect(() => {
    onRegisterLeaveGuard?.(leave);
    return () => onRegisterLeaveGuard?.(null);
  }, [leave, onRegisterLeaveGuard]);
  const open = (conversationId: string, find: Find | null): void => {
    const go = (): void => {
      setFinding(find);
      setOpenId(conversationId);
      setKeptUnread(unreadOnly.on ? conversationId : null);
    };
    if (conversationId === openId) go();
    else leave(go);
  };
  const day = useStaffChatDay({
    conversationId: scope,
    find: controller.findDay,
    onFound: (messageId, asked, later) => {
      if (scope === null) return;
      open(scope, {
        messageId,
        note: later === null ? undefined : dayLaterText(asked, later, now()),
      });
    },
  });
  const openTasks = useMemo(() => openTaskCount(state), [state]);
  // Who types is asked only while the person is looking at the list.
  const typing = useStaffChatTyping(controller, useWindowInFront() && !offline && !overseeing);

  // One asked for that is not here yet, as a group the person was just added to, is fetched before
  // it is called gone.
  const missing = openId !== null && openId === initialOpen && !conversationsOf(state).has(openId);
  const [fetchedFor, setFetchedFor] = useState<number | null>(null);
  const asking = openNonce ?? 0;
  const fetching = missing && fetchedFor !== asking;
  useEffect(() => {
    if (!fetching) return undefined;
    let live = true;
    void controller.sync().finally(() => {
      if (live) setFetchedFor(asking);
    });
    return () => {
      live = false;
    };
  }, [fetching, asking, controller]);

  // A conversation the person is no longer in closes under them.
  const gone =
    openId !== null && state.cursor > 0 && !conversationsOf(state).has(openId) && !fetching;
  useEffect(() => {
    if (gone) {
      setOpenId(null);
      setInfoOf(null);
    }
  }, [gone]);
  const scoped = scope === null ? undefined : conversationsOf(state).get(scope);
  useEffect(() => {
    if (scope !== null && scoped === undefined) setScope(null);
  }, [scope, scoped]);

  const entries = useMemo(() => inboxEntries(state, names, at), [state, names, at]);
  const shown = useMemo(
    () =>
      scope !== null
        ? []
        : unreadOnly.on
          ? entries.filter(
              (entry) =>
                entry.unread > 0 ||
                entry.marked ||
                (entry.id === keptUnread && entry.id === openId),
            )
          : entries.filter((entry) => titleMatches(entry.title, query)),
    [entries, query, scope, unreadOnly.on, keptUnread, openId],
  );
  const recent = search.stage === 'idle' && wantsRecent && !unreadOnly.on ? state.searches : [];
  const finds = useMemo(
    () =>
      findsOf(
        starredNow(
          search.finds,
          state,
          {
            text: search.text,
            kinds: [...search.kinds],
            starred: search.starred,
            conversationId: scope,
          },
          search.hasMore,
        ),
        state,
        names,
        t('auth.chat.you'),
        at,
        search.text,
      ),
    [
      search.finds,
      search.kinds,
      search.starred,
      search.hasMore,
      state,
      names,
      at,
      search.text,
      scope,
    ],
  );
  const searching = search.stage !== 'idle';
  const named = (query.trim() === '' && searching) || search.starred ? [] : shown;
  // Nothing starred at all, rather than nothing among it that fits.
  const noStars = search.starred && query.trim() === '' && search.kinds.length === 0;
  const tops = entries.filter((entry) => entry.top).length;
  const held = waiting(state).filter((change) => change.type === 'message.send').length;
  const opened = openId === null ? undefined : conversationsOf(state).get(openId);

  if (overseeing) {
    return (
      <ChatAllPage
        controller={controller}
        state={state}
        now={at}
        start={overseenStart}
        onBack={onReturn ?? (() => setOverseeing(false))}
        backLabel={onReturn === undefined ? undefined : t('auth.chat.all.toAnswer')}
        loadPhoto={photos?.load}
        bubble={(entry, onOpenPhoto, marked) => (
          <Bubble
            entry={entry}
            readOnly
            removed={entry.mark?.deleted ?? null}
            marked={marked}
            actions={NO_ACTIONS}
            onAct={nothing}
            onTask={nothing}
            me={state.userId}
            nameOf={(userId) => names.person(userId) ?? '…'}
            onReact={nothing}
            onAck={nothing}
            onReaders={nothing}
            loadPhoto={photos?.load}
            voices={voices}
            videos={videos}
            files={files}
            cards={cards}
            onOpenPhoto={(_, index) => onOpenPhoto(entry, index)}
          />
        )}
      />
    );
  }
  const moreNearEnd = (event: React.UIEvent<HTMLElement>): void => {
    const box = event.currentTarget;
    if (box.scrollHeight - box.scrollTop - box.clientHeight < 96) search.more();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid={TEST_ID}>
      {refused !== undefined ? (
        <div className="p-3" data-testid={`${TEST_ID}.notDone`}>
          <Banner
            tone="danger"
            message={refused.text}
            action={
              <div className="flex shrink-0 items-center gap-3">
                {refused.copy === null ? null : (
                  <Button
                    label={t('auth.chat.action.copy')}
                    icon={Copy}
                    variant="secondary"
                    size="sm"
                    onClick={() => copyWords(refused.copy)}
                    data-testid={`${TEST_ID}.notDoneCopy`}
                  />
                )}
                <Button
                  label={t('auth.chat.notDone.seen')}
                  variant="secondary"
                  size="sm"
                  onClick={() => controller.discard(refused.changeId)}
                  data-testid={`${TEST_ID}.notDoneSeen`}
                />
              </div>
            }
          />
        </div>
      ) : offline && held > 0 ? (
        <div className="p-3">
          <Banner
            tone="warning"
            icon={WifiOff}
            message={t(controller.shared() ? 'auth.chat.keptHere' : 'auth.chat.waitingNote', {
              count: held,
            })}
          />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        {/* Zoomed in, a window has no height left for the list: the whole column scrolls. */}
        <aside
          onScroll={moreNearEnd}
          className="flex min-h-0 w-76 shrink-0 flex-col border-r border-border max-[800px]:w-60 xl:w-90 [@media(max-height:440px)]:overflow-y-auto"
        >
          <div className="flex shrink-0 flex-col gap-2 p-3 pb-2">
            <div className="flex items-center gap-2 pl-1">
              {onReturn === undefined ? null : (
                <IconButton
                  icon={ArrowLeft}
                  label={t('auth.chat.all.toAnswer')}
                  size="sm"
                  className="shrink-0"
                  onClick={() => leave(onReturn)}
                  data-testid={`${TEST_ID}.back`}
                />
              )}
              <h1 className="min-w-0 flex-1 text-title font-bold text-text">
                {t('auth.chat.title')}
              </h1>
              <Button
                label={t('auth.chat.new')}
                icon={MessageSquarePlus}
                variant="secondary"
                size="sm"
                onClick={() => setPeople({ kind: 'pick' })}
                data-testid={`${TEST_ID}.new`}
              />
            </div>
            {scope !== null ? null : (
              // Each keeps its whole word: where they do not fit beside each other, one goes under.
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-label={
                    openTasks > 0
                      ? t('auth.chat.task.count', { count: openTasks })
                      : t('auth.chat.task.title')
                  }
                  onClick={() => setTasksOpen(true)}
                  data-testid={`${TEST_ID}.tasksOpen`}
                  className={SHORTCUT}
                >
                  <ClipboardCheck size={16} aria-hidden className="shrink-0 text-primary" />
                  {t('auth.chat.task.title')}
                  {openTasks > 0 ? (
                    <span className="tabular rounded-full bg-primary px-1.5 text-small text-white">
                      {openTasks}
                    </span>
                  ) : null}
                </button>
                {canOversee ? (
                  <button
                    type="button"
                    onClick={() => leave(() => setOverseeing(true))}
                    data-testid={`${TEST_ID}.allOpen`}
                    className={SHORTCUT}
                  >
                    <Eye size={16} aria-hidden className="shrink-0 text-primary" />
                    {t('auth.chat.all.open')}
                  </button>
                ) : null}
              </div>
            )}
            <div onFocus={() => setWantsRecent(true)}>
              <SearchField
                ref={searchField}
                value={query}
                onChange={search.setText}
                placeholder={scope === null ? t('auth.chat.search') : t('auth.chat.find.inChat')}
                label={scope === null ? t('auth.chat.search') : t('auth.chat.find.inChat')}
                clearLabel={t('core.action.clearSearch')}
                testId={`${TEST_ID}.search`}
              />
            </div>
            {scoped === undefined ? null : (
              <div
                className="flex items-center gap-1 rounded-sm border border-border py-0.5 pl-3 pr-1 text-small text-text"
                data-testid={`${TEST_ID}.scope`}
              >
                <OverflowText
                  text={t('auth.chat.find.scope', {
                    title: conversationTitle(scoped, state.userId, names),
                  })}
                  className="min-w-0 flex-1 font-semibold"
                />
                <Button
                  label={t('auth.chat.find.scopeClear')}
                  variant="text"
                  size="sm"
                  onClick={() => setScope(null)}
                  data-testid={`${TEST_ID}.scopeClear`}
                />
              </div>
            )}
            {scoped === undefined || searching ? null : (
              <DaySearch day={day} since={scoped.createdAt} now={at} />
            )}
          </div>
          <ScrollRow className="px-3 pb-2" testId={`${TEST_ID}.kinds`}>
            {scope !== null ? null : (
              <ToggleChip
                label={t('auth.chat.onlyUnread.chip')}
                icon={MessageSquareDot}
                selected={unreadOnly.on}
                onToggle={() => {
                  setKeptUnread(null);
                  unreadOnly.toggle();
                }}
                testId={`${TEST_ID}.onlyUnread`}
              />
            )}
            <ToggleChip
              label={t('auth.chat.star.chip')}
              icon={Star}
              selected={search.starred}
              onToggle={search.toggleStarred}
              testId={`${TEST_ID}.starredOnly`}
            />
            {CHAT_SEARCH_FILTERS.map((kind) => (
              <ToggleChip
                key={kind}
                label={t(`auth.chat.find.${kind}`)}
                icon={FIND_ICON[kind]}
                selected={search.kinds.includes(kind)}
                onToggle={() => search.toggleKind(kind)}
                testId={`${TEST_ID}.kind.${kind}`}
              />
            ))}
          </ScrollRow>
          {!searching && !unreadOnly.on && shown.length === 0 && recent.length === 0 ? (
            <p className="px-4 py-6 text-center text-body text-text-muted">
              {scope !== null
                ? t('auth.chat.find.inChatHint')
                : entries.length === 0
                  ? offline && state.cursor === 0
                    ? t('auth.chat.needsInternet')
                    : t('auth.chat.empty.body')
                  : t('auth.chat.pick.empty')}
            </p>
          ) : (
            <ul
              className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 [@media(max-height:440px)]:flex-none [@media(max-height:440px)]:overflow-visible"
              data-testid={`${TEST_ID}.list`}
              onScroll={moreNearEnd}
            >
              {recent.length === 0 ? null : (
                <>
                  <li className="flex items-center gap-2 pl-2 pt-1 text-small font-semibold text-text-muted">
                    <span className="min-w-0 flex-1">{t('auth.chat.find.recent')}</span>
                    <Button
                      label={t('auth.chat.find.forget')}
                      icon={Trash2}
                      variant="text"
                      size="sm"
                      onClick={() => setForgetting(true)}
                      data-testid={`${TEST_ID}.recentForget`}
                    />
                  </li>
                  {recent.map((text) => (
                    <li key={text}>
                      <button
                        type="button"
                        aria-label={t('auth.chat.find.again', { text })}
                        onClick={() => search.setText(text)}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-2 text-left text-body text-text transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary"
                        data-testid={`${TEST_ID}.recent`}
                      >
                        <span className="flex w-10 shrink-0 justify-center">
                          <History size={18} aria-hidden className="text-text-muted" />
                        </span>
                        <OverflowText text={text} className="min-w-0 flex-1" />
                      </button>
                    </li>
                  ))}
                </>
              )}
              {(searching || recent.length > 0) && named.length > 0 ? (
                <li className="px-2 pt-2 pb-1 text-small font-semibold text-text-muted">
                  {t('auth.chat.find.names')}
                </li>
              ) : null}
              {named.map((entry) => (
                <InboxRow
                  key={entry.id}
                  entry={entry}
                  typing={typingText(
                    typing.get(entry.id) ?? [],
                    conversationsOf(state).get(entry.id)!.kind,
                    names,
                  )}
                  face={faceOf(conversationsOf(state).get(entry.id)!, state.userId, entry.title)}
                  onMark={(unread) =>
                    unread ? controller.markUnread(entry.id, true) : controller.markRead(entry.id)
                  }
                  onMute={() => controller.mute(entry.id, !entry.muted)}
                  topFull={!entry.top && tops >= CHAT_TOPS_MAX}
                  onTop={() => controller.keepTop(entry.id, !entry.top)}
                  open={entry.id === openId}
                  onOpen={() => open(entry.id, null)}
                />
              ))}
              {unreadOnly.on ? (
                <UnreadEnd none={named.length === 0} onAll={unreadOnly.off} />
              ) : null}
              {searching && search.stage === 'held' ? (
                <li className="px-2 pt-2 pb-1 text-small text-text-muted">
                  {t('auth.chat.find.held')}
                </li>
              ) : null}
              {searching &&
              search.stage !== 'searching' &&
              search.stage !== 'failed' &&
              finds.length === 0 ? (
                // Nothing found at all is said once, with what to do; no messages under found
                // names says nothing more.
                named.length > 0 ? null : (
                  <li className="px-2 py-8" data-testid={`${TEST_ID}.findNone`}>
                    <StatePanel
                      icon={noStars ? Star : SearchX}
                      title={t(noStars ? 'auth.chat.star.none' : 'auth.chat.find.none')}
                      hint={
                        noStars
                          ? t('auth.chat.star.noneHint')
                          : query.trim() === ''
                            ? undefined
                            : t('auth.chat.find.noneHint')
                      }
                      action={
                        // A chip that narrows the search may be scrolled out of its row.
                        noStars || search.clearFilters === undefined ? undefined : (
                          <Button
                            label={t('core.list.clearFilters')}
                            variant="secondary"
                            onClick={search.clearFilters}
                            data-testid={`${TEST_ID}.clearFilters`}
                          />
                        )
                      }
                    />
                  </li>
                )
              ) : searching ? (
                <>
                  {/* Within one conversation every find is a message: no heading is needed. */}
                  {scope !== null ? null : (
                    <li className="px-2 pt-3 pb-1 text-small font-semibold text-text-muted">
                      {t(search.starred ? 'auth.chat.star.title' : 'auth.chat.find.messages')}
                    </li>
                  )}
                  {finds.map((find) => (
                    <FindRow
                      key={find.messageId}
                      find={find}
                      face={faceOf(
                        conversationsOf(state).get(find.conversationId)!,
                        state.userId,
                        find.title,
                      )}
                      open={find.messageId === finding?.messageId}
                      scoped={scope !== null}
                      onOpen={() => {
                        search.keep();
                        open(find.conversationId, { messageId: find.messageId });
                      }}
                    />
                  ))}
                  {search.stage === 'searching' || search.loadingMore ? (
                    <li
                      className="flex items-center justify-center gap-2 px-2 py-3 text-small text-text-muted"
                      data-testid={`${TEST_ID}.findNote`}
                    >
                      <Spinner />
                      {t('auth.chat.find.searching')}
                    </li>
                  ) : search.stage === 'failed' ? (
                    <li
                      className="px-2 py-3 text-center text-small text-text-muted"
                      data-testid={`${TEST_ID}.findNote`}
                    >
                      {t('auth.chat.find.failed')}
                    </li>
                  ) : null}
                </>
              ) : null}
            </ul>
          )}
        </aside>
        {opened === undefined || openId === null ? (
          <div className="flex min-w-0 flex-1 items-center justify-center">
            <StatePanel
              icon={MessagesSquare}
              title={entries.length === 0 ? t('auth.chat.empty.title') : t('auth.chat.pickOne')}
              hint={entries.length === 0 ? t('auth.chat.empty.body') : undefined}
              testId={`${TEST_ID}.none`}
            />
          </div>
        ) : (
          <Room
            key={openId}
            find={finding}
            controller={controller}
            state={state}
            conversationId={openId}
            now={at}
            offline={offline}
            onInfo={() => setInfoOf(openId)}
            onSearch={() => {
              if (scope !== openId) search.clear();
              setScope(openId);
              searchField.current?.focus();
            }}
            photos={photos}
            voices={voices}
            videos={videos}
            files={files}
            cards={cards}
            canAnnounce={canAnnounce}
            recording={recording}
          />
        )}
      </div>
      <ConfirmDialog
        open={leaving !== null}
        title={t('auth.chat.voice.leave.title')}
        message={t('auth.chat.voice.leave.body')}
        confirmLabel={t('auth.chat.voice.leave.confirm')}
        cancelLabel={t('auth.chat.voice.leave.keep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setLeaving(null);
          leaving?.();
        }}
        onCancel={() => setLeaving(null)}
        testId={`${TEST_ID}.leaveVoice`}
      />
      <ConfirmDialog
        open={forgetting}
        title={t('auth.chat.find.forgetTitle')}
        message={t('auth.chat.find.forgetBody')}
        confirmLabel={t('auth.chat.find.forget')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          controller.forgetSearches();
          setForgetting(false);
        }}
        onCancel={() => setForgetting(false)}
        testId={`${TEST_ID}.recentForgetAsk`}
      />
      {tasksOpen ? (
        <TasksDialog
          controller={controller}
          state={state}
          now={at}
          onOpen={(conversationId, messageId) => {
            setTasksOpen(false);
            open(conversationId, { messageId });
          }}
          onClose={() => setTasksOpen(false)}
        />
      ) : null}
      {people === null ? null : (
        <PeopleDialog
          state={state}
          step={people}
          onStep={setPeople}
          onPerson={(userId) => {
            setPeople(null);
            open(controller.openDirect(userId), null);
          }}
          onCreate={(title, userIds) => {
            setPeople(null);
            open(controller.createGroup(title, userIds), null);
          }}
          onAdd={(conversationId, userIds) => {
            controller.addMembers(conversationId, userIds);
            setPeople(null);
          }}
        />
      )}
      {mediaOf === null ? null : (
        <ChatMediaDialog
          controller={controller}
          state={state}
          visit={mediaOf}
          now={at}
          loadPhoto={photos?.load}
          onClose={() => setMediaOf(null)}
          onOpen={(messageId) => {
            setMediaOf(null);
            setInfoOf(null);
            open(mediaOf.conversationId, { messageId });
          }}
        />
      )}
      {infoOf === null || people !== null || mediaOf !== null ? null : (
        <GroupInfoDialog
          controller={controller}
          state={state}
          conversationId={infoOf}
          onClose={() => setInfoOf(null)}
          onAdd={() => setPeople({ kind: 'add', conversationId: infoOf })}
          onMedia={() => setMediaOf({ conversationId: infoOf })}
          onLeft={() => {
            setInfoOf(null);
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}

function InboxRow({
  entry,
  typing,
  face,
  open,
  onOpen,
  onMark,
  onMute,
  topFull,
  onTop,
}: {
  readonly entry: ChatInboxEntry;
  /** Who types in it now, in place of its newest line; null when nobody does. */
  readonly typing: string | null;
  /** Marks it unread for the person, or read. */
  readonly onMark: (unread: boolean) => void;
  readonly onMute: () => void;
  /** As many chats as fit are at the top already, and this one is not among them. */
  readonly topFull: boolean;
  readonly onTop: () => void;
  readonly face: ChatFace;
  readonly open: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  // The open conversation shows its draft in its own field.
  const draft = open ? null : entry.draft;
  const waits = entry.unread > 0 || entry.marked;
  const [choosing, setChoosing] = useState(false);
  return (
    <li
      className="group/row relative"
      // A right click, or a long press on a screen that is touched.
      onContextMenu={(event) => {
        event.preventDefault();
        setChoosing(true);
      }}
    >
      <button
        type="button"
        aria-current={open ? 'true' : undefined}
        onClick={onOpen}
        data-testid={`${TEST_ID}.row.${entry.id}`}
        className={clsx(
          'flex w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary',
          open ? 'bg-info-bg' : 'hover:bg-surface-alt',
        )}
      >
        <ChatFaceMark face={face} name={entry.title} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <OverflowText
              text={entry.title}
              className={clsx(
                'min-w-0 flex-1 text-body text-text',
                waits ? 'font-bold' : 'font-semibold',
              )}
            />
            {entry.top ? (
              <span
                className="inline-flex shrink-0 self-center text-text-muted"
                role="img"
                aria-label={t('auth.chat.top.mark')}
                data-testid={`${TEST_ID}.topMark`}
              >
                <Pin size={16} strokeWidth={2.25} aria-hidden />
              </span>
            ) : null}
            {entry.muted ? (
              <span
                className="inline-flex shrink-0 self-center text-text-muted"
                role="img"
                aria-label={t('auth.chat.mute.mark')}
                data-testid={`${TEST_ID}.muted`}
              >
                <BellOff size={16} strokeWidth={2.25} aria-hidden />
              </span>
            ) : null}
            <span
              className={clsx(
                'shrink-0 text-small group-hover/row:invisible group-has-[:focus-visible]/row:invisible',
                choosing && 'invisible',
                waits && !entry.muted ? 'font-semibold text-primary' : 'text-text-muted',
              )}
            >
              {entry.time}
            </span>
          </span>
          {entry.about === null ? null : (
            <OverflowText text={entry.about} className="text-small text-text-muted" />
          )}
          <span className="flex items-center gap-1.5">
            {entry.tick === null || draft !== null || typing !== null ? null : (
              <Tick tick={entry.tick} />
            )}
            <OverflowText
              text={
                typing !== null
                  ? typing
                  : draft !== null
                    ? t('auth.chat.draft', { text: draft })
                    : entry.preview === ''
                      ? t('auth.chat.empty.none')
                      : entry.preview
              }
              className={clsx(
                'min-w-0 flex-1 text-small',
                typing !== null
                  ? 'text-primary'
                  : draft !== null
                    ? 'font-semibold text-primary'
                    : entry.tick === 'refused'
                      ? 'text-danger'
                      : entry.unread > 0
                        ? 'font-semibold text-text'
                        : 'text-text-muted',
                entry.previewQuiet && draft === null && typing === null && 'italic',
              )}
            />
            {entry.mentioned ? (
              <span
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-info-bg text-primary"
                role="img"
                aria-label={t('auth.chat.mention.mark')}
                data-testid={`${TEST_ID}.mentioned`}
              >
                <AtSign size={12} strokeWidth={2.5} aria-hidden />
              </span>
            ) : null}
            {entry.unread > 0 ? (
              <span
                className={clsx(
                  'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-small font-semibold',
                  entry.muted ? 'bg-text-muted text-white' : 'bg-primary text-white',
                )}
                aria-label={t('auth.chat.unread', { count: entry.unread })}
                data-testid={`${TEST_ID}.unread`}
              >
                {entry.unread > 99 ? '99+' : String(entry.unread)}
              </span>
            ) : entry.marked ? (
              <span
                className={clsx(
                  'mx-1 size-3 shrink-0 rounded-full',
                  entry.muted ? 'bg-text-muted' : 'bg-primary',
                )}
                role="img"
                aria-label={t('auth.chat.mark.dot')}
                data-testid={`${TEST_ID}.marked`}
              />
            ) : null}
          </span>
        </span>
      </button>
      {/* Where the time stands, while the row is pointed at. */}
      <span
        className={clsx(
          'absolute top-1 right-1 opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100',
          choosing && 'opacity-100',
        )}
      >
        <Menu
          open={choosing}
          onOpenChange={setChoosing}
          trigger={
            <IconButton
              icon={EllipsisVertical}
              label={t('auth.chat.rowMore')}
              size="sm"
              data-testid={`${TEST_ID}.rowMore`}
            />
          }
          items={[
            {
              key: 'top',
              label: t(entry.top ? 'auth.chat.top.off' : 'auth.chat.top.on'),
              detail: topFull ? t('auth.chat.top.full', { count: CHAT_TOPS_MAX }) : undefined,
              icon: entry.top ? PinOff : Pin,
              disabled: topFull,
              onSelect: onTop,
              testId: `${TEST_ID}.rowTop`,
            },
            {
              key: 'mark',
              label: t(waits ? 'auth.chat.mark.off' : 'auth.chat.mark.on'),
              icon: waits ? CheckCheck : MessageSquareDot,
              onSelect: () => onMark(!waits),
              testId: `${TEST_ID}.rowMark`,
            },
            {
              key: 'mute',
              label: t(entry.muted ? 'auth.chat.mute.off' : 'auth.chat.mute.on'),
              icon: entry.muted ? Bell : BellOff,
              onSelect: onMute,
              testId: `${TEST_ID}.rowMute`,
            },
          ]}
        />
      </span>
    </li>
  );
}

const ACTION_ICON: Record<ChatLineAction, LucideIcon> = {
  forward: Forward,
  select: ListChecks,
  star: Star,
  unstar: StarOff,
  pin: Pin,
  unpin: PinOff,
  info: CheckCheck,
  reply: CornerUpLeft,
  copy: Copy,
  edit: Pencil,
  history: History,
  delete: Trash2,
  retry: Send,
  discard: Trash2,
};

const TASK_ICON: Record<ChatTaskAction, LucideIcon> = {
  done: ClipboardCheck,
  reopen: Undo2,
  make: ClipboardCheck,
  change: ClipboardPen,
  remove: ClipboardX,
};

const FIND_ICON: Record<ChatSearchKind, LucideIcon> = {
  image: Camera,
  video: Video,
  audio: Mic,
  file: FileText,
  card: ClipboardList,
};

/** A found message in the list: where it is, who wrote it, what it says, and when. */
function FindRow({
  find,
  face,
  open,
  scoped,
  onOpen,
}: {
  readonly find: ChatFind;
  readonly face: ChatFace;
  readonly open: boolean;
  /** Within one conversation: the row is headed by who wrote it, since where is known. */
  readonly scoped: boolean;
  readonly onOpen: () => void;
}): React.JSX.Element {
  const Glyph =
    find.carries === null
      ? null
      : find.record === null
        ? FIND_ICON[find.carries]
        : CARD_ICON[find.record];
  const author = scoped ? null : find.author;
  const title = scoped ? (find.author ?? find.title) : find.title;
  const line = author === null ? find.said : `${author}: ${find.said}`;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={clsx(
          'flex w-full cursor-pointer items-center gap-3 rounded-sm px-2 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-primary',
          open ? 'bg-info-bg' : 'hover:bg-surface-alt',
        )}
        data-testid={`${TEST_ID}.find`}
      >
        {scoped ? null : <ChatFaceMark face={face} name={find.title} />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <OverflowText
              text={title}
              className="min-w-0 flex-1 text-body font-semibold text-text"
            />
            <span className="shrink-0 text-small text-text-muted">{find.time}</span>
          </span>
          <span className="flex items-start gap-1.5 text-small text-text-muted">
            {Glyph === null ? null : <Glyph size={14} aria-hidden className="mt-0.5 shrink-0" />}
            <OverflowText text={line} lines={2} className="min-w-0 flex-1">
              {author === null ? null : `${author}: `}
              {find.parts.map((part, index) =>
                part.hit ? (
                  <strong key={index} className="font-bold text-text">
                    {part.text}
                  </strong>
                ) : (
                  part.text
                ),
              )}
            </OverflowText>
          </span>
        </span>
      </button>
    </li>
  );
}

function Room({
  controller,
  state,
  find,
  conversationId,
  now,
  offline,
  onInfo,
  onSearch,
  photos,
  voices,
  videos,
  files,
  cards,
  canAnnounce,
  recording,
}: {
  /** Whether a voice note is being recorded here, for whoever closes the conversation. */
  readonly recording: React.RefObject<boolean>;
  /** A message found by the search: brought into view, loading older ones until it is held. */
  readonly find: Find | null;
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly conversationId: string;
  readonly now: number;
  readonly offline: boolean;
  readonly onInfo: () => void;
  /** Keeps the search to this conversation and goes to its field. */
  readonly onSearch: () => void;
  readonly photos: StaffChatPhotos | undefined;
  readonly voices: StaffChatVoices | undefined;
  readonly videos: StaffChatVideos | undefined;
  readonly files: StaffChatFiles | undefined;
  readonly cards: StaffChatCards | undefined;
  readonly canAnnounce: boolean;
}): React.JSX.Element | null {
  const { talk, minute } = useStaffChatTalk(state, now, sameTalk);
  const names = useMemo(() => namesOf(talk), [talk]);
  const conversation = useMemo(
    () => conversationsOf(talk).get(conversationId),
    [talk, conversationId],
  );
  const start = useStaffChatStart(
    readUpTo(state, conversationId),
    (after) => firstUnread(state, conversationId, after),
    find !== null || endsWithOwn(talk, conversationId),
    () => controller.sync(),
  );
  const { newFrom, placed, known: toPlace } = start;
  const entries = useMemo(
    () => conversationEntries(talk, conversationId, names, minute, newFrom),
    [talk, conversationId, names, minute, newFrom],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // Whether the newest line is on show: new lines then keep it on show.
  const atEnd = useRef(true);
  // The same, for what is drawn: scrolled up, a button leads back and nothing new counts as seen.
  const [away, setAway] = useState(find !== null);
  const follow = useCallback((end: boolean) => {
    atEnd.current = end;
    setAway(!end);
  }, []);
  const measure = useCallback(() => {
    const box = scroller.current;
    if (box !== null) follow(box.scrollHeight - box.scrollTop - box.clientHeight < 48);
  }, [follow]);
  const heightWas = useRef(0);
  const firstWas = useRef<string | undefined>(undefined);
  const inFront = useWindowInFront();
  // Who is there is asked, and what the person does here is told, only while they are here.
  const here = inFront && !offline;
  const presence = useStaffChatPresence(controller, conversationId, here);
  const { unread, lastSeq } = state.conversations.get(conversationId) ?? NOTHING_HERE;
  // The place being shown, a found message in the middle or "Pesan baru" at the top: lines arriving
  // and pictures loading keep it there until the person scrolls away themselves.
  const shownPlace = useRef<{ readonly query: string; readonly block: 'center' | 'start' } | null>(
    null,
  );
  const showPlace = useCallback(() => {
    const place = shownPlace.current;
    if (place === null) return;
    scroller.current?.querySelector(place.query)?.scrollIntoView({ block: place.block });
  }, []);
  const naming = useMemo(
    () => (conversation === undefined ? undefined : chatNaming(mentionPeople(talk, conversation))),
    [conversation, talk],
  );
  const kept = useMemo(
    () => stagedIn(state, conversationId, minute),
    [state, conversationId, minute],
  );
  const room = useStaffChatRoom({
    actions: controller,
    conversationId,
    draft: state.drafts.get(conversationId) ?? '',
    staged: kept.staged,
    filesGone: kept.filesGone,
    unread,
    marked: conversation?.marked,
    lastSeq,
    seen: inFront && !away && !start.placing,
    here,
    onSent: useCallback(() => {
      shownPlace.current = null;
      follow(true);
    }, [follow]),
    capture: photos?.capture,
    pick: photos?.pick,
    pickMany: photos?.pickMany,
    keepPhoto: photos?.keep,
    voices,
    recordVideo: videos?.record,
    pickVideo: files?.pickVideo,
    keepVideo: files?.keepVideo,
    pickFile: files?.pick,
    keepFile: files?.keep,
    canCard: cards !== undefined && cards.sources.length > 0,
    naming,
    canAnnounce: canAnnounce && conversation !== undefined && conversation.kind !== 'direct',
  });
  useStaffChatStartOlder(start, room);
  recording.current = room.voice.busy;
  useEffect(
    () => () => {
      recording.current = false;
    },
    [recording],
  );
  const { note: doneNote, say } = useDoneNote();
  const incoming = useIncomingFiles(
    room,
    field,
    conversation === undefined || peerGone(state, conversation),
  );
  const [readersOf, setReadersOf] = useState<string | null>(null);
  const readersLine = entries.find(
    (entry): entry is MessageEntry => entry.kind === 'message' && entry.line.id === readersOf,
  )?.line;
  const [infoOf, setInfoOf] = useState<string | null>(null);
  const infoEntry = entries.find(
    (entry): entry is MessageEntry => entry.kind === 'message' && entry.line.id === infoOf,
  );
  /** What is being sent on, and how it is named over the choice of chats. */
  const [forwarding, setForwarding] = useState<{
    readonly ids: readonly string[];
    readonly said: string;
  } | null>(null);
  const lines = useMemo(
    () => entries.flatMap((entry) => (entry.kind === 'message' ? entry.line : [])),
    [entries],
  );
  const selection = useStaffChatSelection({
    stands: useCallback(
      (chosen: ReadonlySet<string>) => selectedLines(lines, chosen).map((line) => line.id),
      [lines],
    ),
    most: CHAT_SELECT_MAX,
  });
  const { active: selecting, chosen, toggle: toggleSelection } = selection;
  const firstBox = useRef<HTMLElement>(null);
  const ticks = useMemo(
    (): Ticks | null => (selecting ? { chosen, onTick: toggleSelection, first: firstBox } : null),
    [selecting, chosen, toggleSelection],
  );
  const endSelection = selection.leave;
  const leaveSelection = useCallback(() => {
    endSelection();
    // The field is back once this is drawn.
    requestAnimationFrame(() => field.current?.focus());
  }, [endSelection]);
  const ticked = selecting ? selectedLines(lines, chosen) : [];
  const [deletingAll, setDeletingAll] = useState<ChatSelectionOffer | null>(null);
  const nowRef = useRef(now);
  nowRef.current = now;
  const taskForm = useStaffChatTask({
    setTask: controller.setTask,
    now: useCallback(() => nowRef.current, []),
  });
  const [untasking, setUntasking] = useState<MessageEntry | null>(null);
  const [deleting, setDeleting] = useState<MessageEntry | null>(null);
  const [discarding, setDiscarding] = useState<MessageEntry | null>(null);
  const [versionsOf, setVersionsOf] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{
    readonly photos: readonly ChatAttachment[];
    readonly index: number;
    readonly title: string;
  } | null>(null);
  const loadPhoto = photos?.load;
  const openPhoto = useCallback(
    (entry: MessageEntry, index: number) =>
      setViewing({
        photos: entry.line.media,
        index,
        title: entry.line.mine ? t('auth.chat.you') : (names.person(entry.line.authorId) ?? '…'),
      }),
    [names],
  );

  // New lines at the end keep the end on show; older ones fetched above leave the view where it is.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box === null) return;
    // The oldest line, not the day over it: an older page of the same day keeps the day.
    const first = entries.find((entry) => entry.kind !== 'day')?.key;
    if (shownPlace.current !== null) showPlace();
    else if (atEnd.current) box.scrollTop = box.scrollHeight;
    else if (first !== firstWas.current) {
      box.scrollTop += box.scrollHeight - heightWas.current;
    }
    heightWas.current = box.scrollHeight;
    firstWas.current = first;
    // With nothing to scroll the newest line is on show, and no scrolling will tell.
    if (box.scrollHeight <= box.clientHeight) follow(true);
  }, [entries, showPlace, follow]);
  // Opened from the list, the field is ready to type in; opened at a find, the person is still
  // searching, and the search keeps the keyboard.
  const openedAtFind = useRef(find !== null);
  useEffect(() => {
    if (!openedAtFind.current) field.current?.focus();
  }, []);
  // A message found by the search may be older than anything held: the older pages are fetched
  // one after another until it is here, then it is brought into view and marked for a moment.
  const [seeking, setSeeking] = useState(find?.messageId ?? null);
  const [marked, setMarked] = useState<string | null>(null);
  useEffect(() => {
    setSeeking(find?.messageId ?? null);
    if (find?.note !== undefined) say(find.note);
  }, [find, say]);
  useEffect(() => {
    if (marked === null) return undefined;
    const timer = setTimeout(() => setMarked(null), ARRIVED_MS);
    return () => clearTimeout(timer);
  }, [marked]);
  const seekOlder = room.seekOlder;
  const olderStage = room.older;
  const hasOlderNow = state.loaded.get(conversationId)?.hasOlder ?? false;
  useEffect(() => {
    if (seeking === null) return;
    if (entries.some((entry) => entry.kind === 'message' && entry.line.id === seeking)) {
      follow(false);
      const id = seeking;
      setSeeking(null);
      setMarked(id);
      shownPlace.current = { query: `[data-message="${id}"]`, block: 'center' };
      requestAnimationFrame(() => {
        showPlace();
        measure();
      });
      return;
    }
    if (!hasOlderNow || olderStage === 'offline' || olderStage === 'failed') {
      setSeeking(null);
      if (hasOlderNow) say(t('auth.chat.pins.lost'), undefined, undefined, 'danger');
    } else if (olderStage === 'idle') {
      follow(false);
      seekOlder();
    }
  }, [seeking, entries, hasOlderNow, olderStage, seekOlder, showPlace, follow, measure, say]);
  // Opened with something unread, the conversation starts at the first of it.
  useLayoutEffect(() => {
    if (!toPlace) return;
    follow(false);
    shownPlace.current = { query: '[data-new-line]', block: 'start' };
    showPlace();
    measure();
    // All of it fits: the newest line stays on show as more comes.
    if (atEnd.current) shownPlace.current = null;
    placed();
  }, [toPlace, placed, follow, showPlace, measure]);
  const pins = useStaffChatPins({
    pins: useMemo(() => pinEntries(talk, conversationId, names), [talk, conversationId, names]),
    most: CHAT_PINS_MAX,
    onPin: useCallback((messageId: string) => controller.pin(messageId, true), [controller]),
    onGo: setSeeking,
  });
  // The field growing (a second line, the bar of what is answered) keeps the end on show too.
  useEffect(() => {
    const box = scroller.current;
    if (box === null) return;
    const watch = new ResizeObserver(() => {
      if (shownPlace.current !== null) showPlace();
      else if (atEnd.current) box.scrollTop = box.scrollHeight;
    });
    watch.observe(box);
    return () => watch.disconnect();
  }, [showPlace]);

  // Read as a line is pressed, so the lines are not drawn again for them.
  const runNow = useRef<(action: ChatLineAction, entry: MessageEntry) => void>(nothing);
  const runTaskNow = useRef<(action: ChatTaskAction, entry: MessageEntry) => void>(nothing);
  const act = useCallback(
    (action: ChatLineAction, entry: MessageEntry) => runNow.current(action, entry),
    [],
  );
  const actTask = useCallback(
    (action: ChatTaskAction, entry: MessageEntry) => runTaskNow.current(action, entry),
    [],
  );

  if (conversation === undefined) return null;
  const title = conversationTitle(conversation, state.userId, names);
  // One short line: who is typing must not change the height of the header.
  const there =
    presenceText(presence, conversation.kind, names, now) ??
    (conversation.kind === 'direct'
      ? conversationSubtitle(conversation)
      : t('auth.chat.members', { count: conversation.members.length }));
  const subtitle =
    [peerAbout(talk)(conversation), there].filter((part) => part !== null).join(' · ') || null;
  const closed = peerGone(talk, conversation);
  const hasOlder = state.loaded.get(conversationId)?.hasOlder ?? false;

  const targetOf = (entry: MessageEntry): StaffChatTarget => ({
    messageId: entry.line.id,
    author: entry.line.mine ? t('auth.chat.you') : (names.person(entry.line.authorId) ?? '…'),
    text: entry.said,
  });
  const unpin = (messageId: string): void => {
    controller.pin(messageId, false);
    say(t('auth.chat.pins.removed'), () => {
      controller.pin(messageId, true, true);
      return Promise.resolve();
    });
  };
  const run = (action: ChatLineAction, entry: MessageEntry): void => {
    switch (action) {
      case 'reply':
        room.reply(targetOf(entry));
        return;
      case 'pin':
      case 'unpin':
        if (action === 'pin') pins.pin(entry.line.id);
        else unpin(entry.line.id);
        return;
      case 'forward':
        setForwarding({ ids: [entry.line.id], said: entry.said });
        return;
      case 'select':
        selection.start(entry.line.id);
        return;
      case 'star':
      case 'unstar':
        controller.star([entry.line.id], action === 'star');
        return;
      case 'info':
        setInfoOf(entry.line.id);
        return;
      case 'copy':
        copyWords(entry.line.body);
        return;
      case 'edit':
        room.edit({ ...targetOf(entry), text: entry.line.body });
        return;
      case 'delete':
        setDeleting(entry);
        return;
      case 'history':
        setVersionsOf(entry.line.id);
        return;
      case 'retry':
        if (entry.line.changeId !== null) controller.retry(entry.line.changeId);
        return;
      case 'discard':
        setDiscarding(entry);
        return;
    }
  };

  const together = (offer: ChatSelectionOffer): void => {
    const count = offer.ids.length;
    switch (offer.step) {
      case 'forward': {
        const only = entries.find((entry) => entry.key === offer.ids[0]);
        setForwarding({
          ids: offer.ids,
          said:
            count === 1 && only?.kind === 'message'
              ? only.said
              : t('auth.chat.select.many', { count }),
        });
        return;
      }
      case 'delete':
        setDeletingAll(offer);
        return;
      case 'copy':
        copyWords(copiedText(talk, names, ticked, offer.ids));
        say(
          offer.skipped === 0
            ? t('auth.chat.select.copied', { count })
            : t('auth.chat.select.copiedSome', { count, skipped: offer.skipped }),
        );
        break;
      case 'star':
      case 'unstar':
        controller.star(offer.ids, offer.step === 'star');
        say(t(offer.step === 'star' ? 'auth.chat.star.given' : 'auth.chat.star.taken', { count }));
        break;
    }
    leaveSelection();
  };

  const runTask = (action: ChatTaskAction, entry: MessageEntry): void => {
    switch (action) {
      case 'done':
        controller.doneTask(entry.line.id, true);
        return;
      case 'reopen':
        controller.doneTask(entry.line.id, false);
        return;
      case 'make':
      case 'change':
        taskForm.open({ messageId: entry.line.id, task: entry.line.task });
        return;
      case 'remove':
        setUntasking(entry);
        return;
    }
  };

  runNow.current = run;
  runTaskNow.current = runTask;

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      data-testid={`${TEST_ID}.room`}
      data-conversation={conversationId}
      // Its bottom is written in: a toast shows over the list of chats instead.
      data-toasts="aside"
      {...incoming.handlers}
    >
      {incoming.area}
      {/* In a window zoomed in, the actions go under the name instead of past the edge. */}
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 border-b border-border px-6 py-2 max-[800px]:px-3">
        <ChatFaceMark face={faceOf(conversation, state.userId, title)} name={title} />
        <div className="flex min-w-0 flex-1 basis-24 flex-col">
          <h2 className="flex items-center gap-2 text-body font-bold text-text">
            <OverflowText text={title} />
            {conversation.muted ? (
              <span
                className="inline-flex shrink-0 text-text-muted"
                role="img"
                aria-label={t('auth.chat.mute.mark')}
                data-testid={`${TEST_ID}.mutedHere`}
              >
                <BellOff size={16} strokeWidth={2.25} aria-hidden />
              </span>
            ) : null}
          </h2>
          {subtitle === null ? null : (
            <span
              className={clsx(
                'flex min-w-0 text-small',
                presence !== null && presence.typing.length > 0
                  ? 'text-primary'
                  : 'text-text-muted',
              )}
              data-testid={`${TEST_ID}.subtitle`}
            >
              <OverflowText text={subtitle} />
            </span>
          )}
        </div>
        <Button
          label={t('auth.chat.find.inChat')}
          icon={Search}
          variant="text"
          size="sm"
          onClick={onSearch}
          data-testid={`${TEST_ID}.searchIn`}
        />
        <Tooltip
          label={t(conversation.muted ? 'auth.chat.mute.offNote' : 'auth.chat.mute.note')}
          side="bottom"
        >
          <Button
            label={t(conversation.muted ? 'auth.chat.mute.off' : 'auth.chat.mute.on')}
            icon={conversation.muted ? Bell : BellOff}
            variant="text"
            // A direct chat has nobody to list, so this ends the bar.
            edge={conversation.kind === 'direct' ? 'end' : undefined}
            size="sm"
            onClick={() => controller.mute(conversationId, !conversation.muted)}
            data-testid={`${TEST_ID}.mute`}
          />
        </Tooltip>
        <Button
          edge="end"
          label={
            conversation.kind === 'group'
              ? t('auth.chat.group.info')
              : conversation.kind === 'direct'
                ? t('auth.chat.kept.info')
                : t('auth.chat.group.people')
          }
          icon={conversation.kind === 'direct' ? Info : Users}
          variant="text"
          size="sm"
          onClick={onInfo}
          data-testid={`${TEST_ID}.info`}
        />
      </header>
      <PinsBar pins={pins} onUnpin={selecting ? undefined : unpin} />
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scroller}
          onScroll={(event) => {
            measure();
            if (
              event.currentTarget.scrollTop < 96 &&
              !atEnd.current &&
              hasOlder &&
              room.older === 'idle'
            ) {
              room.loadOlder();
            }
          }}
          onWheel={() => (shownPlace.current = null)}
          onPointerDown={() => (shownPlace.current = null)}
          onKeyDown={() => (shownPlace.current = null)}
          className="flex min-h-0 flex-1 flex-col scroll-pane-6 py-4"
          data-testid={`${TEST_ID}.lines`}
        >
          {/* Its right side is kept free for the way back down, which then covers nothing. */}
          <div className="mx-auto mt-auto flex w-full max-w-4xl flex-col gap-1 pr-7">
            {hasOlder ? (
              <div className="flex flex-col items-center gap-1 pb-2">
                {room.older === 'loading' ? (
                  <Spinner />
                ) : (
                  <Button
                    label={t('auth.chat.older')}
                    variant="text"
                    size="sm"
                    onClick={() => {
                      follow(false);
                      room.loadOlder();
                    }}
                    data-testid={`${TEST_ID}.older`}
                  />
                )}
                {room.older === 'offline' ? (
                  <span className="text-small text-text-muted">{t('auth.chat.needsInternet')}</span>
                ) : null}
              </div>
            ) : null}
            {entries.length === 0 ? (
              <p className="py-6 text-center text-body text-text-muted">
                {t('auth.chat.empty.none')}
              </p>
            ) : null}
            <Lines
              entries={entries}
              marked={marked}
              minute={minute}
              closed={closed}
              names={names}
              me={state.userId}
              field={field}
              ticks={ticks}
              firstBox={firstBox}
              // While a voice note is being recorded its bar keeps the field's place.
              selects={!room.voice.busy}
              onAct={act}
              onTask={actTask}
              onQuote={setSeeking}
              onReact={controller.react}
              onAck={controller.ack}
              onReaders={setReadersOf}
              onOpenPhoto={openPhoto}
              loadPhoto={loadPhoto}
              voices={voices}
              videos={videos}
              files={files}
              cards={cards}
            />
          </div>
        </div>
        {away && !selecting ? (
          // At the side and round, so the words behind it stay readable.
          <span className="absolute right-3 bottom-3 rounded-full bg-surface shadow-md">
            <IconButton
              icon={ArrowDown}
              label={
                unread > 0 ? t('auth.chat.newestCount', { count: unread }) : t('auth.chat.newest')
              }
              tooltipSide="left"
              className="rounded-full! border border-border"
              onClick={() => {
                shownPlace.current = null;
                follow(true);
                const box = scroller.current;
                if (box !== null) box.scrollTop = box.scrollHeight;
              }}
              data-testid={`${TEST_ID}.newest`}
            />
            {unread > 0 ? (
              <span
                aria-hidden
                className="tabular pointer-events-none absolute -top-2 -right-1 min-w-5 rounded-full bg-primary px-1.5 text-center text-small font-semibold text-white"
              >
                {unread}
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
      {doneNote === null ? null : (
        <p className="px-6 py-2 text-small text-text-muted" role="status">
          {doneNote}
        </p>
      )}
      {selecting ? (
        <SelectBar
          count={ticked.length}
          offers={selectionOffers(ticked)}
          full={selection.full}
          onStep={together}
          onLeave={leaveSelection}
        />
      ) : closed ? (
        <p
          className="flex items-center justify-center gap-2 border-t border-border px-6 py-4 text-body text-text-muted"
          data-testid={`${TEST_ID}.closed`}
        >
          <Ban size={16} aria-hidden className="shrink-0" />
          {t('auth.chat.peerGone', { name: title })}
        </p>
      ) : (
        <Composer
          room={room}
          field={field}
          loadPhoto={loadPhoto}
          canVideo={videos?.record !== undefined}
          voices={voices}
          canAnnounce={canAnnounce && conversation.kind !== 'direct'}
        />
      )}
      {room.pickingCard && cards !== undefined ? (
        <EverywhereDialog
          sources={cards.sources}
          onOpen={room.stageCard}
          onClose={room.closeCardPicker}
          words={{
            title: t('auth.chat.card.pick'),
            placeholder: t('auth.chat.card.search'),
            hint: t('auth.chat.card.hint'),
          }}
        />
      ) : null}
      {viewing === null || loadPhoto === undefined ? null : (
        <MessagePhotoViewer
          photos={viewing.photos}
          index={viewing.index}
          load={loadPhoto}
          title={viewing.title}
          handoff={files?.handoff}
          onIndexChange={(index) => setViewing({ ...viewing, index })}
          onClose={() => setViewing(null)}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('auth.chat.delete.title')}
        message={t('auth.chat.delete.body')}
        confirmLabel={t('auth.chat.delete.confirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (deleting !== null) controller.remove(deleting.line.id);
          setDeleting(null);
        }}
        onCancel={() => setDeleting(null)}
        testId={`${TEST_ID}.delete`}
      />
      <DeleteTickedDialog
        offer={deletingAll}
        onDelete={(ids) => {
          controller.removeAll(ids);
          setDeletingAll(null);
          leaveSelection();
        }}
        onClose={() => setDeletingAll(null)}
      />
      <ConfirmDialog
        open={discarding !== null}
        title={t('auth.chat.discardAsk.title')}
        message={t('auth.chat.discardAsk.body')}
        confirmLabel={t('auth.chat.discard')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (discarding?.line.changeId != null) controller.discard(discarding.line.changeId);
          setDiscarding(null);
        }}
        onCancel={() => setDiscarding(null)}
        testId={`${TEST_ID}.discard`}
      />
      <ConfirmDialog
        open={untasking !== null}
        title={t('auth.chat.task.removeTitle')}
        message={t('auth.chat.task.removeBody')}
        confirmLabel={t('auth.chat.task.remove')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          if (untasking !== null) controller.removeTask(untasking.line.id);
          setUntasking(null);
        }}
        onCancel={() => setUntasking(null)}
        testId={`${TEST_ID}.task.removeAsk`}
      />
      <TaskDialog form={taskForm} state={state} conversation={conversation} now={now} />
      {readersLine === undefined ? null : (
        <ReadersDialog
          readers={announcementReaders(state, readersLine, names)}
          onClose={() => setReadersOf(null)}
        />
      )}
      {infoEntry === undefined ? null : (
        <MessageInfoDialog
          title={actionLabel('info', infoEntry.line)}
          said={infoEntry.said}
          readers={readerNames(state, infoEntry.line, names)}
          onClose={() => setInfoOf(null)}
        />
      )}
      {forwarding === null ? null : (
        <ForwardDialog
          state={state}
          names={names}
          now={now}
          said={forwarding.said}
          onForward={(conversationIds) => {
            const count = forwarding.ids.length;
            const sent = controller.forward(forwarding.ids, conversationIds);
            setForwarding(null);
            if (selecting) leaveSelection();
            if (sent.length > 0) {
              say(
                count === 1
                  ? t('auth.chat.forward.done')
                  : t('auth.chat.select.forwarded', { count }),
              );
            }
          }}
          onClose={() => setForwarding(null)}
        />
      )}
      <ConfirmDialog
        open={pins.replacing !== null}
        title={t('auth.chat.pins.fullTitle')}
        message={t('auth.chat.pins.fullBody', {
          count: CHAT_PINS_MAX,
          text: (pins.replacing?.text ?? '').replace(/[ \t\r\n]+/g, ' ').slice(0, 80),
        })}
        confirmLabel={t('auth.chat.pins.fullConfirm')}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        onConfirm={pins.replace}
        onCancel={pins.keep}
        testId={`${TEST_ID}.pinsFull`}
      />
      {versionsOf === null ? null : (
        <VersionsDialog
          controller={controller}
          messageId={versionsOf}
          onClose={() => setVersionsOf(null)}
        />
      )}
    </section>
  );
}

/**
 * The messages pinned in the conversation, one at a time: pressing it goes to the message, and the
 * next press goes to the one pinned before it.
 */
function PinsBar({
  pins,
  onUnpin,
}: {
  readonly pins: StaffChatPins<ChatPinEntry>;
  /** Absent while messages are being ticked. */
  readonly onUnpin: ((messageId: string) => void) | undefined;
}): React.JSX.Element | null {
  const { shown, position, total } = pins;
  if (shown === null) return null;
  const place = total > 1 ? t('auth.chat.pins.position', { index: position, total }) : null;
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b border-border pr-5 max-[800px]:pr-2"
      data-testid={`${TEST_ID}.pins`}
    >
      <button
        type="button"
        aria-label={[t('auth.chat.pins.open'), place, `${shown.author}: ${shown.text}`]
          .filter((part) => part !== null)
          .join(', ')}
        onClick={pins.press}
        className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1 pl-6 text-left transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary max-[800px]:pl-3"
        data-testid={`${TEST_ID}.pinOpen`}
      >
        <Pin size={16} aria-hidden className="shrink-0 text-primary" />
        <span className="flex min-w-0 flex-1 flex-col">
          <OverflowText
            text={place === null ? shown.author : `${shown.author} · ${place}`}
            className="text-small font-semibold text-primary"
          />
          <OverflowText text={shown.text} className="text-small text-text" />
        </span>
      </button>
      {onUnpin === undefined ? null : (
        <IconButton
          icon={PinOff}
          label={t('auth.chat.action.unpin')}
          size="sm"
          onClick={() => onUnpin(shown.messageId)}
          data-testid={`${TEST_ID}.pinRemove`}
        />
      )}
    </div>
  );
}

type BubbleProps = Parameters<typeof Bubble>[0];

/** The lines of an open conversation. Drawn apart from its field, so a letter typed redraws none. */
const Lines = memo(function Lines({
  entries,
  marked,
  minute,
  closed,
  names,
  me,
  field,
  ticks,
  firstBox,
  selects,
  onAct,
  onTask,
  onQuote,
  onReact,
  onAck,
  onReaders,
  onOpenPhoto,
  loadPhoto,
  voices,
  videos,
  files,
  cards,
}: Omit<BubbleProps, 'entry' | 'marked' | 'actions' | 'nameOf' | 'readOnly' | 'removed'> & {
  readonly entries: readonly ChatEntry[];
  /** Several messages are being ticked; null while none are. */
  readonly ticks: Ticks | null;
  /** Ticking may start from a message's menu. */
  readonly selects: boolean;
  /** The message just found. */
  readonly marked: string | null;
  readonly minute: number;
  readonly closed: boolean;
  readonly names: ReturnType<typeof namesOf>;
}): React.JSX.Element {
  const nameOf = (userId: string): string =>
    userId === me ? t('auth.chat.you') : (names.person(userId) ?? '…');
  return (
    <>
      {entries.map((entry) =>
        entry.kind === 'new' ? (
          <p
            key={entry.key}
            data-new-line
            className="flex items-center gap-3 py-2 text-small font-semibold text-primary before:h-px before:flex-1 before:bg-primary after:h-px after:flex-1 after:bg-primary"
            data-testid={`${TEST_ID}.newLine`}
          >
            {entry.text}
          </p>
        ) : entry.kind === 'day' ? (
          <p key={entry.key} className="flex justify-center py-2">
            <span className="rounded-full bg-surface-alt px-3 py-0.5 text-small font-semibold text-text-muted">
              {entry.text}
            </span>
          </p>
        ) : entry.kind === 'note' ? (
          <p key={entry.key} className="py-1 text-center text-small text-text-muted">
            {entry.text}
          </p>
        ) : (
          <Tickable
            key={entry.key}
            id={entry.line.id}
            ticks={ticks}
            can={lineSelects(entry.line)}
            label={[entry.author, entry.said, entry.time]
              .filter((part) => part !== null)
              .join(', ')}
          >
            <Bubble
              entry={entry}
              marked={entry.line.id === marked}
              actions={lineActions(entry.line, minute, closed).filter(
                (action) => action !== 'select' || selects,
              )}
              firstBox={firstBox}
              onAct={onAct}
              field={field}
              onQuote={onQuote}
              onTask={onTask}
              me={me}
              nameOf={nameOf}
              onReact={onReact}
              onAck={onAck}
              onReaders={onReaders}
              loadPhoto={loadPhoto}
              voices={voices}
              videos={videos}
              files={files}
              cards={cards}
              onOpenPhoto={onOpenPhoto}
            />
          </Tickable>
        ),
      )}
    </>
  );
});

function Bubble({
  entry,
  readOnly = false,
  removed = null,
  marked,
  actions,
  onAct,
  field,
  firstBox,
  onQuote,
  onTask,
  loadPhoto,
  onOpenPhoto,
  voices,
  videos,
  files,
  cards,
  me,
  nameOf,
  onReact,
  onAck,
  onReaders,
}: {
  readonly entry: MessageEntry;
  /** Only read, as an owner looking over a conversation does: nothing on it is pressed. */
  readonly readOnly?: boolean;
  /** "Dihapus hari ini 12.39" on a deleted message an owner reads as it was written. */
  readonly removed?: string | null;
  /** Just found by the search: ringed for a moment. */
  readonly marked: boolean;
  readonly actions: readonly ChatLineAction[];
  readonly onAct: (action: ChatLineAction, entry: MessageEntry) => void;
  /** Where an answer or a rewrite is typed. */
  readonly field?: React.RefObject<HTMLTextAreaElement | null> | undefined;
  /** The box of the message ticking starts with. */
  readonly firstBox?: React.RefObject<HTMLElement | null> | undefined;
  /** Brings the message a quote is of into view. */
  readonly onQuote?: ((messageId: string) => void) | undefined;
  /** What the person does about the message's task. */
  readonly onTask: (action: ChatTaskAction, entry: MessageEntry) => void;
  readonly loadPhoto: ThumbnailLoader | undefined;
  readonly onOpenPhoto: (entry: MessageEntry, index: number) => void;
  readonly voices: StaffChatVoices | undefined;
  readonly videos: StaffChatVideos | undefined;
  readonly files: StaffChatFiles | undefined;
  readonly cards: StaffChatCards | undefined;
  readonly me: string;
  /** A person's name as this reader sees it: "Anda" for themselves. */
  readonly nameOf: (userId: string) => string;
  readonly onReact: (messageId: string, emoji: ChatReactionEmoji | null) => void;
  /** The reader confirms an announcement. */
  readonly onAck: (messageId: string) => void;
  /** The writer opens the list of who has and has not confirmed. */
  readonly onReaders: (messageId: string) => void;
}): React.JSX.Element {
  const { line, quote } = entry;
  const [reacting, setReacting] = useState<'no' | 'usual' | 'all'>('no');
  const counts = reactionCounts(line, me);
  const own = line.reactions.find((reaction) => reaction.userId === me)?.emoji ?? null;
  const hasVoice = line.voice !== null && voices !== undefined;
  const playVideo = videos?.play;
  const hasVideo = line.video !== null && playVideo !== undefined;
  const hasPhotos = line.media.length > 0 && loadPhoto !== undefined;
  const hasFile = line.file !== null && files !== undefined;
  const itemOf = (action: ChatLineAction): MenuItem => ({
    key: action,
    label: actionLabel(action, line),
    icon: ACTION_ICON[action],
    tone: action === 'delete' || action === 'discard' ? 'danger' : 'plain',
    onSelect: () => onAct(action, entry),
    ...(action === 'reply' || action === 'edit' ? { thenFocus: field } : {}),
    ...(action === 'select' ? { thenFocus: firstBox } : {}),
  });
  const taskItems = (readOnly ? [] : taskActions(line, me)).map((action): MenuItem => ({
    key: `task-${action}`,
    label: taskActionLabel(action),
    icon: TASK_ICON[action],
    tone: action === 'remove' ? 'danger' : 'plain',
    onSelect: () => onTask(action, entry),
  }));
  const { usual, rare, last } = lineMenu(actions);
  const first = [...usual.map(itemOf), ...taskItems.filter((item) => item.tone !== 'danger')];
  // What takes something away comes last, whatever the message offers.
  const taking = [...taskItems.filter((item) => item.tone === 'danger'), ...last.map(itemOf)];
  const items: MenuItem[] = [
    ...first,
    ...(rare.length === 0
      ? []
      : [
          {
            key: 'rare',
            label: t('auth.chat.select.more'),
            icon: Ellipsis,
            onSelect: () => undefined,
            items: rare.map(itemOf),
            testId: `${TEST_ID}.moreRare`,
          },
        ]),
    ...taking.map((item, at) =>
      at === 0 && first.length > 0 ? { ...item, separated: true } : item,
    ),
  ];
  return (
    <div
      className={clsx(
        'group flex flex-col gap-1',
        line.mine ? 'items-end' : 'items-start',
        entry.author === null ? '' : 'pt-2',
      )}
      data-testid={`${TEST_ID}.message`}
      data-message={line.id}
    >
      <div className={clsx('flex max-w-[78%] items-start gap-1', line.mine && 'flex-row-reverse')}>
        <div
          className={clsx(
            'flex min-w-0 flex-col gap-1 rounded-lg',
            marked && 'outline-2 -outline-offset-2 outline-primary',
            hasPhotos ? 'px-1.5 pt-1.5 pb-2' : 'px-3 py-2',
            removed !== null
              ? 'border-l-[3px] border-danger bg-danger-bg'
              : line.mine
                ? 'bg-info-bg'
                : 'bg-surface-alt',
            removed === null && entry.announcement !== null && 'border-l-[3px] border-primary',
          )}
        >
          {entry.author === null ? null : (
            <span className="text-small font-bold" style={{ color: identityColor(line.authorId) }}>
              {entry.author}
            </span>
          )}
          {removed === null ? null : (
            <span
              className="flex items-center gap-1.5 text-small font-bold text-danger"
              data-testid={`${TEST_ID}.removed`}
            >
              <Trash2 size={14} aria-hidden className="shrink-0" />
              {removed}
            </span>
          )}
          {line.forwarded ? (
            <span
              className="flex items-center gap-1.5 text-small text-text-muted italic"
              data-testid={`${TEST_ID}.forwarded`}
            >
              <Forward size={14} aria-hidden className="shrink-0" />
              {t('auth.chat.forward.mark')}
            </span>
          ) : null}
          {entry.announcement === null ? null : (
            <span
              className="flex items-center gap-1.5 text-small font-bold text-primary"
              data-testid={`${TEST_ID}.announcement`}
            >
              <Megaphone size={14} aria-hidden className="shrink-0" />
              {t('auth.chat.announce.label')}
            </span>
          )}
          {quote === null ? null : (
            <button
              type="button"
              disabled={onQuote === undefined}
              onClick={() => onQuote?.(quote.messageId)}
              className="flex cursor-pointer flex-col rounded-sm border-l-2 border-primary bg-surface px-2 py-1 text-left transition-colors enabled:hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default"
              data-testid={`${TEST_ID}.quote`}
            >
              <span className="text-small font-semibold text-primary">{quote.author}</span>
              <OverflowText text={quote.text} lines={2} className="text-small text-text-muted" />
            </button>
          )}
          {hasPhotos ? (
            <MessagePhotos
              photos={line.media}
              arriving={line.arriving}
              load={loadPhoto}
              onOpen={(index) => onOpenPhoto(entry, index)}
            />
          ) : null}
          {line.video !== null && playVideo !== undefined ? (
            <MessageVideo
              video={line.video}
              onPlay={() => {
                if (line.video !== null) playVideo(line.video, entry.said);
              }}
              handoff={files?.handoff}
              testId={`${TEST_ID}.video.${line.id}`}
            />
          ) : null}
          {line.file !== null && files?.handoff !== undefined ? (
            <MessageFile
              file={line.file}
              handoff={files.handoff}
              testId={`${TEST_ID}.file.${line.id}`}
            />
          ) : null}
          {line.location === null ? null : (
            <MessagePlace place={line.location} testId={`${TEST_ID}.place.${line.id}`} />
          )}
          {line.card === null ? null : (
            <MessageCard
              card={line.card}
              cards={cards}
              place={entry.cardPlace}
              testId={`${TEST_ID}.card.${line.id}`}
            />
          )}
          {line.voice !== null && voices !== undefined ? (
            <MessageVoice
              voice={line.voice}
              voices={voices}
              testId={`${TEST_ID}.voice.${line.id}`}
            />
          ) : null}
          <span
            className={clsx(
              'flex flex-wrap items-end justify-end gap-x-3 gap-y-0.5',
              hasPhotos && 'px-1.5',
            )}
          >
            {line.deleted ? (
              <span className="flex min-w-0 flex-auto items-center gap-1.5 text-body text-text-muted italic">
                <Ban size={14} aria-hidden className="shrink-0" />
                {entry.text}
              </span>
            ) : (
              <span className="min-w-0 flex-auto text-body break-words whitespace-pre-wrap text-text">
                {entry.text === ''
                  ? hasPhotos ||
                    hasVoice ||
                    hasVideo ||
                    hasFile ||
                    line.card !== null ||
                    line.location !== null
                    ? ''
                    : entry.said
                  : entry.parts.map((part, at) =>
                      part.mention ? (
                        <strong
                          key={at}
                          className={clsx(
                            'font-semibold text-primary',
                            part.me === true && 'rounded-sm bg-info-bg px-0.5',
                          )}
                        >
                          {part.text}
                        </strong>
                      ) : part.link !== undefined ? (
                        <MessageLink
                          key={at}
                          part={part}
                          copy={copyWords}
                          testId={`${TEST_ID}.link`}
                        />
                      ) : at === entry.parts.length - 1 ? (
                        holdLastWord(part.text)
                      ) : (
                        part.text
                      ),
                    )}
              </span>
            )}
            <span className="flex shrink-0 items-center gap-1 text-small text-text-muted">
              {line.edited && !line.deleted ? <span>{t('auth.chat.edited')}</span> : null}
              {line.tick === 'waiting' || line.tick === 'uploading' ? (
                <span>{`${entry.tickLabel} ·`}</span>
              ) : null}
              {line.starred ? (
                <span
                  className="inline-flex"
                  role="img"
                  aria-label={t('auth.chat.star.mark')}
                  data-testid={`${TEST_ID}.starred`}
                >
                  <Star size={12} fill="currentColor" aria-hidden />
                </span>
              ) : null}
              <span>{entry.time}</span>
              {line.tick === null || line.deleted ? null : (
                <span className="inline-flex" role="img" aria-label={entry.tickLabel ?? undefined}>
                  <Tick tick={line.tick} />
                </span>
              )}
            </span>
          </span>
        </div>
        {lineReacts(line) && !readOnly ? (
          <IconButton
            icon={SmilePlus}
            label={t('auth.chat.reaction.pick')}
            size="sm"
            className="shrink-0 in-data-ticking:invisible"
            aria-expanded={reacting !== 'no'}
            onClick={() => setReacting((was) => (was === 'no' ? 'usual' : 'no'))}
            data-testid={`${TEST_ID}.react`}
          />
        ) : null}
        {items.length === 0 ? null : (
          <Menu
            // Beside the message, so it is plain which one it is for.
            side={line.mine ? 'left' : 'right'}
            align="start"
            trigger={
              <IconButton
                icon={EllipsisVertical}
                label={t('auth.chat.more')}
                size="sm"
                className="shrink-0 in-data-ticking:invisible"
                data-testid={`${TEST_ID}.more`}
              />
            }
            items={items}
          />
        )}
      </div>
      {entry.announcement === null ? null : entry.announcement.readers !== null ? (
        line.seq === null ? null : (
          <Button
            label={entry.announcement.readers}
            variant="text"
            size="sm"
            edge="end"
            className="mb-2"
            onClick={() => onReaders(line.id)}
            data-testid={`${TEST_ID}.readers`}
          />
        )
      ) : entry.announcement.acked ? (
        <span
          className="mb-2 flex items-center gap-1 text-small text-text-muted"
          data-testid={`${TEST_ID}.acked`}
        >
          <CircleCheck size={14} aria-hidden className="shrink-0 text-success" />
          {t('auth.chat.announce.acked')}
        </span>
      ) : entry.announcement.canAck ? (
        <Button
          label={t('auth.chat.announce.ack')}
          variant="secondary"
          size="sm"
          className="mb-2"
          onClick={() => onAck(line.id)}
          data-testid={`${TEST_ID}.ack`}
        />
      ) : null}
      {entry.task === null ? null : (
        <div
          className="mb-2 flex max-w-[78%] items-center gap-2 text-small"
          data-testid={`${TEST_ID}.task`}
        >
          {entry.task.done ? (
            <CircleCheck size={16} aria-hidden className="shrink-0 text-success" />
          ) : (
            <ClipboardCheck size={16} aria-hidden className="shrink-0 text-text-muted" />
          )}
          <span className="flex min-w-0 flex-col">
            <span className="font-semibold break-words text-text">{entry.task.title}</span>
            {entry.task.done ? (
              <span className="text-text-muted">{t('auth.chat.task.done')}</span>
            ) : entry.task.due === null ? null : (
              <span className={entry.task.late ? 'font-semibold text-danger' : 'text-text-muted'}>
                {entry.task.due}
              </span>
            )}
          </span>
          {entry.task.finishes ? (
            <Button
              label={t('auth.chat.task.markDone')}
              icon={Check}
              variant="secondary"
              size="sm"
              className="shrink-0 in-data-ticking:hidden"
              onClick={() => onTask('done', entry)}
              data-testid={`${TEST_ID}.task.done`}
            />
          ) : null}
        </div>
      )}
      {reacting !== 'no' ? (
        <div
          // The wider choice may open past the last line on show.
          ref={reacting === 'all' ? bringIntoView : undefined}
          className={clsx(
            'mb-1 scroll-mb-2 gap-0.5 border border-border bg-surface p-1 shadow-md',
            reacting === 'all' ? 'grid grid-cols-9 rounded-lg' : 'flex rounded-full',
          )}
          role="group"
          aria-label={t('auth.chat.reaction.pick')}
          data-testid={`${TEST_ID}.reactPick`}
        >
          {(reacting === 'all' ? CHAT_REACTIONS_ALL : CHAT_REACTIONS).map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-pressed={own === emoji}
              aria-label={t(
                own === emoji ? 'auth.chat.reaction.takeBack' : 'auth.chat.reaction.give',
                { emoji },
              )}
              onClick={() => {
                onReact(line.id, own === emoji ? null : emoji);
                setReacting('no');
              }}
              className={clsx(
                'flex size-9 cursor-pointer items-center justify-center rounded-full text-title transition-colors hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary',
                own === emoji && 'bg-info-bg',
              )}
            >
              {emoji}
            </button>
          ))}
          {reacting === 'all' ? null : (
            <IconButton
              icon={Plus}
              label={t('auth.chat.reaction.more')}
              onClick={() => setReacting('all')}
              data-testid={`${TEST_ID}.reactMore`}
            />
          )}
        </div>
      ) : null}
      {counts.length === 0 ? null : (
        <div className="flex flex-wrap gap-1" data-testid={`${TEST_ID}.reactions`}>
          {counts.map((one) => (
            <Tooltip
              key={one.emoji}
              side="top"
              label={line.reactions
                .filter((reaction) => reaction.emoji === one.emoji)
                .map((reaction) => nameOf(reaction.userId))
                .join(', ')}
            >
              <button
                type="button"
                aria-pressed={one.mine}
                aria-label={t(
                  one.mine ? 'auth.chat.reaction.takeBack' : 'auth.chat.reaction.give',
                  { emoji: one.emoji },
                )}
                disabled={readOnly}
                onClick={() => onReact(line.id, one.mine ? null : one.emoji)}
                className={clsx(
                  'flex h-8 cursor-pointer items-center rounded-full border px-2.5 text-body text-text transition-colors focus-visible:outline-2 focus-visible:outline-primary',
                  one.mine
                    ? 'border-primary bg-info-bg font-bold text-primary'
                    : 'border-border bg-surface hover:bg-surface-alt',
                )}
              >
                {one.count > 1 ? `${one.emoji} ${String(one.count)}` : one.emoji}
              </button>
            </Tooltip>
          ))}
        </div>
      )}
      {entry.refusal === null ? null : (
        <div
          className="flex flex-wrap items-center justify-end gap-x-4"
          data-testid={`${TEST_ID}.refused`}
        >
          <span className="flex items-center gap-1.5 text-small text-danger">
            <CircleAlert size={14} aria-hidden className="shrink-0" />
            {entry.refusal}
          </span>
          {forwardGone(line) ? null : (
            <Button
              label={retryLabel(line)}
              variant="text"
              size="sm"
              edge="end"
              onClick={() => onAct('retry', entry)}
            />
          )}
          <Button
            label={t('auth.chat.discard')}
            variant="dangerText"
            size="sm"
            edge="end"
            onClick={() => onAct('discard', entry)}
          />
        </div>
      )}
    </div>
  );
}

const PHOTO_SOURCE: Record<StaffChatPhotoSource, { icon: LucideIcon; label: () => string }> = {
  camera: { icon: Camera, label: () => t('auth.chat.photo.camera') },
  file: { icon: ImagePlus, label: () => t('auth.chat.photo.computer') },
  video: { icon: Video, label: () => t('auth.chat.video.record') },
  savedVideo: { icon: FileVideo, label: () => t('auth.chat.video.computer') },
  pdf: { icon: FileText, label: () => t('auth.chat.file.pick') },
  card: { icon: ClipboardList, label: () => t('auth.chat.card.pick') },
  location: { icon: MapPin, label: () => t('auth.chat.location.send') },
};

const VOICE_PROBLEM = {
  micDenied: 'auth.chat.voice.micDenied',
  noMic: 'auth.chat.voice.noMic',
  tooShort: 'auth.chat.voice.tooShort',
  tooLong: 'auth.chat.voice.tooLong',
} as const;

function Composer({
  room,
  field,
  loadPhoto,
  canVideo,
  voices,
  canAnnounce,
}: {
  /** The player a recording is heard with before it is sent. */
  readonly voices: Pick<StaffChatVoices, 'usePlayback'> | undefined;
  /** The person may announce in this conversation: the adding menu then offers it. */
  readonly canAnnounce: boolean;
  /** The PC can record a video: the words about adding then name one. */
  readonly canVideo: boolean;
  readonly room: StaffChatRoom;
  readonly field: React.RefObject<HTMLTextAreaElement | null>;
  readonly loadPhoto: ThumbnailLoader | undefined;
}): React.JSX.Element {
  const target = room.editing ?? room.replying;
  const voiceLevel = useVoiceLevel(room.voice);
  const voiceTrouble =
    room.voice.state.kind === 'problem'
      ? t(VOICE_PROBLEM[room.voice.state.problem])
      : room.voice.state.kind === 'failed'
        ? t('auth.chat.voice.notKept')
        : null;
  const [onlySource, ...otherSources] = room.photoSources;
  const offersAnnounce = canAnnounce && !room.announcing && room.editing === null;
  const addLabel = t(
    room.photoSources.includes('pdf') || room.photoSources.includes('card')
      ? 'auth.chat.file.add'
      : room.photoSources.includes('video')
        ? 'auth.chat.video.add'
        : 'auth.chat.photo.add',
  );
  const addButton = (
    <IconButton
      icon={
        room.photoSources.includes('pdf') || room.photoSources.includes('card')
          ? Paperclip
          : ImagePlus
      }
      label={addLabel}
      {...(otherSources.length === 0 && onlySource !== undefined && !offersAnnounce
        ? { onClick: () => room.addPhoto(onlySource) }
        : {})}
      data-testid={`${TEST_ID}.photo.add`}
    />
  );
  return (
    <div
      className="relative border-t border-border px-6 py-3"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && target !== null) {
          event.stopPropagation();
          room.cancel();
        }
      }}
    >
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2">
        {target === null ? null : (
          <div
            className="flex items-center gap-3 rounded-sm border-l-2 border-primary bg-surface-alt py-1.5 pr-1 pl-3"
            data-testid={`${TEST_ID}.target`}
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-small font-semibold text-primary">
                {room.editing !== null
                  ? t('auth.chat.editing')
                  : t('auth.chat.replyingTo', { name: target.author })}
              </span>
              <OverflowText text={target.text} className="text-small text-text-muted" />
            </div>
            <IconButton icon={X} label={t('auth.chat.stopReply')} size="sm" onClick={room.cancel} />
          </div>
        )}
        {room.announcing ? (
          <div className="flex items-center gap-2" data-testid={`${TEST_ID}.announcing`}>
            <Megaphone size={16} aria-hidden className="shrink-0 text-primary" />
            <span className="min-w-0 flex-1 text-small font-semibold text-primary">
              {t('auth.chat.announce.staged')}
            </span>
            <IconButton
              icon={X}
              label={t('auth.chat.announce.remove')}
              size="sm"
              onClick={() => room.announce(false)}
              data-testid={`${TEST_ID}.announcing.remove`}
            />
          </div>
        ) : null}
        {room.photos.length === 0 || loadPhoto === undefined ? null : (
          // One row whatever the count: the lines above keep their room on a short window.
          <ul
            className="-mt-2 flex gap-3 overflow-x-auto pt-2 pr-2 pb-1"
            data-scroll-x="row"
            data-testid={`${TEST_ID}.staged`}
          >
            {room.photos.map((photo, index) => (
              <li key={photo.mediaId} className="relative shrink-0">
                <StagedPhoto
                  photo={photo}
                  load={loadPhoto}
                  alt={t('auth.chat.photo.position', {
                    index: index + 1,
                    total: room.photos.length,
                  })}
                />
                <span className="absolute -top-2 -right-2 rounded-full bg-surface shadow-sm">
                  <IconButton
                    icon={X}
                    label={t('auth.chat.photo.remove')}
                    size="sm"
                    onClick={() => room.removePhoto(photo.mediaId)}
                    data-testid={`${TEST_ID}.staged.remove`}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
        {room.video === null ? null : (
          <div
            className="relative flex w-fit max-w-full items-center rounded-md border border-border bg-surface py-2 pr-8 pl-3"
            data-testid={`${TEST_ID}.staged`}
          >
            <MessageVideo video={room.video} testId={`${TEST_ID}.staged.video`} />
            <span className="absolute -top-2 -right-2 rounded-full bg-surface shadow-sm">
              <IconButton
                icon={X}
                label={t('auth.chat.video.remove')}
                size="sm"
                onClick={() => room.removePhoto(room.video?.mediaId ?? '')}
                data-testid={`${TEST_ID}.staged.remove`}
              />
            </span>
          </div>
        )}
        {room.file === null ? null : (
          <div
            className="relative flex w-fit max-w-full items-center rounded-md border border-border bg-surface py-2 pr-8 pl-3"
            data-testid={`${TEST_ID}.staged`}
          >
            <StagedFile file={room.file} testId={`${TEST_ID}.staged.file`} />
            <span className="absolute -top-2 -right-2 rounded-full bg-surface shadow-sm">
              <IconButton
                icon={X}
                label={t('auth.chat.file.remove')}
                size="sm"
                onClick={() => room.removePhoto(room.file?.mediaId ?? '')}
                data-testid={`${TEST_ID}.staged.remove`}
              />
            </span>
          </div>
        )}
        {room.card === null ? null : (
          <div
            className="relative flex w-fit max-w-full items-center"
            data-testid={`${TEST_ID}.staged`}
          >
            <MessageCard
              card={{
                ...room.card,
                storeId: null,
              }}
              testId={`${TEST_ID}.staged.card`}
            />
            <span className="absolute -top-2 -right-2 rounded-full bg-surface shadow-sm">
              <IconButton
                icon={X}
                label={t('auth.chat.card.remove')}
                size="sm"
                onClick={room.removeCard}
                data-testid={`${TEST_ID}.staged.remove`}
              />
            </span>
          </div>
        )}
        {room.fileTrouble === null ? null : (
          <p className="text-small text-danger" data-testid={`${TEST_ID}.file.trouble`}>
            {fileTroubleText(room.fileTrouble, true)}
          </p>
        )}
        {room.photoFailed ? (
          <p className="text-small text-danger" data-testid={`${TEST_ID}.photo.failed`}>
            {t(canVideo ? 'auth.chat.video.failed' : 'auth.chat.photo.failed')}
          </p>
        ) : null}
        <PhotoNotes room={room} />
        {room.tooLong ? (
          <p className="text-small text-danger" role="alert" data-testid={`${TEST_ID}.tooLong`}>
            {t('auth.chat.tooLong', { count: formatNumber(CHAT_BODY_MAX) })}
          </p>
        ) : null}
        {voiceTrouble === null ? null : (
          <p className="text-small text-danger" data-testid={`${TEST_ID}.voice.trouble`}>
            {voiceTrouble}
          </p>
        )}
        {room.naming.length === 0 ? null : (
          <ul
            aria-label={t('auth.chat.mention.list')}
            className="absolute bottom-full left-6 z-10 mb-1 flex flex-col rounded-md border border-border bg-surface py-1 shadow-md"
            data-testid={`${TEST_ID}.naming`}
          >
            {room.naming.map((person, at) => (
              <li key={person.userId}>
                <button
                  type="button"
                  aria-label={[t('auth.chat.mention.pick', { name: person.name }), person.about]
                    .filter((part) => part != null)
                    .join(', ')}
                  // The field keeps its place: a press here must not take the caret out of it.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    room.name(person);
                    field.current?.focus();
                  }}
                  className={clsx(
                    'flex min-h-11 w-full min-w-56 py-1 cursor-pointer items-center gap-2 px-3 text-left text-body text-text hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-primary',
                    at === 0 && 'bg-surface-alt',
                  )}
                  data-testid={`${TEST_ID}.name`}
                >
                  <ChatFaceMark
                    face={personFace(person.userId, person.name)}
                    name={person.name}
                    size={32}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span>{person.name}</span>
                    {person.about == null ? null : (
                      <span className="text-small text-text-muted">{person.about}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {room.held !== null && voices !== undefined ? (
          <HeldVoiceBar held={room.held} usePlayback={voices.usePlayback} />
        ) : room.voice.busy ? (
          <VoiceBar
            recording={room.voice.state.kind === 'recording'}
            level={voiceLevel}
            state={room.voice.state.kind}
            title={
              room.voice.state.kind === 'recording'
                ? `${t('auth.chat.voice.recording')} ${voiceLength(room.voice.state.seconds * 1000)}`
                : room.voice.state.kind === 'writing'
                  ? t('auth.chat.voice.keeping')
                  : t('auth.chat.voice.record')
            }
            aside={{
              label: t('auth.chat.voice.listen'),
              onClick: room.listenFirst,
              icon: Headphones,
            }}
            cancel={{
              label: t('auth.chat.voice.cancel'),
              onClick: room.voice.cancel,
              discards: true,
            }}
            done={{ label: t('auth.chat.composer.send'), onClick: room.voice.finish, icon: Send }}
            testId={`${TEST_ID}.recording`}
          />
        ) : (
          <ChatComposer
            ref={field}
            onEnter={() => {
              const first = room.naming[0];
              if (first === undefined) return false;
              room.name(first);
              return true;
            }}
            speak={
              room.canRecord
                ? {
                    label: t('auth.chat.voice.record'),
                    onClick: () => {
                      room.voice.dismiss();
                      room.voice.start();
                    },
                  }
                : undefined
            }
            leading={
              loadPhoto === undefined ||
              onlySource === undefined ? undefined : otherSources.length === 0 &&
                !offersAnnounce ? (
                addButton
              ) : (
                <Menu
                  align="start"
                  trigger={addButton}
                  items={[
                    ...room.photoSources.map((source) => ({
                      key: source,
                      label: PHOTO_SOURCE[source].label(),
                      icon: PHOTO_SOURCE[source].icon,
                      onSelect: () => room.addPhoto(source),
                    })),
                    ...(offersAnnounce
                      ? [
                          {
                            key: 'announce',
                            label: t('auth.chat.announce.send'),
                            icon: Megaphone,
                            thenFocus: field,
                            onSelect: () => room.announce(true),
                          },
                        ]
                      : []),
                  ]}
                />
              )
            }
            value={room.text}
            onChange={room.setText}
            placeholder={t(
              room.photos.length > 0 ||
                room.video !== null ||
                room.file !== null ||
                room.card !== null
                ? 'auth.chat.composer.caption'
                : 'auth.chat.composer.placeholder',
            )}
            label={t('auth.chat.composer.field')}
            onSend={room.submit}
            canSend={room.canSend}
            send={t('auth.chat.composer.send')}
            testId={`${TEST_ID}.composer`}
          />
        )}
      </div>
    </div>
  );
}
