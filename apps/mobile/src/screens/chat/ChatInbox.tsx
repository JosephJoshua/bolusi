/**
 * The list of a person's conversations (product-scope.md, "Internal chat"): the one written in
 * last on top, each with who it is with, its newest line, when, and how many lines are unread.
 */
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { faceOf, namesOf, titleMatches } from '@bolusi/device/models/chat/rules';
import { refusedNotices } from '@bolusi/device/models/chat/refusals';
import {
  CHAT_SEARCH_FILTERS,
  findsOf,
  starredNow,
  type ChatFind,
} from '@bolusi/device/models/chat/search';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { openTaskCount } from '@bolusi/device/models/chat/tasks';
import { inboxEntries, typingText, type ChatInboxEntry } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import type {
  StaffChatDay,
  StaffChatSearch,
  StaffChatTyping,
  StaffChatUnread,
} from '@bolusi/modules/screen-kit';
import { CHAT_TOPS_MAX, type ChatSearchKind } from '@bolusi/schemas';
import {
  AppShell,
  type AppShellBack,
  Button,
  ChipRow,
  CoachedPressable,
  ConfirmSheet,
  CountBadge,
  EmptyState,
  Icon,
  List,
  ListRow,
  SearchField,
  Sheet,
  Text,
  TextButton,
  ToggleChip,
  ValueText,
  color,
  size,
  radius,
  space,
  touch,
  type,
  type IconName,
  type ListState,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { CARD_ICON } from './card.js';
import { NotDoneBanner, WaitingBanner } from './banners.js';
import { DaySheet, TopRow } from './lists.js';
import { ChatFaceView, TickIcon } from './parts.js';

/** What a kind of find is called on its chip, and pictured as beside a find. */
const KIND: Record<ChatSearchKind, { readonly icon: IconName; readonly label: () => string }> = {
  image: { icon: 'camera', label: () => t('auth.chat.find.image') },
  video: { icon: 'video', label: () => t('auth.chat.find.video') },
  audio: { icon: 'speak', label: () => t('auth.chat.find.audio') },
  file: { icon: 'document', label: () => t('auth.chat.find.file') },
  card: { icon: 'list', label: () => t('auth.chat.find.card') },
};

/** One row of the list while searching: a conversation by its name, a heading, or a message. */
type Row =
  | { readonly kind: 'conversation'; readonly key: string; readonly entry: ChatInboxEntry }
  | { readonly kind: 'heading'; readonly key: string; readonly text: string }
  | { readonly kind: 'recent'; readonly key: string; readonly text: string }
  | { readonly kind: 'recents'; readonly key: string }
  | { readonly kind: 'find'; readonly key: string; readonly find: ChatFind }
  | { readonly kind: 'nothing'; readonly key: string }
  /** After the unread chats: the way back to all of them. */
  | { readonly kind: 'all'; readonly key: string }
  | { readonly kind: 'note'; readonly key: string; readonly text: string; readonly busy: boolean };

export interface ChatInboxProps {
  readonly state: ChatState;
  readonly now: number;
  readonly offline: boolean;
  /** Messages written here that the server does not have yet. */
  readonly waiting: number;
  /** Other people use this device too: what waits goes out only while the person is signed in. */
  readonly shared: boolean;
  /** Puts text on the device's clipboard; absent where the device cannot. */
  readonly copyText?: ((text: string) => void) | undefined;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** The search of every message, held by the screen above so it outlives a visit to a find. */
  readonly search: StaffChatSearch;
  /** Opens a conversation; at a found message when one is named. */
  readonly onOpen: (conversationId: string, find?: string) => void;
  readonly onNew: () => void;
  /** Opens the person's tasks; absent on the search of one conversation. */
  readonly onTasks?: (() => void) | undefined;
  /** Opens every conversation, where the person is an owner. */
  readonly onAll?: (() => void) | undefined;
  /** What the person last searched for, newest first. */
  readonly recent: readonly string[];
  readonly onForget: () => void;
  /** Mutes a conversation or sounds it again. */
  readonly onMute: (conversationId: string, muted: boolean) => void;
  /** Keeps a conversation at the top of the list, or lets it go; absent on the search of one. */
  readonly onTop?: ((conversationId: string, top: boolean) => void) | undefined;
  /** Only the unread chats; absent on the search of one. */
  readonly unreadOnly?: StaffChatUnread | undefined;
  /** Marks a conversation unread for the person, or read; absent on the search of one. */
  readonly onMark?: ((conversationId: string, unread: boolean) => void) | undefined;
  /** Who types in which conversation now. */
  readonly typing?: StaffChatTyping | undefined;
  /** The person has read that a change of theirs was refused. */
  readonly onSeen: (changeId: string) => void;
  /** Searching one conversation only: the screen is that search and nothing else. */
  readonly scope?:
    | {
        readonly conversationId: string;
        readonly title: string;
        readonly onBack: () => void;
        /** Goes to the first message of a day. */
        readonly day: StaffChatDay;
        /** When the conversation was made: no day before it has a message. */
        readonly since: number | undefined;
      }
    | undefined;
}

export function ChatInbox({
  state,
  now,
  offline,
  waiting,
  shared,
  copyText,
  syncChip,
  avatar,
  search,
  onOpen,
  onNew,
  onTasks,
  onAll,
  recent,
  onForget,
  onMute,
  onTop,
  unreadOnly,
  onMark,
  typing,
  onSeen,
  scope,
}: ChatInboxProps): React.JSX.Element {
  const searchedId = scope?.conversationId ?? null;
  const query = search.text;
  const tasks = useMemo(() => openTaskCount(state), [state]);
  // The recent searches show once the person goes to the field, and stay while nothing is asked.
  const [wantsRecent, setWantsRecent] = useState(scope !== undefined);
  const [forgetting, setForgetting] = useState(false);
  const [pickingDay, setPickingDay] = useState(false);
  const onlyUnread = unreadOnly?.on === true;
  /** The conversation whose own choices are open (a long press on its row). */
  const [menuOf, setMenuOf] = useState<string | null>(null);
  const names = useMemo(() => namesOf(state), [state]);
  const entries = useMemo(() => inboxEntries(state, names, now), [state, names, now]);
  const conversations = useMemo(() => conversationsOf(state), [state]);
  const refused = useMemo(
    () => (scope === undefined ? refusedNotices(state, names)[0] : undefined),
    [scope, state, names],
  );
  const menu = menuOf === null ? undefined : entries.find((entry) => entry.id === menuOf);
  const shown = useMemo(
    () =>
      scope !== undefined
        ? []
        : onlyUnread
          ? entries.filter((entry) => entry.unread > 0 || entry.marked)
          : query.trim() === ''
            ? entries
            : entries.filter((e) => titleMatches(e.title, query)),
    [entries, query, scope, onlyUnread],
  );
  // Nothing from the server yet: with no connection the list cannot be known to be empty.
  const unknown = state.cursor === 0 && entries.length === 0;
  const searching = search.stage !== 'idle';
  const finds = useMemo(
    () =>
      findsOf(
        starredNow(
          search.finds,
          state,
          {
            text: query,
            kinds: [...search.kinds],
            starred: search.starred,
            conversationId: searchedId,
          },
          search.hasMore,
        ),
        state,
        names,
        t('auth.chat.you'),
        now,
        query,
      ),
    [
      search.finds,
      search.kinds,
      search.starred,
      search.hasMore,
      state,
      names,
      now,
      query,
      searchedId,
    ],
  );
  const rows = useMemo((): readonly Row[] => {
    const named: Row[] = ((query.trim() === '' && searching) || search.starred ? [] : shown).map(
      (entry) => ({
        kind: 'conversation',
        key: entry.id,
        entry,
      }),
    );
    if (onlyUnread) return named.length === 0 ? [] : [...named, { kind: 'all', key: 'all' }];
    if (!searching) {
      if (!wantsRecent || recent.length === 0) return named;
      return [
        { kind: 'recents', key: 'h-recent' },
        ...recent.map((text): Row => ({ kind: 'recent', key: `recent-${text}`, text })),
        ...(named.length > 0
          ? [
              { kind: 'heading', key: 'h-names', text: t('auth.chat.find.names') } as const,
              ...named,
            ]
          : []),
      ];
    }
    const found: Row[] = finds.map((find) => ({
      kind: 'find',
      key: `find-${find.messageId}`,
      find,
    }));
    const note = (text: string, busy = false): Row => ({ kind: 'note', key: 'note', text, busy });
    // Within one conversation every find is a message: the heading would say nothing.
    const heading: readonly Row[] =
      scope === undefined
        ? [
            {
              kind: 'heading',
              key: 'h-finds',
              text: t(search.starred ? 'auth.chat.star.title' : 'auth.chat.find.messages'),
            },
          ]
        : [];
    const held: Row[] =
      search.stage === 'held'
        ? [{ kind: 'note', key: 'held', text: t('auth.chat.find.held'), busy: false }]
        : [];
    const names: Row[] =
      named.length > 0
        ? [{ kind: 'heading', key: 'h-names', text: t('auth.chat.find.names') }, ...named]
        : [];
    if (search.stage === 'searching') {
      return [...names, ...heading, note(t('auth.chat.find.searching'), true)];
    }
    if (search.stage === 'failed') return [...names, ...heading, note(t('auth.chat.find.failed'))];
    // Nothing found at all is said once, with what to do; no messages under found names says
    // nothing more.
    if (found.length === 0) {
      return names.length === 0
        ? [...held, { kind: 'nothing', key: 'nothing' }]
        : [...names, ...held];
    }
    return [
      ...names,
      ...heading,
      ...held,
      ...found,
      ...(search.loadingMore ? [note(t('auth.chat.find.searching'), true)] : []),
    ];
  }, [
    query,
    searching,
    shown,
    finds,
    onlyUnread,
    search.starred,
    search.stage,
    search.loadingMore,
    search.hasMore,
    wantsRecent,
    recent,
    scope,
  ]);
  const list: ListState<Row> = unknown
    ? offline
      ? { kind: 'empty', empty: { title: t('auth.chat.needsInternet') } }
      : { kind: 'loading' }
    : rows.length === 0
      ? {
          kind: 'empty',
          empty:
            scope !== undefined
              ? { title: t('auth.chat.find.inChatHint') }
              : entries.length === 0
                ? { title: t('auth.chat.empty.title'), hint: t('auth.chat.empty.body') }
                : onlyUnread
                  ? {
                      title: t('auth.chat.onlyUnread.none'),
                      createLabel: t('auth.chat.onlyUnread.all'),
                      onCreate: unreadOnly?.off,
                      ctaVariant: 'secondary',
                      testID: 'chat-unread-none',
                    }
                  : { title: t('auth.chat.pick.empty') },
        }
      : { kind: 'ready', items: rows };

  const openFind = useCallback(
    (conversationId: string, find?: string) => {
      search.keep();
      onOpen(conversationId, find);
    },
    [search, onOpen],
  );
  const setText = search.setText;
  const clearFilters = search.clearFilters;
  const unreadOff = unreadOnly?.off;
  // Nothing starred at all, rather than nothing among it that fits.
  const noStars = search.starred && query.trim() === '' && search.kinds.length === 0;
  const renderRow = useCallback(
    (row: Row) => {
      if (row.kind === 'recents') {
        return (
          <View style={styles.recents}>
            <Text style={[styles.heading, styles.recentsTitle]} accessibilityRole="header">
              {t('auth.chat.find.recent')}
            </Text>
            <TextButton
              icon="discard"
              label={t('auth.chat.find.forget')}
              onPress={() => setForgetting(true)}
              edge="end"
              testID="chat-recent-forget"
            />
          </View>
        );
      }
      if (row.kind === 'recent') {
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('auth.chat.find.again', { text: row.text })}
            onPress={() => setText(row.text)}
            style={({ pressed }) => [styles.row, styles.recent, pressed ? styles.pressed : null]}
            testID="chat-recent"
          >
            <View style={styles.recentIcon}>
              <Icon name="history" size={size.iconInline} color={color.textMuted} />
            </View>
            <ValueText lines={1} style={styles.title}>
              {row.text}
            </ValueText>
          </Pressable>
        );
      }
      if (row.kind === 'heading') {
        return (
          <Text style={styles.heading} accessibilityRole="header">
            {row.text}
          </Text>
        );
      }
      if (row.kind === 'note') {
        return (
          <View style={styles.note} testID="chat-find-note">
            {row.busy ? <ActivityIndicator color={color.primary} /> : null}
            <Text style={styles.noteText}>{row.text}</Text>
          </View>
        );
      }
      if (row.kind === 'all') {
        return (
          <View style={styles.note}>
            <TextButton
              label={t('auth.chat.onlyUnread.all')}
              onPress={() => unreadOff?.()}
              testID="chat-unread-all"
            />
          </View>
        );
      }
      if (row.kind === 'nothing') {
        return (
          <EmptyState
            title={t(noStars ? 'auth.chat.star.none' : 'auth.chat.find.none')}
            hint={
              noStars
                ? t('auth.chat.star.noneHint')
                : query.trim() === ''
                  ? undefined
                  : t('auth.chat.find.noneHint')
            }
            {...(noStars || clearFilters === undefined
              ? {}
              : {
                  // A chip that narrows the search may be scrolled out of its row.
                  createLabel: t('core.list.clearFilters'),
                  onCreate: clearFilters,
                  ctaVariant: 'secondary' as const,
                })}
            testID="chat-find-none"
          />
        );
      }
      if (row.kind === 'find') {
        const found = conversations.get(row.find.conversationId);
        return (
          <FindRow
            find={row.find}
            face={
              found === undefined
                ? { kind: 'store' as const }
                : faceOf(found, state.userId, row.find.title)
            }
            scoped={scope !== undefined}
            onOpen={openFind}
          />
        );
      }
      const conversation = conversations.get(row.entry.id);
      const types = typing?.get(row.entry.id);
      return (
        <InboxRow
          entry={row.entry}
          typing={
            types === undefined || conversation === undefined
              ? null
              : typingText(types, conversation.kind, names)
          }
          face={
            conversation === undefined
              ? { kind: 'store' as const }
              : faceOf(conversation, state.userId, row.entry.title)
          }
          onOpen={onOpen}
          onMenu={setMenuOf}
        />
      );
    },
    [
      clearFilters,
      conversations,
      names,
      noStars,
      onOpen,
      openFind,
      setText,
      scope,
      state.userId,
      typing,
      unreadOff,
    ],
  );

  const back: AppShellBack =
    scope === undefined ? {} : { onBack: scope.onBack, backLabel: t('core.action.back') };
  return (
    <AppShell
      title={scope === undefined ? t('auth.chat.title') : scope.title}
      titleVariant={scope === undefined ? 'root' : 'detail'}
      {...back}
      syncChip={scope === undefined ? syncChip : null}
      avatar={scope === undefined ? avatar : null}
      overlay={
        menu !== undefined ? (
          <Sheet
            title={menu.title}
            closeLabel={t('core.action.close')}
            onClose={() => setMenuOf(null)}
            testID="chat-row-menu"
          >
            <View style={styles.menu}>
              {onTop === undefined ? null : (
                <TopRow
                  top={menu.top}
                  full={!menu.top && entries.filter((entry) => entry.top).length >= CHAT_TOPS_MAX}
                  onTop={(top) => {
                    onTop(menu.id, top);
                    setMenuOf(null);
                  }}
                />
              )}
              {onMark === undefined ? null : (
                <ListRow
                  primaryText={t(
                    menu.marked || menu.unread > 0 ? 'auth.chat.mark.off' : 'auth.chat.mark.on',
                  )}
                  leading={
                    <Icon
                      name={menu.marked || menu.unread > 0 ? 'read' : 'markUnread'}
                      size={size.iconInline}
                      color={color.text}
                    />
                  }
                  onPress={() => {
                    onMark(menu.id, !(menu.marked || menu.unread > 0));
                    setMenuOf(null);
                  }}
                  testID="chat-row-mark"
                />
              )}
              <ListRow
                primaryText={t(menu.muted ? 'auth.chat.mute.off' : 'auth.chat.mute.on')}
                secondaryText={t(menu.muted ? 'auth.chat.mute.offNote' : 'auth.chat.mute.note')}
                leading={
                  <Icon
                    name={menu.muted ? 'notifications' : 'muted'}
                    size={size.iconInline}
                    color={color.text}
                  />
                }
                onPress={() => {
                  onMute(menu.id, !menu.muted);
                  setMenuOf(null);
                }}
                testID="chat-row-mute"
              />
            </View>
          </Sheet>
        ) : scope !== undefined && pickingDay ? (
          <DaySheet
            day={scope.day}
            since={scope.since}
            now={now}
            onClose={() => setPickingDay(false)}
          />
        ) : forgetting ? (
          <ConfirmSheet
            title={t('auth.chat.find.forgetTitle')}
            message={t('auth.chat.find.forgetBody')}
            confirmLabel={t('auth.chat.find.forget')}
            tone="destructive"
            onConfirm={() => {
              onForget();
              setForgetting(false);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setForgetting(false)}
            testID="chat-recent-forget-ask"
          />
        ) : undefined
      }
      banner={
        refused === undefined && waiting > 0 && offline ? (
          <WaitingBanner count={waiting} shared={shared} />
        ) : undefined
      }
      // While searching the thing to press is a find, so the bar steps aside.
      bottomAction={
        searching || scope !== undefined ? undefined : (
          <Button label={t('auth.chat.new')} onPress={onNew} disabled={unknown} testID="chat-new" />
        )
      }
      testID="chat-inbox"
    >
      <List
        state={list}
        renderRow={renderRow}
        keyExtractor={keyOf}
        edgeToEdge
        onEndReached={search.more}
        header={
          unknown ? null : (
            <View style={styles.search}>
              {refused === undefined ? null : (
                // Scrolls with the list: held over it, the notice left a short screen no chat.
                <View style={styles.notice}>
                  <NotDoneBanner notice={refused} copyText={copyText} onSeen={onSeen} />
                </View>
              )}
              <SearchField
                value={query}
                onChangeText={search.setText}
                onFocus={() => setWantsRecent(true)}
                autoFocus={scope !== undefined}
                placeholder={
                  scope === undefined ? t('auth.chat.search') : t('auth.chat.find.inChat')
                }
                accessibilityLabel={
                  scope === undefined ? t('auth.chat.search') : t('auth.chat.find.inChat')
                }
                clearLabel={t('core.action.clearSearch')}
                testID="chat-search"
              />
              <ChipRow bleed testID="chat-find-kinds">
                {unreadOnly === undefined ? null : (
                  <ToggleChip
                    label={t('auth.chat.onlyUnread.chip')}
                    icon="markUnread"
                    selected={onlyUnread}
                    onToggle={unreadOnly.toggle}
                    testID="chat-only-unread"
                  />
                )}
                <ToggleChip
                  label={t('auth.chat.star.chip')}
                  icon="star"
                  selected={search.starred}
                  onToggle={search.toggleStarred}
                  testID="chat-find-starred"
                />
                {CHAT_SEARCH_FILTERS.map((kind) => (
                  <ToggleChip
                    key={kind}
                    label={KIND[kind].label()}
                    icon={KIND[kind].icon}
                    selected={search.kinds.includes(kind)}
                    onToggle={() => search.toggleKind(kind)}
                    testID={`chat-find-kind-${kind}`}
                  />
                ))}
              </ChipRow>
              {searching || scope === undefined ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('auth.chat.date.open')}
                  onPress={() => setPickingDay(true)}
                  style={({ pressed }) => [
                    styles.row,
                    styles.place,
                    pressed ? styles.pressed : null,
                  ]}
                  testID="chat-day-open"
                >
                  <View style={styles.tasksFace}>
                    <Icon name="calendar" size={size.iconInline} color={color.primary} />
                  </View>
                  <Text style={styles.title}>{t('auth.chat.date.open')}</Text>
                  <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
                </Pressable>
              )}
              {searching || onlyUnread || scope !== undefined || onTasks === undefined ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[
                    t('auth.chat.task.title'),
                    tasks > 0 ? t('auth.chat.task.count', { count: tasks }) : null,
                  ]
                    .filter((part) => part !== null)
                    .join(', ')}
                  onPress={onTasks}
                  style={({ pressed }) => [
                    styles.row,
                    styles.place,
                    pressed ? styles.pressed : null,
                  ]}
                  testID="chat-tasks-open"
                >
                  <View style={styles.tasksFace}>
                    <Icon name="task" size={size.iconInline} color={color.primary} />
                  </View>
                  <Text style={[styles.title, tasks > 0 ? styles.titleUnread : null]}>
                    {t('auth.chat.task.title')}
                  </Text>
                  {tasks > 0 ? <CountBadge count={tasks} unseen /> : null}
                  <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
                </Pressable>
              )}
              {searching || onlyUnread || scope !== undefined || onAll === undefined ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${t('auth.chat.all.open')}, ${t('auth.chat.all.openHint')}`}
                  onPress={onAll}
                  style={({ pressed }) => [
                    styles.row,
                    styles.place,
                    pressed ? styles.pressed : null,
                  ]}
                  testID="chat-all-open"
                >
                  <View style={styles.tasksFace}>
                    <Icon name="reveal" size={size.iconInline} color={color.primary} />
                  </View>
                  <Text style={styles.title}>{t('auth.chat.all.open')}</Text>
                  <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
                </Pressable>
              )}
            </View>
          )
        }
        testID="chat-list"
      />
    </AppShell>
  );
}

const keyOf = (row: Row): string => row.key;

/** A found message: where it is, who wrote it, what it says, and when. */
const FindRow = memo(function FindRow({
  find,
  face,
  scoped,
  onOpen,
}: {
  readonly find: ChatFind;
  readonly face: ReturnType<typeof faceOf>;
  /** Within one conversation: the row is headed by who wrote it, since where is known. */
  readonly scoped: boolean;
  readonly onOpen: (conversationId: string, find?: string) => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={(scoped
        ? [find.author ?? find.title, find.said, find.time]
        : [find.title, find.author, find.said, find.time]
      )
        .filter((part) => part !== null)
        .join(', ')}
      onPress={() => onOpen(find.conversationId, find.messageId)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`chat-find-${find.messageId}`}
    >
      {scoped ? null : <ChatFaceView face={face} />}
      <View style={styles.words}>
        <View style={styles.line}>
          <ValueText lines={1} style={styles.title}>
            {scoped ? (find.author ?? find.title) : find.title}
          </ValueText>
          <Text style={styles.time}>{find.time}</Text>
        </View>
        <View style={styles.found}>
          {find.carries === null ? null : (
            <View style={styles.foundIcon}>
              <Icon
                name={find.record === null ? KIND[find.carries].icon : CARD_ICON[find.record]}
                size={size.iconChip}
                color={color.textMuted}
              />
            </View>
          )}
          <ValueText lines={2} style={styles.previewText}>
            {scoped || find.author === null ? null : `${find.author}: `}
            {find.parts.map((part, index) =>
              part.hit ? (
                <Text key={index} style={styles.hit}>
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
            )}
          </ValueText>
        </View>
      </View>
    </Pressable>
  );
});

const InboxRow = memo(function InboxRow({
  entry,
  typing,
  face,
  onOpen,
  onMenu,
}: {
  readonly entry: ChatInboxEntry;
  /** Who types in it now, in place of its newest line; null when nobody does. */
  readonly typing: string | null;
  readonly face: ReturnType<typeof faceOf>;
  readonly onOpen: (conversationId: string) => void;
  /** A long press: the conversation's own choices. */
  readonly onMenu: (conversationId: string) => void;
}): React.JSX.Element {
  const unread = entry.unread > 0;
  const { draft } = entry;
  const drafted = draft === null ? entry.preview : t('auth.chat.draft', { text: draft });
  const said = typing ?? drafted;
  return (
    <CoachedPressable
      accessibilityRole="button"
      accessibilityLabel={[
        entry.title,
        entry.about,
        entry.top ? t('auth.chat.top.mark') : null,
        unread ? t('auth.chat.unread', { count: entry.unread }) : null,
        entry.marked ? t('auth.chat.mark.dot') : null,
        entry.muted ? t('auth.chat.mute.mark') : null,
        entry.mentioned ? t('auth.chat.mention.mark') : null,
        said,
        entry.time,
      ]
        .filter((part) => part !== null && part !== '')
        .join(', ')}
      onPress={() => onOpen(entry.id)}
      onLongPress={() => onMenu(entry.id)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`chat-row-${entry.id}`}
    >
      <ChatFaceView face={face} />
      <View style={styles.words}>
        <View style={styles.line}>
          <ValueText
            lines={1}
            style={[styles.title, unread || entry.marked ? styles.titleUnread : null]}
          >
            {entry.title}
          </ValueText>
          {entry.top ? (
            <Icon
              name="pinned"
              size={size.iconInline}
              color={color.textMuted}
              testID="chat-top-mark"
            />
          ) : null}
          {entry.muted ? (
            <Icon name="muted" size={size.iconInline} color={color.textMuted} />
          ) : null}
          {entry.time === '' ? null : (
            <Text
              style={[
                styles.time,
                (unread || entry.marked) && !entry.muted ? styles.timeUnread : null,
              ]}
            >
              {entry.time}
            </Text>
          )}
        </View>
        {entry.about === null ? null : (
          <ValueText lines={1} style={styles.about} testID="chat-row-about">
            {entry.about}
          </ValueText>
        )}
        {said === '' && !unread && !entry.marked ? null : (
          <View style={styles.line}>
            <View style={styles.preview}>
              {entry.tick === null ||
              entry.tickLabel === null ||
              draft !== null ||
              typing !== null ? null : (
                <TickIcon tick={entry.tick} label={entry.tickLabel} />
              )}
              <ValueText
                lines={1}
                style={[
                  styles.previewText,
                  ...(typing !== null
                    ? [styles.previewTyping]
                    : [
                        entry.previewQuiet && draft === null ? styles.previewQuiet : null,
                        unread ? styles.previewUnread : null,
                        entry.tick === 'refused' ? styles.previewRefused : null,
                        draft === null ? null : styles.previewDraft,
                      ]),
                ]}
              >
                {said}
              </ValueText>
            </View>
            {entry.mentioned ? (
              <View
                style={styles.mentioned}
                accessibilityRole="image"
                accessibilityLabel={t('auth.chat.mention.mark')}
                testID="chat-mentioned"
              >
                <Icon name="mention" size={size.iconChip} color={color.primary} />
              </View>
            ) : null}
            {unread ? (
              <CountBadge
                count={entry.unread}
                unseen={!entry.muted}
                silent={entry.muted}
                testID="chat-unread"
              />
            ) : entry.marked ? (
              <View
                accessibilityRole="image"
                accessibilityLabel={t('auth.chat.mark.dot')}
                style={[styles.dot, entry.muted ? styles.dotSilent : null]}
                testID="chat-marked"
              />
            ) : null}
          </View>
        )}
      </View>
    </CoachedPressable>
  );
});

const styles = StyleSheet.create({
  mentioned: {
    width: size.iconInline,
    height: size.iconInline,
    borderRadius: size.iconInline / 2,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  search: { paddingBottom: space.sm, gap: space.sm },
  heading: { ...type.caption, fontWeight: '600', color: color.textMuted, paddingTop: space.sm },
  menu: { marginHorizontal: -space.lg },
  recents: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingTop: space.sm },
  recentsTitle: { flex: 1, paddingTop: 0 },
  recent: { minHeight: touch.min },
  // One line high, so the first chats show under them on a short screen.
  place: { minHeight: touch.min, paddingVertical: 0 },
  // Edge to edge.
  notice: { marginHorizontal: -space.lg },
  // In the column the faces stand in, so the words line up with the names under them.
  recentIcon: { width: size.avatarRow, alignItems: 'center' },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.md,
  },
  noteText: { ...type.bodySm, color: color.textMuted, textAlign: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: touch.row,
    // Through the screen's gutter, so a pressed row is lit edge to edge.
    marginHorizontal: -space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  tasksFace: {
    width: size.avatarRow,
    height: size.avatarRow,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: color.surfaceAlt },
  words: { flex: 1, gap: space.xs / 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, ...type.body, color: color.text },
  about: { ...type.caption, color: color.textMuted },
  titleUnread: { ...type.bodyBold },
  time: { ...type.caption, color: color.textMuted },
  timeUnread: { color: color.primary, fontWeight: '600' },
  preview: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  // A find's line may take two rows: what it carries is pictured beside the first.
  found: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  foundIcon: { height: type.bodySm.lineHeight, justifyContent: 'center' },
  hit: { fontWeight: '700', color: color.text },
  previewText: { flex: 1, ...type.bodySm, color: color.textMuted },
  previewQuiet: { fontStyle: 'italic' },
  previewUnread: { color: color.text },
  previewRefused: { color: color.danger },
  previewTyping: { color: color.primary },
  // The person's own mark: a dot as wide as a count's badge is high, without a number.
  dot: {
    width: space.md,
    height: space.md,
    borderRadius: radius.full,
    backgroundColor: color.primary,
  },
  dotSilent: { backgroundColor: color.textMuted },
  previewDraft: { color: color.primary, fontWeight: '600' },
});
