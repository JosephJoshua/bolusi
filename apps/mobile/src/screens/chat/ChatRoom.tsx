/**
 * One conversation (product-scope.md, "Internal chat"): its lines oldest to newest with the
 * newest at the bottom, the field to write in, and what a pressed message offers. A message
 * written with no connection shows at once with a clock and goes out by itself later.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  faceOf,
  forwardGone,
  lineActions,
  lineMenu,
  memberRows,
  lineReacts,
  reactionCounts,
  namesOf,
  peerAbout,
  peerGone,
  personFace,
  type ChatLineAction,
} from '@bolusi/device/models/chat/rules';
import type { ChatLink } from '@bolusi/device/models/chat/links';
import { chatNaming } from '@bolusi/device/models/chat/mentions';
import { refusedNotices } from '@bolusi/device/models/chat/refusals';
import {
  copiedText,
  lineSelects,
  selectedLines,
  selectionOffers,
  type ChatSelectionOffer,
} from '@bolusi/device/models/chat/selection';
import { sameTalk, stagedIn, type ChatState } from '@bolusi/device/models/chat/state';
import {
  conversationsOf,
  endsWithOwn,
  firstUnread,
  readUpTo,
} from '@bolusi/device/models/chat/view';
import {
  actionLabel,
  conversationEntries,
  retryLabel,
  conversationSubtitle,
  announcementReaders,
  conversationTitle,
  mentionPeople,
  pinEntries,
  presenceText,
  readerNames,
  type ChatReaders,
  voiceLength,
  type ChatEntry,
} from '@bolusi/device/models/chat/words';
import {
  taskActionLabel,
  taskActions,
  taskDueChoice,
  type ChatTaskAction,
} from '@bolusi/device/models/chat/tasks';
import { formatDayTime, formatNumber, holdLastWord, t } from '@bolusi/i18n';
import {
  type DiscardGuard,
  ARRIVED_MS,
  FOUND_MS,
  useDoneNote,
  useStaffChatPins,
  useStaffChatPresence,
  fileTroubleText,
  useStaffChatRoom,
  type LocationAccess,
  useStaffChatSelection,
  useStaffChatStart,
  useStaffChatStartOlder,
  useStaffChatTalk,
  useStaffChatTask,
  type StaffChatPhotoSource,
  type StaffChatCards,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
  type StaffChatTarget,
  type ThumbnailLoader,
  useVoiceLevel,
} from '@bolusi/modules/screen-kit';
import { useDiscardConfirm } from '@bolusi/modules/screen-kit/screens/discard';
import { EverywhereSearch } from '@bolusi/modules/repair/screens';
import {
  CHAT_BODY_MAX,
  CHAT_MEDIA_MAX,
  CHAT_PINS_MAX,
  CHAT_SELECT_MAX,
  type ChatPhoto as ChatPhotoItem,
} from '@bolusi/schemas';
import {
  ActionChip,
  Avatar,
  Banner,
  Button,
  CountBadge,
  touch,
  border,
  AppShell,
  ChatComposer,
  ConfirmSheet,
  SCROLLS_SIDEWAYS,
  Icon,
  InlineAction,
  ListRow,
  SegmentedControl,
  Sheet,
  Text,
  ValueText,
  TextButton,
  VoicePanel,
  color,
  identityColor,
  radius,
  size,
  space,
  type,
  type IconName,
  useOutOfSight,
} from '@bolusi/ui';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ChatFaceView, TickIcon } from './parts.js';
import { NotDoneBanner, WaitingBanner } from './banners.js';
import { ChatPhoto, ChatPhotoGrid, ChatPhotoViewer } from './photos.js';
import { useAppInFront, useRoomSizes } from './room-size.js';
import { ChatCardRow } from './card.js';
import { ChatLinkText, useChatLinks } from './links.js';
import { ForwardSheet } from './forward.js';
import { IconGrid } from './icon-grid.js';
import { StagedCard, StagedRemove } from './staged.js';
import { PinsBar } from './pins.js';
import { ReactionPick } from './reactions.js';
import { ChatPlaceCard, SendPlaceSheet } from './place.js';
import { SelectBar, TickBox, type ChatTicking } from './select.js';
import { SwipeToReply } from './swipe.js';
import { ChatFileRow, ChatStagedFile } from './file.js';
import { ChatVideoRow } from './video.js';
import { ChatVoice, HeldVoicePanel, type ChatVoices } from './voice.js';

type MessageEntry = Extract<ChatEntry, { kind: 'message' }>;

export interface ChatRoomProps {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly conversationId: string;
  /** A message found by a search: brought into view, loading older messages until it is held. */
  readonly find?: string | undefined;
  /** Said as it opens, about what was asked for. */
  readonly note?: string | undefined;
  /** Told how to end the ticking of several messages while it goes on, for the phone's back. */
  readonly onSelecting?: ((leave: (() => void) | null) => void) | undefined;
  readonly now: number;
  readonly offline: boolean;
  readonly onBack: () => void;
  /** Opens what the chat is: who it is with or who is in it, and what it holds. */
  readonly onInfo: () => void;
  /** Asked before the conversation is left by the phone's back; null while nothing would be lost. */
  readonly onRegisterLeave?: ((guard: DiscardGuard | null) => void) | undefined;
  /** Opens the search of this conversation. */
  readonly onSearch: () => void;
  /** The person may send announcements (the server decides in the end). */
  readonly canAnnounce?: boolean | undefined;
  /** Puts text on the device's clipboard. */
  readonly copyText: (text: string) => void;
  /** The camera, the gallery and the photos themselves; absent where the device has none. */
  readonly photos?: StaffChatPhotos | undefined;
  /** The microphone, the player and the voice notes themselves; absent where the device has none. */
  readonly voices?: ChatVoices | undefined;
  /** The video recorder and player; absent where the device has none. */
  readonly videos?: StaffChatVideos | undefined;
  /** The chooser for documents and saved videos, and what opens, keeps and shares a sent file. */
  readonly files?: StaffChatFiles | undefined;
  /** Reads where the phone is, for "Kirim lokasi saya"; absent where it cannot. */
  readonly location?: LocationAccess | undefined;
  /** Records sent as cards: where one is found, how it reads here and what opens it. */
  readonly cards?: StaffChatCards | undefined;
}

/** A conversation the server has not taken yet. */
const NOTHING_HERE = { unread: 0, lastSeq: 0 };

const useNoRecorder = (): undefined => undefined;

const VOICE_PROBLEM = {
  micDenied: 'auth.chat.voice.micDenied',
  noMic: 'auth.chat.voice.noMic',
  tooShort: 'auth.chat.voice.tooShort',
  tooLong: 'auth.chat.voice.tooLong',
} as const;

/** Each by a short word under its picture, and in full for a screen reader. */
const PHOTO_SOURCE: Record<
  StaffChatPhotoSource,
  { icon: IconName; label: () => string; spoken: () => string }
> = {
  camera: {
    icon: 'camera',
    label: () => t('auth.chat.photo.camera'),
    spoken: () => t('auth.chat.photo.camera'),
  },
  file: {
    icon: 'photos',
    label: () => t('auth.chat.photo.choose'),
    spoken: () => t('auth.chat.photo.gallery'),
  },
  video: {
    icon: 'video',
    label: () => t('auth.chat.video.record'),
    spoken: () => t('auth.chat.video.record'),
  },
  savedVideo: {
    icon: 'videoFile',
    label: () => t('auth.chat.video.choose'),
    spoken: () => t('auth.chat.video.gallery'),
  },
  pdf: {
    icon: 'document',
    label: () => t('auth.chat.file.name'),
    spoken: () => t('auth.chat.file.pick'),
  },
  card: {
    icon: 'list',
    label: () => t('auth.chat.find.card'),
    spoken: () => t('auth.chat.card.pick'),
  },
  location: {
    icon: 'location',
    label: () => t('auth.chat.location.name'),
    spoken: () => t('auth.chat.location.send'),
  },
};

/** What is done most with a message, in one row of the menu, each by one short word. */
const IN_ROW = ['reply', 'copy', 'forward', 'star', 'unstar'] as const;
const inRow = (action: ChatLineAction): boolean =>
  (IN_ROW as readonly ChatLineAction[]).includes(action);
const rowLabel = (action: ChatLineAction, line: MessageEntry['line']): string =>
  action === 'star' || action === 'unstar' ? t('auth.chat.select.star') : actionLabel(action, line);

const TASK_ICON: Record<ChatTaskAction, IconName> = {
  done: 'success',
  reopen: 'todo',
  make: 'task',
  change: 'edit',
  remove: 'discard',
};

const ACTION_ICON: Record<ChatLineAction, IconName> = {
  forward: 'forward',
  select: 'select',
  star: 'star',
  unstar: 'unstar',
  pin: 'pinned',
  unpin: 'unpin',
  info: 'read',
  reply: 'reply',
  copy: 'copy',
  edit: 'edit',
  history: 'history',
  delete: 'discard',
  retry: 'send',
  discard: 'discard',
};

type Versions =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | {
      readonly kind: 'ready';
      readonly versions: readonly { readonly body: string; readonly replacedAt: number }[];
    };

/** In a browser the open conversation is written on the page, so no notification tells of it. */
const conversationMark = (conversation: string): object => ({ dataSet: { conversation } });

export function ChatRoom({
  controller,
  state,
  conversationId,
  find,
  note: openedNote,
  onSelecting,
  now,
  offline,
  onBack,
  onInfo,
  onRegisterLeave,
  onSearch,
  copyText,
  canAnnounce = false,
  photos,
  voices,
  videos,
  files,
  location,
  cards,
}: ChatRoomProps): React.JSX.Element {
  // The microphone lives as long as this conversation is open and in sight, and no longer.
  const deviceRecorder = (voices?.useRecorder ?? useNoRecorder)();
  const outOfSight = useOutOfSight();
  const recorder = outOfSight ? undefined : deviceRecorder;
  const roomVoices = useMemo(
    () => (voices === undefined ? undefined : { recorder, keep: voices.keep }),
    [recorder, voices],
  );
  const { talk, minute } = useStaffChatTalk(state, now, sameTalk);
  const names = useMemo(() => namesOf(talk), [talk]);
  const conversation = useMemo(
    () => conversationsOf(talk).get(conversationId),
    [talk, conversationId],
  );
  const start = useStaffChatStart(
    readUpTo(state, conversationId),
    (after) => firstUnread(state, conversationId, after),
    find !== undefined || endsWithOwn(talk, conversationId),
    () => controller.sync(),
  );
  const { newFrom, placed, known: toPlace } = start;
  const entries = useMemo(
    () => [...conversationEntries(talk, conversationId, names, minute, newFrom)].reverse(),
    [talk, conversationId, names, minute, newFrom],
  );
  const list = useRef<FlatList<ChatEntry>>(null);
  // Scrolled up from the newest line: a button brings the person back down, and nothing new
  // counts as seen until they are there.
  const [away, setAway] = useState(false);
  // That button stands over the messages, so it shows for a moment only: as the list is scrolled
  // and as something new comes in.
  const [pointing, setPointing] = useState(false);
  const pointed = useRef<ReturnType<typeof setTimeout>>(undefined);
  const point = useCallback(() => {
    clearTimeout(pointed.current);
    setPointing(true);
    pointed.current = setTimeout(() => setPointing(false), POINTS_MS);
  }, []);
  useEffect(() => () => clearTimeout(pointed.current), []);
  const scrolled = useRef(0);
  // A message to show may be older than anything held: the older pages are fetched one after
  // another until it is here, then it is brought into view and marked for a moment.
  const [seeking, setSeeking] = useState(find ?? null);
  const inFront = useAppInFront();
  // Who is there is asked, and what the person does here is told, only while they are here.
  const here = inFront && !outOfSight && !offline;
  const presence = useStaffChatPresence(controller, conversationId, here);
  const sizes = useRoomSizes();
  const [noticeTall, setNoticeTall] = useState(0);
  const [targetTall, setTargetTall] = useState(0);
  const [pinsTall, setPinsTall] = useState(0);
  const writing = useRef<ScrollView>(null);
  const { unread, lastSeq } = state.conversations.get(conversationId) ?? NOTHING_HERE;
  useEffect(() => {
    if (unread > 0) point();
  }, [unread, point]);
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
    seen: inFront && !away && seeking === null && !start.placing,
    here,
    onSent: useCallback(() => {
      setAway(false);
      list.current?.scrollToOffset({ offset: 0, animated: true });
      // Again once a photo's bubble has its height, so the newest line ends up whole on show.
      setTimeout(() => list.current?.scrollToOffset({ offset: 0, animated: false }), 250);
    }, []),
    capture: photos?.capture,
    pick: photos?.pick,
    pickMany: photos?.pickMany,
    recordVideo: videos?.record,
    pickVideo: files?.pickVideo,
    pickFile: files?.pick,
    canLocate: location !== undefined,
    canCard: cards !== undefined && cards.sources.length > 0,
    voices: roomVoices,
    naming,
    canAnnounce: canAnnounce && conversation !== undefined && conversation.kind !== 'direct',
  });
  useStaffChatStartOlder(start, room);
  // Words and files stay with their conversation; a voice note being recorded would be dropped.
  const leaving = useDiscardConfirm({
    dirty: room.voice.busy,
    copy: {
      title: t('auth.chat.voice.leave.title'),
      message: t('auth.chat.voice.leave.body'),
      confirm: t('auth.chat.voice.leave.confirm'),
      keep: t('auth.chat.voice.leave.keep'),
    },
    onRegisterDiscardGuard: onRegisterLeave,
    testID: 'chat-voice-leave',
  });
  // The search for a record takes the list's place, which is then drawn anew from its newest line.
  const pickingCard = room.pickingCard;
  useEffect(() => {
    if (!pickingCard) return;
    scrolled.current = 0;
    setAway(false);
  }, [pickingCard]);
  const voiceLevel = useVoiceLevel(room.voice);
  const voiceTrouble =
    room.voice.state.kind === 'problem'
      ? t(VOICE_PROBLEM[room.voice.state.problem])
      : room.voice.state.kind === 'failed'
        ? t('auth.chat.voice.notKept')
        : null;
  const [choosingSource, setChoosingSource] = useState(false);
  const [viewing, setViewing] = useState<{
    readonly photos: readonly ChatPhotoItem[];
    readonly index: number;
    /** Whose message they are from. */
    readonly from: string;
  } | null>(null);
  const loadPhoto = photos?.load;
  const { onLink, sheet: linkSheet } = useChatLinks();
  const [picked, setPicked] = useState<MessageEntry | null>(null);
  /** The reactions behind "+" are open for the picked message. */
  const [reactAll, setReactAll] = useState(false);
  /** The rest of what the picked message offers is open. */
  const [showRare, setShowRare] = useState(false);
  /** The message whose reactions are listed by who gave them. */
  const [reacted, setReacted] = useState<MessageEntry | null>(null);
  // The announcement whose readers are listed.
  const [readersOf, setReadersOf] = useState<MessageEntry | null>(null);
  // The person's own message whose readers are listed ("Info pesan").
  const [infoOf, setInfoOf] = useState<MessageEntry | null>(null);
  /** What is being sent on, and how it is named over the choice of chats. */
  const [forwarding, setForwarding] = useState<{
    readonly ids: readonly string[];
    readonly said: string;
  } | null>(null);
  const { note: doneNote, say } = useDoneNote();
  useEffect(() => {
    if (openedNote !== undefined) say(openedNote);
  }, [openedNote, say]);
  const lines = useMemo(
    () => entries.flatMap((entry) => (entry.kind === 'message' ? entry.line : [])).reverse(),
    [entries],
  );
  const selection = useStaffChatSelection({
    stands: useCallback(
      (chosen: ReadonlySet<string>) => selectedLines(lines, chosen).map((line) => line.id),
      [lines],
    ),
    most: CHAT_SELECT_MAX,
  });
  const { active: selecting, leave: leaveSelection } = selection;
  useEffect(() => {
    onSelecting?.(selecting ? leaveSelection : null);
    return () => onSelecting?.(null);
  }, [selecting, leaveSelection, onSelecting]);
  const ticked = selecting ? selectedLines(lines, selection.chosen) : [];
  const [deletingAll, setDeletingAll] = useState<ChatSelectionOffer | null>(null);
  const together = (offer: ChatSelectionOffer): void => {
    const count = offer.ids.length;
    switch (offer.step) {
      case 'forward': {
        const only = entries.find((entry) => entry.key === offer.ids[0]);
        setForwarding({
          ids: offer.ids,
          said:
            count === 1 && only?.kind === 'message'
              ? oneLine(only.said)
              : t('auth.chat.select.many', { count }),
        });
        return;
      }
      case 'delete':
        setDeletingAll(offer);
        return;
      case 'copy':
        copyText(copiedText(talk, names, ticked, offer.ids));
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
  const ack = useCallback((entry: MessageEntry) => controller.ack(entry.line.id), [controller]);
  const unpin = (messageId: string): void => {
    controller.pin(messageId, false);
    say(t('auth.chat.pins.removed'), () => {
      controller.pin(messageId, true, true);
      return Promise.resolve();
    });
  };
  const [deleting, setDeleting] = useState<MessageEntry | null>(null);
  const [discarding, setDiscarding] = useState<MessageEntry | null>(null);
  const [versions, setVersions] = useState<Versions | null>(null);

  const title =
    conversation === undefined ? '' : conversationTitle(conversation, state.userId, names);
  const subtitle = conversation === undefined ? null : conversationSubtitle(conversation);
  // Who is there now, else how many are in it: short enough for the bar of a small phone.
  const there =
    conversation === undefined
      ? undefined
      : (presenceText(presence, conversation.kind, names, now) ??
        (conversation.kind === 'direct'
          ? undefined
          : t('auth.chat.members', { count: conversation.members.length })));
  const about = useMemo(
    () => (conversation === undefined ? null : peerAbout(talk)(conversation)),
    [conversation, talk],
  );
  const hasOlder = state.loaded.get(conversationId)?.hasOlder ?? false;
  const waiting = state.outbox.filter(
    ({ change, refused }) =>
      refused === null &&
      change.type === 'message.send' &&
      change.conversationId === conversationId,
  ).length;

  const refused = useMemo(
    () => refusedNotices(state, names, conversationId)[0],
    [state, names, conversationId],
  );

  const closed = conversation !== undefined && peerGone(state, conversation);

  const targetOf = (entry: MessageEntry): StaffChatTarget => ({
    messageId: entry.line.id,
    author: entry.line.mine ? t('auth.chat.you') : (names.person(entry.line.authorId) ?? '…'),
    text: entry.said,
  });

  // Raised by each press that goes on in the field, the same message picked again included.
  const [toField, setToField] = useState(0);
  const run = (action: ChatLineAction, entry: MessageEntry): void => {
    setPicked(null);
    setShowRare(false);
    if (action === 'reply' || action === 'edit') setToField((times) => times + 1);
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
        setForwarding({ ids: [entry.line.id], said: oneLine(entry.said) });
        return;
      case 'select':
        selection.start(entry.line.id);
        return;
      case 'star':
      case 'unstar':
        controller.star([entry.line.id], action === 'star');
        return;
      case 'info':
        setInfoOf(entry);
        return;
      case 'copy':
        copyText(entry.line.body);
        return;
      case 'edit':
        room.edit({ ...targetOf(entry), text: entry.line.body });
        return;
      case 'delete':
        setDeleting(entry);
        return;
      case 'history':
        setVersions({ kind: 'loading' });
        void controller.versions(entry.line.id).then((answer) => {
          setVersions((was) =>
            was === null
              ? null
              : answer.ok
                ? { kind: 'ready', versions: answer.value.versions }
                : { kind: 'failed' },
          );
        });
        return;
      case 'retry':
        if (entry.line.changeId !== null) controller.retry(entry.line.changeId);
        return;
      case 'discard':
        setDiscarding(entry);
        return;
    }
  };

  const nowRef = useRef(now);
  nowRef.current = now;
  const taskForm = useStaffChatTask({
    setTask: controller.setTask,
    now: useCallback(() => nowRef.current, []),
  });
  const [untasking, setUntasking] = useState<MessageEntry | null>(null);
  const runTask = (action: ChatTaskAction, entry: MessageEntry): void => {
    setPicked(null);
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
  const finishTask = useCallback(
    (entry: MessageEntry) => controller.doneTask(entry.line.id, true),
    [controller],
  );

  const runRef = useRef(run);
  runRef.current = run;
  const act = useCallback(
    (action: ChatLineAction, entry: MessageEntry) => runRef.current(action, entry),
    [],
  );
  const openPhoto = useCallback(
    (entry: MessageEntry, index: number) =>
      setViewing({
        photos: entry.line.media,
        index,
        from: entry.line.mine ? t('auth.chat.you') : (names.person(entry.line.authorId) ?? '…'),
      }),
    [names],
  );
  // A pressed quote brings the answered message into view and marks it for a moment.
  const [found, setFound] = useState<string | null>(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const markedFor = useRef(FOUND_MS);
  /** Where on the screen the row being gone to belongs: 0.5 its middle, 1 its top. */
  const aim = useRef(0.5);
  const jump = useCallback((messageId: string) => {
    markedFor.current = FOUND_MS;
    const index = entriesRef.current.findIndex(
      (entry) => entry.kind === 'message' && entry.line.id === messageId,
    );
    if (index < 0) {
      setSeeking(messageId);
      return;
    }
    aim.current = 0.5;
    list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    setFound(messageId);
  }, []);
  const pins = useStaffChatPins({
    pins: useMemo(() => pinEntries(talk, conversationId, names), [talk, conversationId, names]),
    most: CHAT_PINS_MAX,
    onPin: useCallback((messageId: string) => controller.pin(messageId, true), [controller]),
    onGo: jump,
  });
  useEffect(() => {
    if (found === null) return undefined;
    const timer = setTimeout(() => setFound(null), markedFor.current);
    return () => clearTimeout(timer);
  }, [found]);
  const seekOlder = room.seekOlder;
  useEffect(() => {
    if (seeking === null) return;
    if (entries.some((entry) => entry.kind === 'message' && entry.line.id === seeking)) {
      setSeeking(null);
      setAway(true);
      // After the rows are laid out, so the list knows where the message is.
      setTimeout(() => {
        jump(seeking);
        markedFor.current = ARRIVED_MS;
      }, 50);
      // A message close to the newest one needs no scrolling, and the list then says nothing.
      setTimeout(() => setAway(scrolled.current > AWAY_AT), 600);
    } else if (!hasOlder || room.older === 'offline' || room.older === 'failed') {
      setSeeking(null);
      if (hasOlder) say(t('auth.chat.pins.lost'), undefined, undefined, 'danger');
    } else if (room.older === 'idle') {
      seekOlder();
    }
  }, [seeking, entries, hasOlder, room.older, seekOlder, jump, say]);
  // Opened with something unread, the conversation starts at the first of it.
  useEffect(() => {
    if (!toPlace) return undefined;
    const go = setTimeout(() => {
      const index = entriesRef.current.findIndex((entry) => entry.kind === 'new');
      aim.current = 1;
      if (index >= 0) {
        list.current?.scrollToIndex({ index, viewPosition: 1, animated: false });
      }
    }, 50);
    // What fits on the screen needs no scrolling, and then all of it counts as seen.
    const settle = setTimeout(() => {
      setAway(scrolled.current > AWAY_AT);
      placed();
    }, 600);
    return () => {
      clearTimeout(go);
      clearTimeout(settle);
    };
  }, [toPlace, placed]);
  // While a voice note is being recorded its panel keeps the field's place.
  const maySelect = !room.voice.busy;
  const { chosen, start: startSelection, toggle: toggleSelection } = selection;
  const renderEntry = useCallback(
    ({ item, index }: { readonly item: ChatEntry; readonly index: number }) => (
      <Entry
        entry={item}
        closed={closed}
        apart={apartFrom(item, entriesRef.current[index + 1])}
        ticking={
          !selecting || item.kind !== 'message'
            ? null
            : chosen.has(item.line.id)
              ? 'ticked'
              : lineSelects(item.line)
                ? 'open'
                : 'cannot'
        }
        onSelect={maySelect ? startSelection : undefined}
        onTick={toggleSelection}
        onPick={setPicked}
        onReactions={setReacted}
        onAck={ack}
        onReaders={setReadersOf}
        onTaskDone={finishTask}
        me={state.userId}
        onAct={act}
        onJump={jump}
        found={item.kind === 'message' && item.line.id === found}
        loadPhoto={loadPhoto}
        onOpenPhoto={openPhoto}
        onLink={onLink}
        voices={voices}
        videos={videos}
        files={files}
        cards={cards}
      />
    ),
    [
      act,
      ack,
      selecting,
      chosen,
      maySelect,
      startSelection,
      toggleSelection,
      closed,
      finishTask,
      jump,
      found,
      loadPhoto,
      openPhoto,
      onLink,
      voices,
      videos,
      files,
      cards,
    ],
  );
  // The list follows the message as confirmations arrive while it is open.
  const liveLine = (entry: MessageEntry): MessageEntry['line'] => {
    const now = entries.find((one) => one.kind === 'message' && one.line.id === entry.line.id);
    return now !== undefined && now.kind === 'message' ? now.line : entry.line;
  };
  const addLabel = t(
    room.photoSources.includes('pdf') || room.photoSources.includes('card')
      ? 'auth.chat.file.add'
      : room.photoSources.includes('video')
        ? 'auth.chat.video.add'
        : 'auth.chat.photo.add',
  );
  // Offered beside what can be added, until it is chosen.
  const offersAnnounce =
    canAnnounce &&
    conversation !== undefined &&
    conversation.kind !== 'direct' &&
    room.editing === null &&
    !room.announcing;
  const addPhoto = (): void => {
    const [only, ...others] = room.photoSources;
    if (only === undefined) return;
    if (others.length === 0 && !offersAnnounce) room.addPhoto(only);
    else setChoosingSource(true);
  };

  const menu = lineMenu(
    picked === null
      ? []
      : lineActions(picked.line, now, closed).filter((action) => action !== 'select' || maySelect),
  );
  // Fewer than three would leave the row half empty: they are ordinary rows then.
  const inRowNow = menu.usual.filter(inRow);
  const quick = inRowNow.length < 3 ? [] : inRowNow;
  const actionRow = (action: ChatLineAction): React.JSX.Element | null => {
    if (picked === null) return null;
    const danger = action === 'delete' || action === 'discard';
    return (
      <ListRow
        key={action}
        primaryText={actionLabel(action, picked.line)}
        leading={
          <Icon
            name={ACTION_ICON[action]}
            size={size.iconInline}
            color={danger ? color.danger : color.text}
          />
        }
        danger={danger}
        onPress={() => run(action, picked)}
        testID={`chat-action-${action}`}
      />
    );
  };
  const taskRow = (action: ChatTaskAction): React.JSX.Element | null =>
    picked === null ? null : (
      <ListRow
        key={action}
        primaryText={taskActionLabel(action)}
        leading={
          <Icon
            name={TASK_ICON[action]}
            size={size.iconInline}
            color={action === 'remove' ? color.danger : color.text}
          />
        }
        danger={action === 'remove'}
        onPress={() => runTask(action, picked)}
        testID={`chat-task-${action}`}
      />
    );
  const target = room.editing ?? room.replying;

  // Choosing a record to send takes the whole screen, as the search does everywhere else.
  if (room.pickingCard && cards !== undefined) {
    return (
      <EverywhereSearch
        chrome={{ syncChip: null, avatar: <View /> }}
        sources={cards.sources}
        onOpen={room.stageCard}
        onBack={room.closeCardPicker}
        words={{
          title: t('auth.chat.card.pick'),
          placeholder: t('auth.chat.card.search'),
          hint: t('auth.chat.card.hint'),
        }}
        testID="chat-card-search"
      />
    );
  }

  const notice =
    refused !== undefined ? (
      <NotDoneBanner
        notice={refused}
        copyText={copyText}
        onSeen={controller.discard}
        messageMaxHeight={sizes.notice}
      />
    ) : waiting > 0 && offline ? (
      <WaitingBanner count={waiting} shared={controller.shared()} />
    ) : doneNote !== null ? (
      <Banner variant="info" message={doneNote} testID="chat-done-note" />
    ) : null;

  return (
    <View style={styles.fill} {...conversationMark(conversationId)}>
      <AppShell
        title={selecting ? t('auth.chat.select.count', { count: ticked.length }) : title}
        titleVariant="detail"
        subtitleAbout={selecting ? undefined : (about ?? undefined)}
        subtitle={selecting ? title : there}
        subtitleLive={!selecting && presence !== null && presence.typing.length > 0}
        onBack={selecting ? leaveSelection : () => leaving.requestLeave(onBack)}
        backLabel={t(selecting ? 'auth.chat.select.leave' : 'core.action.back')}
        syncChip={null}
        avatar={
          selecting ? (
            <View style={styles.headerAction} testID="chat-selecting">
              {ticked.length === 1 ? (
                <ActionChip
                  icon="more"
                  label={t('auth.chat.select.more')}
                  labelShown={false}
                  onPress={() => {
                    const only = entries.find((entry) => entry.key === ticked[0]?.id);
                    leaveSelection();
                    if (only?.kind === 'message') setPicked(only);
                  }}
                  testID="chat-select-more"
                />
              ) : null}
            </View>
          ) : (
            <View style={styles.headerAction}>
              <ActionChip
                icon="search"
                label={t('auth.chat.find.inChat')}
                labelShown={false}
                onPress={() => leaving.requestLeave(onSearch)}
                testID="chat-search-in"
              />
              {conversation === undefined ? (
                <View testID="chat-no-info" />
              ) : (
                <ActionChip
                  icon={conversation.kind === 'direct' ? 'info' : 'staff'}
                  label={t(
                    conversation.kind === 'direct' ? 'auth.chat.kept.info' : 'auth.chat.group.info',
                  )}
                  labelShown={false}
                  onPress={() => leaving.requestLeave(onInfo)}
                  testID="chat-info"
                />
              )}
            </View>
          )
        }
        banner={
          notice === null ? undefined : (
            <View onLayout={(event) => setNoticeTall(event.nativeEvent.layout.height)}>
              {notice}
            </View>
          )
        }
        bottomAction={
          selecting ? (
            <SelectBar offers={selectionOffers(ticked)} full={selection.full} onStep={together} />
          ) : closed ? (
            <View style={styles.closed} testID="chat-closed">
              <Icon name="ban" size={size.iconInline} color={color.textMuted} />
              <Text style={styles.closedText}>{t('auth.chat.peerGone', { name: title })}</Text>
            </View>
          ) : (
            <>
              {/* Over what scrolls, so what is answered stays in sight on a short screen. */}
              {target === null ? null : (
                <View
                  style={styles.target}
                  onLayout={(event) => setTargetTall(event.nativeEvent.layout.height)}
                  testID="chat-target"
                >
                  <View style={styles.targetBar} />
                  <View style={styles.targetWords}>
                    <Text style={styles.targetTitle}>
                      {room.editing !== null
                        ? t('auth.chat.editing')
                        : t('auth.chat.replyingTo', { name: target.author })}
                    </Text>
                    <ValueText lines={1} style={styles.targetText}>
                      {target.text}
                    </ValueText>
                  </View>
                  <ActionChip
                    icon="close"
                    label={t('auth.chat.stopReply')}
                    labelShown={false}
                    onPress={room.cancel}
                    testID="chat-target-close"
                  />
                </View>
              )}
              <ScrollView
                ref={writing}
                style={{
                  maxHeight: sizes.writing(
                    (notice === null ? 0 : noticeTall) +
                      (target === null ? 0 : targetTall) +
                      (pins.shown === null ? 0 : pinsTall),
                  ),
                }}
                contentContainerStyle={styles.composer}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                // Where it does not all fit, its end is on show: the field's last line and its button.
                onContentSizeChange={() => writing.current?.scrollToEnd({ animated: false })}
                onLayout={() => writing.current?.scrollToEnd({ animated: false })}
                testID="chat-writing"
              >
                {room.photos.length < CHAT_MEDIA_MAX ? null : (
                  <Text style={styles.photosFull} testID="chat-photos-full">
                    {t('auth.chat.photo.atMost', { count: CHAT_MEDIA_MAX })}
                  </Text>
                )}
                {room.photos.length === 0 || loadPhoto === undefined ? null : (
                  <ScrollView
                    {...SCROLLS_SIDEWAYS}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.staged}
                    keyboardShouldPersistTaps="handled"
                    testID="chat-staged"
                  >
                    {room.photos.map((photo) => (
                      <View key={photo.mediaId} style={styles.stagedTile}>
                        <ChatPhoto
                          photo={photo}
                          load={loadPhoto}
                          testID={`chat-staged-${photo.mediaId}`}
                        />
                        <StagedRemove
                          label={t('auth.chat.photo.remove')}
                          onPress={() => room.removePhoto(photo.mediaId)}
                          testID={`chat-staged-remove-${photo.mediaId}`}
                        />
                      </View>
                    ))}
                  </ScrollView>
                )}
                {room.video === null ? null : (
                  <StagedCard
                    remove={{
                      label: t('auth.chat.video.remove'),
                      onPress: () => room.removePhoto(room.video?.mediaId ?? ''),
                      testID: 'chat-staged-remove-video',
                    }}
                  >
                    <ChatVideoRow video={room.video} testID="chat-staged-video" />
                  </StagedCard>
                )}
                {room.file === null ? null : (
                  <StagedCard
                    remove={{
                      label: t('auth.chat.file.remove'),
                      onPress: () => room.removePhoto(room.file?.mediaId ?? ''),
                      testID: 'chat-staged-remove-file',
                    }}
                  >
                    <ChatStagedFile file={room.file} testID="chat-staged-file" />
                  </StagedCard>
                )}
                {room.card === null ? null : (
                  <StagedCard
                    remove={{
                      label: t('auth.chat.card.remove'),
                      onPress: room.removeCard,
                      testID: 'chat-staged-remove-card',
                    }}
                  >
                    <ChatCardRow
                      card={{ ...room.card, storeId: null }}
                      staged
                      testID="chat-staged-card"
                    />
                  </StagedCard>
                )}
                {room.announcing ? (
                  <View style={styles.announcing} testID="chat-announcing">
                    <Icon name="announcement" size={size.iconInline} color={color.primary} />
                    <Text style={styles.announcingText}>{t('auth.chat.announce.staged')}</Text>
                    <ActionChip
                      icon="close"
                      label={t('auth.chat.announce.remove')}
                      labelShown={false}
                      onPress={() => room.announce(false)}
                      testID="chat-announce-remove"
                    />
                  </View>
                ) : null}
                {room.fileTrouble === null ? null : (
                  <Text style={styles.photoFailed} testID="chat-file-trouble">
                    {fileTroubleText(room.fileTrouble)}
                  </Text>
                )}
                {room.photoFailed ? (
                  <Text style={styles.photoFailed} testID="chat-photo-failed">
                    {t(
                      videos?.record === undefined
                        ? 'auth.chat.photo.failed'
                        : 'auth.chat.video.failed',
                    )}
                  </Text>
                ) : null}
                {room.photosComing ? (
                  <Text style={styles.photosComing} testID="chat-photos-coming">
                    {t('auth.assistant.photo.reading')}
                  </Text>
                ) : null}
                {room.photoNote === null ? null : (
                  <Text style={styles.photoFailed} testID="chat-photo-note">
                    {room.photoNote === 'most'
                      ? t('auth.chat.photo.most', { count: CHAT_MEDIA_MAX })
                      : t(`auth.chat.photo.${room.photoNote}`)}
                  </Text>
                )}
                {room.tooLong ? (
                  <Text style={styles.photoFailed} testID="chat-too-long">
                    {t('auth.chat.tooLong', { count: formatNumber(CHAT_BODY_MAX) })}
                  </Text>
                ) : null}
                {voiceTrouble === null ? null : (
                  <Text style={styles.photoFailed} testID="chat-voice-trouble">
                    {voiceTrouble}
                  </Text>
                )}
                {room.naming.length === 0 ? null : (
                  <View
                    style={styles.naming}
                    accessibilityLabel={t('auth.chat.mention.list')}
                    testID="chat-naming"
                  >
                    {room.naming.map((person, at) => (
                      <Pressable
                        key={person.userId}
                        accessibilityRole="button"
                        accessibilityLabel={[
                          t('auth.chat.mention.pick', { name: person.name }),
                          person.about,
                        ]
                          .filter((part) => part != null)
                          .join(', ')}
                        onPress={() => room.name(person)}
                        style={({ pressed }) => [
                          styles.namingRow,
                          at > 0 ? styles.namingNext : null,
                          pressed ? styles.namingPressed : null,
                        ]}
                        testID={`chat-name-${person.userId}`}
                      >
                        <ChatFaceView face={personFace(person.userId, person.name)} />
                        <View style={styles.namingWords}>
                          <ValueText lines={1} style={styles.namingName}>
                            {person.name}
                          </ValueText>
                          {person.about == null ? null : (
                            <Text style={styles.meta}>{person.about}</Text>
                          )}
                        </View>
                      </Pressable>
                    ))}
                  </View>
                )}
                {room.held !== null && voices !== undefined ? (
                  <HeldVoicePanel held={room.held} usePlayback={voices.usePlayback} />
                ) : room.voice.busy ? (
                  <VoicePanel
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
                    aside={{ label: t('auth.chat.voice.listen'), onPress: room.listenFirst }}
                    cancel={{
                      label: t('auth.chat.voice.cancel'),
                      onPress: room.voice.cancel,
                      discards: true,
                    }}
                    done={{ label: t('auth.chat.composer.send'), onPress: room.voice.finish }}
                    testID="chat-voice"
                  />
                ) : (
                  <ChatComposer
                    speak={
                      room.canRecord
                        ? {
                            label: t('auth.chat.voice.record'),
                            onPress: () => {
                              room.voice.dismiss();
                              room.voice.start();
                            },
                          }
                        : undefined
                    }
                    attach={
                      loadPhoto === undefined || room.photoSources.length === 0
                        ? undefined
                        : {
                            icon:
                              room.photoSources.includes('pdf') ||
                              room.photoSources.includes('card')
                                ? 'attachment'
                                : 'camera',
                            label: addLabel,
                            onPress: addPhoto,
                          }
                    }
                    value={room.text}
                    onChangeText={room.setText}
                    placeholder={t(
                      room.photos.length > 0 ||
                        room.video !== null ||
                        room.file !== null ||
                        room.card !== null
                        ? 'auth.chat.composer.caption'
                        : 'auth.chat.composer.placeholder',
                    )}
                    accessibilityLabel={t('auth.chat.composer.field')}
                    onSend={room.submit}
                    canSend={room.canSend}
                    focusCount={toField}
                    send={t('auth.chat.composer.send')}
                    testID="chat-composer"
                  />
                )}
              </ScrollView>
            </>
          )
        }
        overlay={
          leaving.overlay !== null ? (
            leaving.overlay
          ) : viewing !== null && photos !== undefined ? (
            <ChatPhotoViewer
              photos={viewing.photos}
              initialIndex={viewing.index}
              from={viewing.from}
              load={photos.load}
              handoff={files?.handoff}
              onClose={() => setViewing(null)}
            />
          ) : room.locating && location !== undefined ? (
            <SendPlaceSheet
              access={location}
              onSend={room.sendLocation}
              onClose={room.closeLocation}
            />
          ) : linkSheet !== null ? (
            linkSheet
          ) : choosingSource ? (
            <Sheet
              title={addLabel}
              closeLabel={t('core.action.close')}
              onClose={() => setChoosingSource(false)}
              testID="chat-photo-sources"
            >
              <IconGrid
                columns={3}
                items={room.photoSources.map((source) => ({
                  key: source,
                  icon: PHOTO_SOURCE[source].icon,
                  label: PHOTO_SOURCE[source].label(),
                  spoken: PHOTO_SOURCE[source].spoken(),
                  onPress: () => {
                    setChoosingSource(false);
                    room.addPhoto(source);
                  },
                  testID: `chat-photo-source-${source}`,
                }))}
                testID="chat-photo-source-grid"
              />
              <View style={[styles.actions, styles.belowGrid]}>
                {offersAnnounce ? (
                  <ListRow
                    primaryText={t('auth.chat.announce.send')}
                    secondaryText={t('auth.chat.announce.sendHint')}
                    leading={<Icon name="announcement" size={size.iconInline} color={color.text} />}
                    onPress={() => {
                      setChoosingSource(false);
                      room.announce(true);
                    }}
                    testID="chat-announce"
                  />
                ) : null}
              </View>
            </Sheet>
          ) : deleting !== null ? (
            <ConfirmSheet
              title={t('auth.chat.delete.title')}
              message={t('auth.chat.delete.body')}
              confirmLabel={t('auth.chat.delete.confirm')}
              tone="destructive"
              onConfirm={() => {
                controller.remove(deleting.line.id);
                setDeleting(null);
              }}
              cancelLabel={t('core.action.back')}
              onCancel={() => setDeleting(null)}
              testID="chat-delete"
            />
          ) : deletingAll !== null ? (
            <ConfirmSheet
              title={t('auth.chat.select.deleteTitle', { count: deletingAll.ids.length })}
              message={[
                t('auth.chat.delete.body'),
                deletingAll.skipped === 0
                  ? null
                  : t('auth.chat.select.deleteSome', { count: deletingAll.skipped }),
              ]
                .filter((part) => part !== null)
                .join(' ')}
              confirmLabel={t('auth.chat.delete.confirm')}
              tone="destructive"
              onConfirm={() => {
                controller.removeAll(deletingAll.ids);
                setDeletingAll(null);
                leaveSelection();
              }}
              cancelLabel={t('core.action.back')}
              onCancel={() => setDeletingAll(null)}
              testID="chat-select-delete-ask"
            />
          ) : untasking !== null ? (
            <ConfirmSheet
              title={t('auth.chat.task.removeTitle')}
              message={t('auth.chat.task.removeBody')}
              confirmLabel={t('auth.chat.task.remove')}
              tone="destructive"
              onConfirm={() => {
                controller.removeTask(untasking.line.id);
                setUntasking(null);
              }}
              cancelLabel={t('core.action.back')}
              onCancel={() => setUntasking(null)}
              testID="chat-task-remove"
            />
          ) : taskForm.target !== null && conversation !== undefined ? (
            <Sheet
              title={t(
                taskForm.target.task === null ? 'auth.chat.task.make' : 'auth.chat.task.change',
              )}
              closeLabel={t('core.action.close')}
              onClose={taskForm.close}
              testID="chat-task-form"
              footer={
                <Button
                  label={t(
                    taskForm.target.task === null ? 'auth.chat.task.make' : 'core.action.save',
                  )}
                  disabled={!taskForm.canSave}
                  onPress={taskForm.save}
                  testID="chat-task-save"
                />
              }
            >
              <Text style={styles.taskAsk} accessibilityRole="header">
                {t('auth.chat.task.whose')}
              </Text>
              <View style={styles.taskForm}>
                {memberRows(state, conversation).map((person) => (
                  <ListRow
                    key={person.userId}
                    primaryText={person.me ? `${person.name} (${t('auth.chat.you')})` : person.name}
                    secondaryText={person.about ?? undefined}
                    leading={
                      <Avatar userId={person.userId} initials={person.initials} size="row" />
                    }
                    selected={taskForm.assigneeId === person.userId}
                    onPress={() => taskForm.setAssignee(person.userId)}
                    testID={`chat-task-for-${person.userId}`}
                  />
                ))}
              </View>
              <Text style={[styles.taskAsk, styles.taskAskNext]} accessibilityRole="header">
                {t('auth.chat.task.when')}
              </Text>
              <SegmentedControl
                options={taskForm.dues.map((choice) => ({
                  value: choice.key,
                  label: taskDueChoice(choice, now),
                }))}
                value={taskForm.due}
                onChange={taskForm.setDue}
                testID="chat-task-due"
              />
            </Sheet>
          ) : discarding !== null ? (
            <ConfirmSheet
              title={t('auth.chat.discardAsk.title')}
              message={t('auth.chat.discardAsk.body')}
              confirmLabel={t('auth.chat.discard')}
              tone="destructive"
              onConfirm={() => {
                if (discarding.line.changeId !== null) controller.discard(discarding.line.changeId);
                setDiscarding(null);
              }}
              cancelLabel={t('core.action.back')}
              onCancel={() => setDiscarding(null)}
              testID="chat-discard"
            />
          ) : versions !== null ? (
            <Sheet
              title={t('auth.chat.versions.title')}
              closeLabel={t('core.action.close')}
              onClose={() => setVersions(null)}
              testID="chat-versions"
            >
              {versions.kind === 'loading' ? (
                <ActivityIndicator color={color.primary} />
              ) : versions.kind === 'failed' ? (
                <Text style={styles.sheetNote}>{t('auth.chat.versions.failed')}</Text>
              ) : (
                <View style={styles.versions}>
                  {versions.versions.map((version, index) => (
                    <View key={index} style={styles.version}>
                      <Text style={styles.versionText}>{version.body}</Text>
                      <Text style={styles.meta}>{formatDayTime(version.replacedAt)}</Text>
                    </View>
                  ))}
                </View>
              )}
            </Sheet>
          ) : pins.replacing !== null ? (
            <ConfirmSheet
              title={t('auth.chat.pins.fullTitle')}
              message={t('auth.chat.pins.fullBody', {
                count: CHAT_PINS_MAX,
                text: oneLine(pins.replacing.text),
              })}
              confirmLabel={t('auth.chat.pins.fullConfirm')}
              tone="primary"
              onConfirm={pins.replace}
              cancelLabel={t('core.action.back')}
              onCancel={pins.keep}
              testID="chat-pins-full"
            />
          ) : forwarding !== null ? (
            <ForwardSheet
              state={state}
              names={names}
              now={now}
              said={forwarding.said}
              onForward={(conversationIds) => {
                const count = forwarding.ids.length;
                const sent = controller.forward(forwarding.ids, conversationIds);
                setForwarding(null);
                leaveSelection();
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
          ) : infoOf !== null ? (
            <Sheet
              title={actionLabel('info', infoOf.line)}
              closeLabel={t('core.action.close')}
              onClose={() => setInfoOf(null)}
              testID="chat-message-info"
            >
              <View style={styles.infoSaid}>
                <ValueText lines={2} style={styles.infoSaidText} testID="chat-info-said">
                  {infoOf.said.replace(/[ \t\r\n]+/g, ' ')}
                </ValueText>
              </View>
              <ReadersList readers={readerNames(state, liveLine(infoOf), names)} words="seen" />
            </Sheet>
          ) : readersOf !== null ? (
            <Sheet
              title={t('auth.chat.announce.who')}
              subtitle={oneLine(readersOf.said)}
              closeLabel={t('core.action.close')}
              onClose={() => setReadersOf(null)}
              testID="chat-readers-sheet"
            >
              <ReadersList
                readers={announcementReaders(state, liveLine(readersOf), names)}
                words="confirmed"
              />
            </Sheet>
          ) : reacted !== null ? (
            <Sheet
              title={t('auth.chat.reaction.who')}
              subtitle={oneLine(reacted.said)}
              closeLabel={t('core.action.close')}
              onClose={() => setReacted(null)}
              testID="chat-reacted"
            >
              <View style={styles.actions}>
                {reacted.line.reactions.map((reaction) => {
                  const own = reaction.userId === state.userId;
                  return (
                    <ListRow
                      key={reaction.userId}
                      primaryText={
                        own ? t('auth.chat.you') : (names.person(reaction.userId) ?? '…')
                      }
                      leading={<Text style={styles.reactEmoji}>{reaction.emoji}</Text>}
                      trailing={
                        own ? (
                          <TextButton
                            label={t('auth.chat.reaction.yours')}
                            icon="close"
                            onPress={() => {
                              controller.react(reacted.line.id, null);
                              setReacted(null);
                            }}
                            testID="chat-reacted-own"
                          />
                        ) : undefined
                      }
                      testID="chat-reacted-row"
                    />
                  );
                })}
              </View>
            </Sheet>
          ) : picked !== null ? (
            <Sheet
              title={
                picked.line.mine ? t('auth.chat.you') : (names.person(picked.line.authorId) ?? '…')
              }
              subtitle={oneLine(picked.said)}
              closeLabel={t('core.action.close')}
              onClose={() => {
                setPicked(null);
                setReactAll(false);
                setShowRare(false);
              }}
              testID="chat-actions"
            >
              {lineReacts(picked.line) && !showRare ? (
                <ReactionPick
                  own={
                    picked.line.reactions.find((one) => one.userId === state.userId)?.emoji ?? null
                  }
                  all={reactAll}
                  onAll={setReactAll}
                  onReact={(emoji) => {
                    controller.react(picked.line.id, emoji);
                    setPicked(null);
                    setReactAll(false);
                  }}
                />
              ) : null}
              {reactAll ? null : (
                <>
                  {quick.length === 0 || showRare ? null : (
                    <IconGrid
                      columns={4}
                      items={quick.map((action) => ({
                        key: action,
                        icon: ACTION_ICON[action],
                        label: rowLabel(action, picked.line),
                        spoken: actionLabel(action, picked.line),
                        onPress: () => run(action, picked),
                        testID: `chat-action-${action}`,
                      }))}
                      testID="chat-action-row"
                    />
                  )}
                  <View style={[styles.actions, quick.length === 0 ? null : styles.belowGrid]}>
                    {(showRare ? menu.rare : menu.usual.filter((one) => !quick.includes(one))).map(
                      actionRow,
                    )}
                    {showRare
                      ? null
                      : taskActions(picked.line, state.userId)
                          .filter((action) => action !== 'remove')
                          .map(taskRow)}
                    {showRare || menu.rare.length === 0 ? null : (
                      <ListRow
                        primaryText={t('auth.chat.select.more')}
                        leading={<Icon name="more" size={size.iconInline} color={color.text} />}
                        onPress={() => setShowRare(true)}
                        testID="chat-action-more"
                      />
                    )}
                    {showRare
                      ? null
                      : taskActions(picked.line, state.userId)
                          .filter((action) => action === 'remove')
                          .map(taskRow)}
                    {showRare ? null : menu.last.map(actionRow)}
                  </View>
                </>
              )}
            </Sheet>
          ) : undefined
        }
        testID="chat-room"
      >
        <View style={styles.bleed}>
          <PinsBar pins={pins} onUnpin={selecting ? undefined : unpin} onTall={setPinsTall} />
          <FlatList
            ref={list}
            data={entries}
            inverted
            renderItem={renderEntry}
            keyExtractor={entryKey}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.lines}
            onScroll={(event) => {
              scrolled.current = event.nativeEvent.contentOffset.y;
              setAway(scrolled.current > AWAY_AT);
              point();
            }}
            scrollEventThrottle={64}
            // Reaching the top brings the older messages, as scrolling up does in any chat.
            onEndReached={() => {
              if (hasOlder && room.older === 'idle') room.loadOlder();
            }}
            onEndReachedThreshold={0.2}
            // A row not measured yet: go near it, then to it once it is drawn.
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
              setTimeout(
                () =>
                  list.current?.scrollToIndex({
                    index,
                    viewPosition: aim.current,
                    animated: aim.current !== 1,
                  }),
                100,
              );
            }}
            // The list is drawn upside down, so its footer is the top of the conversation.
            ListFooterComponent={
              <View style={styles.top}>
                {hasOlder ? (
                  room.older === 'loading' ? (
                    <ActivityIndicator color={color.primary} />
                  ) : (
                    <TextButton
                      label={t('auth.chat.older')}
                      icon="history"
                      onPress={room.loadOlder}
                      testID="chat-older"
                    />
                  )
                ) : (
                  <>
                    {conversation === undefined ? null : (
                      <ChatFaceView face={faceOf(conversation, state.userId, title)} />
                    )}
                    {subtitle === null ? null : <Text style={styles.topNote}>{subtitle}</Text>}
                    {entries.length === 0 ? (
                      <Text style={styles.topNote}>{t('auth.chat.empty.none')}</Text>
                    ) : null}
                  </>
                )}
                {room.older === 'offline' || room.older === 'failed' ? (
                  <Text style={styles.topNote}>{t('auth.chat.needsInternet')}</Text>
                ) : null}
              </View>
            }
            testID="chat-lines"
          />
          {away && pointing && !selecting ? (
            <View style={styles.newest} pointerEvents="box-none">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  unread > 0 ? t('auth.chat.newestCount', { count: unread }) : t('auth.chat.newest')
                }
                onPress={() => {
                  setAway(false);
                  list.current?.scrollToOffset({ offset: 0, animated: true });
                }}
                hitSlop={space.xs}
                style={({ pressed }) => [styles.newestButton, pressed ? styles.pressed : null]}
                testID="chat-newest"
              >
                <Icon name="expand" size={size.iconInline + space.xs} color={color.primary} />
                {unread > 0 ? (
                  <View style={styles.newestCount}>
                    <CountBadge count={unread} unseen testID="chat-newest-count" />
                  </View>
                ) : null}
              </Pressable>
            </View>
          ) : null}
        </View>
      </AppShell>
    </View>
  );
}

/** A message in one short line, under a sheet's title. The spaces that hold an amount together stay. */
const oneLine = (said: string): string => said.replace(/[ \t\r\n]+/g, ' ').slice(0, 80);

const entryKey = (entry: ChatEntry): string => entry.key;

/** A message under one from someone else stands a little apart from it. */
function apartFrom(entry: ChatEntry, older: ChatEntry | undefined): boolean {
  return (
    entry.kind === 'message' &&
    older?.kind === 'message' &&
    older.line.authorId !== entry.line.authorId
  );
}

/** How far up from the newest line the list is before the way back down is offered. */
const AWAY_AT = 160;
/** How long that way stays after the last scroll. */
const POINTS_MS = 2500;

/**
 * Who has read a message and who has not yet, each under its own heading: those who confirmed an
 * announcement, or those the conversation was open in front of ("Info pesan").
 */
function ReadersList({
  readers,
  words,
}: {
  readonly words: 'confirmed' | 'seen';
  readonly readers: ChatReaders;
}): React.JSX.Element {
  const group = (title: string, people: ChatReaders['read'], testID: string, read: boolean) => (
    <View style={styles.readersGroup} testID={testID}>
      <View style={styles.readersHead}>
        <Icon
          name={words === 'seen' ? (read ? 'read' : 'check') : read ? 'success' : 'pending'}
          size={size.iconChip}
          color={!read ? color.textMuted : words === 'seen' ? color.primary : color.success}
        />
        <Text style={styles.readersTitle} accessibilityRole="header">
          {`${title} (${String(people.length)})`}
        </Text>
      </View>
      {people.length === 0 ? (
        <Text style={[styles.reader, styles.readerName, styles.readersNone]}>
          {words === 'confirmed'
            ? t('auth.chat.announce.nobody')
            : t(read ? 'auth.chat.readers.nobody' : 'auth.chat.readers.everyone')}
        </Text>
      ) : (
        people.map(({ name, about }, at) => (
          <View key={`${String(at)}:${name}`} style={styles.reader}>
            <Text style={styles.readerName}>{name}</Text>
            {about === null ? null : <Text style={styles.meta}>{about}</Text>}
          </View>
        ))
      )}
    </View>
  );
  if (words === 'seen') {
    return (
      <View style={styles.readersList}>
        {group(t('auth.chat.readers.read'), readers.read, 'chat-info-read', true)}
        {group(t('auth.chat.readers.waiting'), readers.waiting, 'chat-info-waiting', false)}
      </View>
    );
  }
  return (
    <View style={styles.readersList}>
      {group(t('auth.chat.announce.waiting'), readers.waiting, 'chat-readers-waiting', false)}
      {group(t('auth.chat.announce.read'), readers.read, 'chat-readers-read', true)}
    </View>
  );
}

/** A photo waiting to be sent, over the field: large enough to tell which photo it is. */
const STAGED = 72;

export const Entry = memo(function Entry({
  entry,
  readOnly = false,
  closed = false,
  removed = null,
  ticking = null,
  onSelect,
  onTick,
  onPick,
  onReactions,
  onAck,
  onReaders,
  onTaskDone,
  me,
  onAct,
  onJump,
  found,
  apart,
  loadPhoto,
  onOpenPhoto,
  onLink,
  voices,
  videos,
  files,
  cards,
}: {
  readonly entry: ChatEntry;
  /** Only read, as an owner looking over a conversation does: nothing on it is pressed. */
  readonly readOnly?: boolean;
  /** Nothing more is written in the conversation: no answer by swiping. */
  readonly closed?: boolean;
  /** "Dihapus hari ini 12.39" on a deleted message an owner reads as it was written. */
  readonly removed?: string | null;
  /** Several messages are being ticked, and how this one stands; null while none are. */
  readonly ticking?: ChatTicking | null;
  /** A long press starts ticking with this message; absent where it opens the menu as a tap does. */
  readonly onSelect?: ((messageId: string) => void) | undefined;
  readonly onTick?: ((messageId: string) => void) | undefined;
  readonly onPick: (entry: MessageEntry) => void;
  /** Lists who reacted to the message. */
  readonly onReactions: (entry: MessageEntry) => void;
  /** "Sudah dibaca" on an announcement. */
  readonly onAck: (entry: MessageEntry) => void;
  /** Lists who confirmed the person's own announcement. */
  readonly onReaders: (entry: MessageEntry) => void;
  /** "Selesai" on the message's task. */
  readonly onTaskDone: (entry: MessageEntry) => void;
  readonly me: string;
  readonly onAct: (action: ChatLineAction, entry: MessageEntry) => void;
  /** Brings the message a quote answers into view. */
  readonly onJump: (messageId: string) => void;
  /** Just found from its quote: marked for a moment. */
  readonly found: boolean;
  /** The message above is someone else's. */
  readonly apart: boolean;
  readonly loadPhoto: ThumbnailLoader | undefined;
  readonly onOpenPhoto: (entry: MessageEntry, index: number) => void;
  /** A web address or a phone number in the words is pressed. */
  readonly onLink: (link: ChatLink) => void;
  readonly voices: ChatVoices | undefined;
  readonly videos: StaffChatVideos | undefined;
  readonly files: StaffChatFiles | undefined;
  readonly cards: StaffChatCards | undefined;
}): React.JSX.Element {
  if (entry.kind === 'new') {
    return (
      <View style={styles.newLine} accessibilityRole="header" testID="chat-new-line">
        <View style={styles.newRule} />
        <Text style={styles.newText}>{entry.text}</Text>
        <View style={styles.newRule} />
      </View>
    );
  }
  if (entry.kind === 'day') {
    return (
      <View style={styles.day} testID="chat-day">
        <Text style={styles.dayText}>{entry.text}</Text>
      </View>
    );
  }
  if (entry.kind === 'note') {
    return (
      <Text style={styles.note} testID="chat-note">
        {entry.text}
      </Text>
    );
  }
  const { line } = entry;
  const [foot, setFoot] = useState(0);
  const open = line.deleted || readOnly ? undefined : () => onPick(entry);
  const hold =
    onSelect === undefined || readOnly || !lineSelects(line) ? open : () => onSelect(line.id);
  const counts = reactionCounts(line, me);
  const playVideo = videos?.play;
  const hasPhotos = line.media.length > 0 && loadPhoto !== undefined;
  // Photos with no text: the time stands on its own row under them.
  const wordless = entry.text === '';
  const drawsVoice = line.voice !== null && voices !== undefined;
  // The writer's count of readers is the bubble's last row: the time then keeps its own row above.
  const counted =
    entry.announcement !== null && entry.announcement.readers !== null && line.seq !== null;
  const footNode = (
    <View
      style={
        drawsVoice
          ? styles.footVoice
          : wordless && hasPhotos
            ? styles.footRow
            : wordless || counted
              ? styles.footOwn
              : styles.foot
      }
      onLayout={(event) => setFoot(Math.ceil(event.nativeEvent.layout.width))}
    >
      {line.edited && !line.deleted ? (
        <Text style={styles.meta}>{t('auth.chat.edited')}</Text>
      ) : null}
      {((wordless && line.tick === 'waiting') || line.tick === 'uploading') &&
      entry.tickLabel !== null ? (
        <Text style={styles.meta}>{`${entry.tickLabel} ·`}</Text>
      ) : null}
      {line.starred ? (
        <View testID="chat-starred">
          <Icon name="star" size={size.iconChip} color={color.textMuted} />
        </View>
      ) : null}
      <Text style={styles.meta}>{entry.time}</Text>
      {line.tick === null || entry.tickLabel === null || line.deleted ? null : (
        <TickIcon tick={line.tick} label={entry.tickLabel} />
      )}
    </View>
  );
  const answers =
    !readOnly && !line.deleted && !closed && lineActions(line, Date.now()).includes('reply');
  const quoted = line.quote;
  const spoken = [
    entry.author,
    line.forwarded ? t('auth.chat.forward.mark') : null,
    entry.said,
    line.starred ? t('auth.chat.star.mark') : null,
    entry.time,
    entry.tickLabel,
  ]
    .filter((part) => part !== null)
    .join(', ');
  return (
    <SwipeToReply
      onReply={answers ? () => onAct('reply', entry) : undefined}
      still={ticking !== null}
    >
      <View style={[apart ? styles.apart : null, ticking === null ? null : styles.ticking]}>
        {ticking === 'ticked' ? <View style={styles.ticked} /> : null}
        {ticking === null ? null : <TickBox ticking={ticking} />}
        {/* What is in a message is not pressed while messages are ticked. */}
        <View
          style={ticking === null ? null : styles.tickedBody}
          pointerEvents={ticking === null ? 'auto' : 'none'}
          accessibilityElementsHidden={ticking !== null && ticking !== 'cannot'}
          importantForAccessibility={
            ticking !== null && ticking !== 'cannot' ? 'no-hide-descendants' : 'auto'
          }
        >
          <View style={[styles.message, line.mine ? styles.mine : styles.theirs]}>
            <Pressable
              accessibilityRole={open === undefined ? 'text' : 'button'}
              accessibilityLabel={spoken}
              onPress={open}
              onLongPress={hold}
              style={({ pressed }) => [
                styles.bubble,
                hasPhotos ? styles.bubblePhotos : null,
                entry.parts.some((part) => part.link !== undefined) ? styles.bubbleLinked : null,
                line.mine ? styles.bubbleMine : styles.bubbleTheirs,
                found ? styles.bubbleFound : null,
                entry.announcement === null ? null : styles.bubbleAnnounce,
                removed === null ? null : styles.bubbleRemoved,
                pressed && open !== undefined ? styles.pressed : null,
              ]}
              testID={`chat-message-${line.id}`}
            >
              {entry.author === null ? null : (
                <Text
                  style={[
                    styles.author,
                    hasPhotos ? styles.authorPhotos : null,
                    { color: identityColor(line.authorId) },
                  ]}
                >
                  {entry.author}
                </Text>
              )}
              {removed === null ? null : (
                <View
                  style={[styles.announceHead, hasPhotos ? styles.authorPhotos : null]}
                  testID="chat-removed"
                >
                  <Icon name="discard" size={size.iconChip} color={color.danger} />
                  <Text style={styles.removedLabel}>{removed}</Text>
                </View>
              )}
              {line.forwarded ? (
                <View
                  style={[styles.announceHead, hasPhotos ? styles.authorPhotos : null]}
                  testID="chat-forwarded"
                >
                  <Icon name="forward" size={size.iconChip} color={color.textMuted} />
                  <Text style={styles.forwardLabel}>{t('auth.chat.forward.mark')}</Text>
                </View>
              ) : null}
              {entry.announcement === null ? null : (
                <View style={[styles.announceHead, hasPhotos ? styles.authorPhotos : null]}>
                  <Icon name="announcement" size={size.iconChip} color={color.primary} />
                  <Text style={styles.announceLabel}>{t('auth.chat.announce.label')}</Text>
                </View>
              )}
              {entry.quote === null || quoted === null ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('auth.chat.quoteOpen')}: ${entry.quote.author}, ${entry.quote.text}`}
                  onPress={() => onJump(quoted.id)}
                  onLongPress={hold}
                  style={({ pressed }) => [
                    styles.quote,
                    { borderLeftColor: identityColor(quoted.authorId) },
                    pressed ? styles.pressed : null,
                  ]}
                  testID={`chat-quote-${line.id}`}
                >
                  <Text style={[styles.quoteAuthor, { color: identityColor(quoted.authorId) }]}>
                    {entry.quote.author}
                  </Text>
                  <ValueText lines={2} style={styles.quoteText}>
                    {entry.quote.text}
                  </ValueText>
                </Pressable>
              )}
              {line.card === null ? null : (
                <ChatCardRow
                  card={line.card}
                  cards={cards}
                  place={entry.cardPlace}
                  onLongPress={hold}
                  testID={`chat-card-${line.id}`}
                />
              )}
              {line.file === null ? null : files?.handoff === undefined ? (
                <Text style={styles.meta}>{entry.said}</Text>
              ) : (
                <ChatFileRow
                  file={line.file}
                  handoff={files.handoff}
                  onLongPress={hold}
                  testID={`chat-file-${line.id}`}
                />
              )}
              {line.video === null ? null : playVideo === undefined ? (
                <Text style={styles.meta}>{entry.said}</Text>
              ) : (
                <ChatVideoRow
                  video={line.video}
                  onPress={() => {
                    if (line.video !== null) playVideo(line.video, entry.said);
                  }}
                  handoff={files?.handoff}
                  onLongPress={hold}
                  testID={`chat-video-${line.id}`}
                />
              )}
              {line.location === null ? null : (
                <ChatPlaceCard
                  place={line.location}
                  onLongPress={hold}
                  testID={`chat-place-${line.id}`}
                />
              )}
              {line.media.length > 0 && loadPhoto !== undefined ? (
                <ChatPhotoGrid
                  photos={line.media}
                  arriving={line.arriving}
                  lost={line.lost}
                  load={loadPhoto}
                  onOpen={(index) => onOpenPhoto(entry, index)}
                  onLongPress={hold}
                  testID={`chat-photos-${line.id}`}
                />
              ) : line.media.length > 0 ? (
                <Text style={styles.meta}>{entry.said}</Text>
              ) : null}
              {line.voice === null ? null : voices === undefined ? (
                <Text style={styles.meta}>{entry.said}</Text>
              ) : (
                <ChatVoice
                  voice={line.voice}
                  voices={voices}
                  onLongPress={hold}
                  testID={`chat-voice-${line.id}`}
                />
              )}
              {wordless ? null : (
                <Text
                  style={[
                    styles.text,
                    line.deleted ? styles.deleted : null,
                    hasPhotos ? styles.authorPhotos : null,
                  ]}
                >
                  {line.deleted ? (
                    <>
                      <Icon name="ban" size={size.iconChip} color={color.textMuted} />{' '}
                    </>
                  ) : null}
                  {entry.parts.map((part, at) =>
                    part.mention ? (
                      <Text key={at} style={[styles.mention, part.me ? styles.mentionMe : null]}>
                        {part.text}
                      </Text>
                    ) : part.link !== undefined ? (
                      <ChatLinkText key={at} part={part} onLink={onLink} onLongPress={hold} />
                    ) : at === entry.parts.length - 1 ? (
                      holdLastWord(part.text)
                    ) : (
                      part.text
                    ),
                  )}
                  {/* Room on the last line for the time, so a short message stays one line tall. */}
                  {counted ? null : <View style={{ width: foot + space.sm, height: 1 }} />}
                </Text>
              )}
              {footNode}
              {counted && entry.announcement !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${entry.announcement.readers}, ${t('auth.chat.announce.who')}`}
                  onPress={() => onReaders(entry)}
                  style={[styles.readers, hasPhotos ? styles.authorPhotos : null]}
                  testID="chat-readers"
                >
                  <Text style={styles.readersText}>{entry.announcement.readers}</Text>
                  <Icon name="chevron" size={size.iconChip} color={color.primary} />
                </Pressable>
              ) : null}
            </Pressable>
          </View>
          {entry.task === null ? null : (
            <View
              style={[
                styles.task,
                line.mine ? styles.taskMine : null,
                entry.task.finishes && ticking === null ? styles.taskWide : null,
              ]}
              testID="chat-task"
            >
              <InlineAction
                besideMax={0.5}
                action={
                  entry.task.finishes && ticking === null ? (
                    <Button
                      label={t('auth.chat.task.markDone')}
                      variant="secondary"
                      size="compact"
                      onPress={() => onTaskDone(entry)}
                      testID="chat-task-done"
                    />
                  ) : null
                }
              >
                <View style={styles.taskAbout}>
                  <Icon
                    name={entry.task.done ? 'success' : 'task'}
                    size={size.iconInline}
                    color={entry.task.done ? color.success : color.textMuted}
                  />
                  <View style={styles.taskWords}>
                    <Text style={styles.taskTitle}>{entry.task.title}</Text>
                    {entry.task.done ? (
                      <Text style={styles.taskNote}>{t('auth.chat.task.done')}</Text>
                    ) : entry.task.due === null ? null : (
                      <Text style={[styles.taskNote, entry.task.late ? styles.taskLate : null]}>
                        {entry.task.due}
                      </Text>
                    )}
                  </View>
                </View>
              </InlineAction>
            </View>
          )}
          {entry.announcement === null ? null : entry.announcement.canAck ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('auth.chat.announce.ack')}
              onPress={() => onAck(entry)}
              style={styles.ackTarget}
              testID="chat-ack"
            >
              {({ pressed }) => (
                <View style={[styles.ack, pressed ? styles.ackPressed : null]}>
                  <Text style={styles.ackText}>{t('auth.chat.announce.ack')}</Text>
                </View>
              )}
            </Pressable>
          ) : entry.announcement.acked ? (
            <View style={styles.acked} testID="chat-acked">
              <Icon name="success" size={size.iconChip} color={color.success} />
              <Text style={styles.ackedText}>{t('auth.chat.announce.acked')}</Text>
            </View>
          ) : null}
          {counts.length === 0 ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[
                t('auth.chat.reaction.who'),
                ...counts.map((one) =>
                  t('auth.chat.reaction.count', { emoji: one.emoji, count: one.count }),
                ),
              ].join(', ')}
              disabled={readOnly}
              onPress={() => onReactions(entry)}
              style={[styles.reactions, line.mine ? styles.reactionsMine : null]}
              testID="chat-reactions"
            >
              {counts.map((one) => (
                <View
                  key={one.emoji}
                  style={[styles.reaction, one.mine ? styles.reactionOwn : null]}
                >
                  <Text style={[styles.reactionText, one.mine ? styles.reactionTextOwn : null]}>
                    {one.count > 1 ? `${one.emoji} ${one.count}` : one.emoji}
                  </Text>
                </View>
              ))}
            </Pressable>
          )}
          {entry.lost === null ? null : (
            <Text style={[styles.refused, line.mine ? null : styles.lostTheirs]} testID="chat-lost">
              {entry.lost}
            </Text>
          )}
          {line.tick === 'refused' ? (
            <View style={styles.refusedBlock} testID="chat-refused">
              <Text style={styles.refusedTitle}>{t('auth.chat.tick.refused')}</Text>
              {entry.refusal === null ? null : <Text style={styles.refused}>{entry.refusal}</Text>}
              <View style={styles.refusedActions}>
                {forwardGone(line) ? null : (
                  <TextButton
                    label={retryLabel(entry.line)}
                    icon="retry"
                    onPress={() => onAct('retry', entry)}
                    testID="chat-refused-retry"
                  />
                )}
                <TextButton
                  label={t('auth.chat.discard')}
                  icon="discard"
                  tone="danger"
                  onPress={() => onAct('discard', entry)}
                  testID="chat-refused-discard"
                />
              </View>
            </View>
          ) : null}
        </View>
        {ticking === null || ticking === 'cannot' ? null : (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: ticking === 'ticked' }}
            accessibilityLabel={spoken}
            onPress={() => onTick?.(line.id)}
            style={styles.tickTarget}
            testID={`chat-box-${line.id}`}
          />
        )}
      </View>
    </SwipeToReply>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  lines: { paddingVertical: space.sm, paddingHorizontal: space.lg, gap: space.xs },
  top: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  topNote: { ...type.caption, color: color.textMuted, textAlign: 'center' },
  day: {
    alignSelf: 'center',
    marginVertical: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.full,
    backgroundColor: color.surfaceAlt,
  },
  newLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginVertical: space.sm,
  },
  newRule: { flex: 1, height: border.hairline, backgroundColor: color.primary },
  newText: { ...type.caption, fontWeight: '600', color: color.primary },
  dayText: { ...type.caption, color: color.textMuted, fontWeight: '600' },
  note: {
    ...type.caption,
    color: color.textMuted,
    textAlign: 'center',
    marginVertical: space.xs,
  },
  message: { maxWidth: '86%', gap: space.xs / 2 },
  mine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  theirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    gap: space.xs / 2,
  },
  // Photos reach nearer the bubble's edge than words do.
  bubblePhotos: { paddingHorizontal: space.xs, paddingTop: space.xs, paddingBottom: space.xs },
  // A web address has no spaces to wrap at: it breaks inside the bubble, never out of it.
  bubbleLinked: { maxWidth: '100%' },
  bubbleAnnounce: { borderLeftWidth: 3, borderLeftColor: color.primary },
  // A deleted message as its owner reads it: the whole bubble says so, not a note beside it.
  bubbleRemoved: {
    backgroundColor: color.dangerBg,
    borderLeftWidth: 3,
    borderLeftColor: color.danger,
  },
  removedLabel: { flexShrink: 1, ...type.caption, fontWeight: '700', color: color.danger },
  bubbleMine: { backgroundColor: color.infoBg, borderBottomRightRadius: radius.xs },
  bubbleTheirs: { backgroundColor: color.surfaceAlt, borderBottomLeftRadius: radius.xs },
  // Found from its quote: ringed for a moment, so the eye lands on it.
  bubbleFound: {
    outlineWidth: border.focus,
    outlineColor: color.primary,
    outlineStyle: 'solid',
    outlineOffset: -border.focus,
  },
  pressed: { opacity: 0.7 },
  newest: { position: 'absolute', right: space.md, bottom: space.md },
  newestButton: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // On the disc's upper edge, so the arrow under it stays plain to see.
  newestCount: { position: 'absolute', top: -space.sm, right: -space.xs },
  closed: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: touch.min,
  },
  closedText: { ...type.bodySm, flexShrink: 1, color: color.textMuted },
  apart: { marginTop: space.sm },
  // Edge to edge, as a row of a list that is ticked.
  ticking: { flexDirection: 'row', marginHorizontal: -space.lg, paddingHorizontal: space.lg },
  // Lighter than the person's own bubble, which stands out on it.
  ticked: { ...StyleSheet.absoluteFill, backgroundColor: color.infoBg, opacity: 0.45 },
  tickedBody: { flex: 1 },
  tickTarget: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
  // The list reaches the screen's edges, so a swiped message slides under the edge and the lines
  // scroll up to the bars; the room the shell leaves around a page is given back inside the list.
  bleed: { flex: 1, margin: -space.lg },
  author: { ...type.caption, fontWeight: '600' },
  // Lined up with a text bubble's words, which sit further in than photos do.
  authorPhotos: { paddingHorizontal: space.md - space.xs },
  quote: {
    borderLeftWidth: 3,
    borderRadius: radius.xs,
    paddingLeft: space.sm,
    paddingRight: space.sm,
    paddingVertical: space.xs,
    marginBottom: space.xs,
    backgroundColor: color.surface,
  },
  quoteAuthor: { ...type.caption, fontWeight: '600' },
  quoteText: { ...type.caption, color: color.textMuted },
  text: { ...type.body, color: color.text },
  deleted: { ...type.bodySm, fontStyle: 'italic', color: color.textMuted },
  foot: {
    position: 'absolute',
    right: space.md,
    bottom: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  footOwn: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: space.xs },
  footVoice: { alignSelf: 'flex-end', flexDirection: 'row', alignItems: 'center', gap: space.xs },
  footRow: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md - space.xs,
  },
  meta: { ...type.caption, color: color.textMuted },
  staged: { gap: space.md, paddingTop: space.sm },
  stagedTile: { width: STAGED, height: STAGED },
  photoFailed: { ...type.caption, color: color.danger },
  photosFull: { ...type.caption, fontWeight: '600', color: color.textMuted },
  photosComing: { ...type.caption, color: color.textMuted },
  mention: { color: color.primary, fontWeight: '600' },
  announceHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  forwardLabel: { ...type.caption, fontStyle: 'italic', color: color.textMuted },
  announceLabel: { ...type.caption, fontWeight: '600', color: color.primary },
  // As tall as a finger needs; the pill inside stays small.
  ackTarget: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space.xs,
  },
  ack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 36,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: color.primary,
    backgroundColor: color.surface,
  },
  task: { alignSelf: 'flex-start', maxWidth: '100%', marginTop: space.xs },
  taskWide: { width: '100%' },
  taskAbout: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  taskMine: { alignSelf: 'flex-end' },
  taskWords: { flexShrink: 1 },
  taskTitle: { ...type.caption, fontWeight: '600', color: color.text },
  taskNote: { ...type.caption, color: color.textMuted },
  taskLate: { color: color.danger, fontWeight: '600' },
  // Many people scroll; the days and the button under them always show.
  taskForm: { marginHorizontal: -space.lg },
  // At large font the days below take more rows: fewer people show at once.
  taskAsk: { ...type.caption, fontWeight: '600', color: color.textMuted },
  taskAskNext: { paddingTop: space.md, paddingBottom: space.sm },
  ackPressed: { backgroundColor: color.infoBg },
  ackText: { ...type.caption, fontWeight: '600', color: color.primary },
  acked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    alignSelf: 'flex-start',
    marginTop: space.xs,
  },
  ackedText: { ...type.caption, color: color.textMuted },
  // The writer's own count, the last row of the bubble: as tall as a finger needs.
  readers: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.xs,
    marginBottom: -space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  readersText: { ...type.caption, fontWeight: '600', color: color.primary, flex: 1 },
  announcing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  announcingText: { ...type.bodySm, fontWeight: '600', color: color.primary, flex: 1 },
  readersList: { paddingTop: space.sm },
  infoSaid: {
    marginTop: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
  },
  infoSaidText: { ...type.body, color: color.text },
  readersHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  readersGroup: { gap: space.xs, paddingBottom: space.md },
  readersTitle: { ...type.caption, fontWeight: '600', color: color.textMuted },
  readersNone: { color: color.textMuted },
  reader: { paddingVertical: space.xs },
  readerName: { ...type.body, color: color.text },
  mentionMe: { backgroundColor: color.infoBg },
  naming: {
    borderWidth: border.hairline,
    borderColor: color.border,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    overflow: 'hidden',
  },
  namingRow: {
    minHeight: touch.rowMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  namingNext: { borderTopWidth: border.hairline, borderTopColor: color.border },
  namingPressed: { backgroundColor: color.surfaceAlt },
  namingWords: { flex: 1 },
  namingName: { ...type.body, color: color.text },
  refusedBlock: { alignSelf: 'flex-end', alignItems: 'flex-end', marginTop: space.xs / 2 },
  refusedTitle: { ...type.caption, fontWeight: '600', color: color.danger, textAlign: 'right' },
  refused: { ...type.caption, color: color.danger, textAlign: 'right' },
  lostTheirs: { textAlign: 'left' },
  refusedActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: space.xs,
    // The buttons' own side room, taken back so their words end where the bubble does.
    marginRight: -space.sm,
  },
  headerAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingRight: space.sm,
  },
  composer: { gap: space.sm },
  target: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingBottom: space.sm },
  targetBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: radius.full,
    backgroundColor: color.primary,
  },
  targetWords: { flex: 1 },
  targetTitle: { ...type.caption, fontWeight: '600', color: color.primary },
  targetText: { ...type.bodySm, color: color.textMuted },
  actions: { marginHorizontal: -space.lg },
  belowGrid: { marginTop: space.sm },
  reactEmoji: { ...type.title },
  // Under the bubble, on its side and from its edge.
  reactions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.xs,
    alignItems: 'flex-start',
    marginTop: space.xs,
    alignSelf: 'flex-start',
    // The whole row is one thing to press: as tall and wide as a finger needs.
    minHeight: touch.min,
    minWidth: touch.min,
  },
  reactionsMine: { alignSelf: 'flex-end' },
  reaction: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs / 2,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  reactionOwn: { borderColor: color.primary, backgroundColor: color.infoBg },
  reactionText: { ...type.bodySm, color: color.text },
  // The person's own is also said by weight, not by colour alone.
  reactionTextOwn: { fontWeight: '700', color: color.primary },
  sheetNote: { ...type.body, color: color.textMuted },
  versions: { gap: space.md },
  version: { gap: space.xs / 2 },
  versionText: { ...type.body, color: color.text },
});
