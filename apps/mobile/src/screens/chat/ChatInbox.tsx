/**
 * The list of a person's conversations (product-scope.md, "Internal chat"): the one written in
 * last on top, each with who it is with, its newest line, when, and how many lines are unread.
 */
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { faceOf, namesOf, titleMatches } from '@bolusi/device/models/chat/rules';
import { CHAT_SEARCH_FILTERS, findsOf, type ChatFind } from '@bolusi/device/models/chat/search';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { inboxEntries, tickLabel, type ChatInboxEntry } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import { CHAT_SEARCH_PAGE, type StaffChatSearch } from '@bolusi/modules/screen-kit';
import type { ChatCardKind, ChatSearchKind } from '@bolusi/schemas';
import {
  AppShell,
  Banner,
  Button,
  ChipRow,
  CountBadge,
  EmptyState,
  Icon,
  List,
  SearchField,
  Text,
  ToggleChip,
  ValueText,
  color,
  size,
  space,
  touch,
  type,
  type IconName,
  type ListState,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { ChatFaceView, TickIcon } from './parts.js';

/** What a kind of find is called on its chip, and pictured as beside a find. */
const KIND: Record<ChatSearchKind, { readonly icon: IconName; readonly label: () => string }> = {
  image: { icon: 'camera', label: () => t('auth.chat.find.image') },
  video: { icon: 'video', label: () => t('auth.chat.find.video') },
  audio: { icon: 'speak', label: () => t('auth.chat.find.audio') },
  file: { icon: 'document', label: () => t('auth.chat.find.file') },
  card: { icon: 'repair', label: () => t('auth.chat.find.card') },
};

/** A record is pictured as its place in the app is. */
const RECORD_ICON: Record<ChatCardKind, IconName> = {
  'repair.ticket': 'repair',
  'inventory.item': 'parts',
};

/** One row of the list while searching: a conversation by its name, a heading, or a message. */
type Row =
  | { readonly kind: 'conversation'; readonly key: string; readonly entry: ChatInboxEntry }
  | { readonly kind: 'heading'; readonly key: string; readonly text: string }
  | { readonly kind: 'find'; readonly key: string; readonly find: ChatFind }
  | { readonly kind: 'nothing'; readonly key: string }
  | { readonly kind: 'note'; readonly key: string; readonly text: string; readonly busy: boolean };

export interface ChatInboxProps {
  readonly state: ChatState;
  readonly now: number;
  readonly offline: boolean;
  /** Messages written here that the server does not have yet. */
  readonly waiting: number;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  /** The search of every message, held by the screen above so it outlives a visit to a find. */
  readonly search: StaffChatSearch;
  /** Opens a conversation; at a found message when one is named. */
  readonly onOpen: (conversationId: string, find?: string) => void;
  readonly onNew: () => void;
}

export function ChatInbox({
  state,
  now,
  offline,
  waiting,
  syncChip,
  avatar,
  search,
  onOpen,
  onNew,
}: ChatInboxProps): React.JSX.Element {
  const query = search.text;
  const names = useMemo(() => namesOf(state), [state]);
  const entries = useMemo(() => inboxEntries(state, names, now), [state, names, now]);
  const conversations = useMemo(() => conversationsOf(state), [state]);
  const shown = useMemo(
    () => (query.trim() === '' ? entries : entries.filter((e) => titleMatches(e.title, query))),
    [entries, query],
  );
  // Nothing from the server yet: with no connection the list cannot be known to be empty.
  const unknown = state.cursor === 0 && entries.length === 0;
  const searching = search.stage !== 'idle';
  const finds = useMemo(
    () => findsOf(search.finds, state, names, t('auth.chat.you'), now, query),
    [search.finds, state, names, now, query],
  );
  const rows = useMemo((): readonly Row[] => {
    const named: Row[] = (query.trim() === '' && searching ? [] : shown).map((entry) => ({
      kind: 'conversation',
      key: entry.id,
      entry,
    }));
    if (!searching) return named;
    const found: Row[] = finds.map((find) => ({
      kind: 'find',
      key: `find-${find.messageId}`,
      find,
    }));
    const note = (text: string, busy = false): Row => ({ kind: 'note', key: 'note', text, busy });
    const heading: Row = { kind: 'heading', key: 'h-finds', text: t('auth.chat.find.messages') };
    const held: Row[] =
      search.stage === 'held'
        ? [{ kind: 'note', key: 'held', text: t('auth.chat.find.held'), busy: false }]
        : [];
    const names: Row[] =
      named.length > 0
        ? [{ kind: 'heading', key: 'h-names', text: t('auth.chat.find.names') }, ...named]
        : [];
    if (search.stage === 'searching') {
      return [...names, heading, note(t('auth.chat.find.searching'), true)];
    }
    if (search.stage === 'failed') return [...names, heading, note(t('auth.chat.find.failed'))];
    // Nothing found at all is said once, with what to do; no messages under found names says
    // nothing more.
    if (found.length === 0) {
      return names.length === 0
        ? [...held, { kind: 'nothing', key: 'nothing' }]
        : [...names, ...held];
    }
    return [
      ...names,
      heading,
      ...held,
      ...found,
      ...(search.loadingMore
        ? [note(t('auth.chat.find.searching'), true)]
        : // The end is said only of a list long enough to have been fetched in pages.
          !search.hasMore && found.length > CHAT_SEARCH_PAGE
          ? [note(t('auth.chat.find.all', { count: found.length }))]
          : []),
    ];
  }, [query, searching, shown, finds, search.stage, search.loadingMore, search.hasMore]);
  const list: ListState<Row> = unknown
    ? offline
      ? { kind: 'empty', empty: { title: t('auth.chat.needsInternet') } }
      : { kind: 'loading' }
    : rows.length === 0
      ? {
          kind: 'empty',
          empty:
            entries.length === 0
              ? { title: t('auth.chat.empty.title'), hint: t('auth.chat.empty.body') }
              : { title: t('auth.chat.pick.empty') },
        }
      : { kind: 'ready', items: rows };

  const renderRow = useCallback(
    (row: Row) => {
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
      if (row.kind === 'nothing') {
        return (
          <EmptyState
            title={t('auth.chat.find.none')}
            hint={t('auth.chat.find.noneHint')}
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
            onOpen={onOpen}
          />
        );
      }
      const conversation = conversations.get(row.entry.id);
      return (
        <InboxRow
          entry={row.entry}
          face={
            conversation === undefined
              ? { kind: 'store' as const }
              : faceOf(conversation, state.userId, row.entry.title)
          }
          onOpen={onOpen}
        />
      );
    },
    [conversations, onOpen, state.userId],
  );

  return (
    <AppShell
      title={t('auth.chat.title')}
      titleVariant="root"
      syncChip={syncChip}
      avatar={avatar}
      banner={
        waiting > 0 && offline ? (
          <Banner
            variant="warning"
            message={t('auth.chat.waitingNote', { count: waiting })}
            testID="chat-waiting"
          />
        ) : undefined
      }
      // While searching the thing to press is a find, so the bar steps aside.
      bottomAction={
        searching ? undefined : (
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
              <SearchField
                value={query}
                onChangeText={search.setText}
                placeholder={t('auth.chat.search')}
                accessibilityLabel={t('auth.chat.search')}
                clearLabel={t('core.action.clearSearch')}
                testID="chat-search"
              />
              <ChipRow bleed testID="chat-find-kinds">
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
  onOpen,
}: {
  readonly find: ChatFind;
  readonly face: ReturnType<typeof faceOf>;
  readonly onOpen: (conversationId: string, find?: string) => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[find.title, find.author, find.said, find.time]
        .filter((part) => part !== null)
        .join(', ')}
      onPress={() => onOpen(find.conversationId, find.messageId)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`chat-find-${find.messageId}`}
    >
      <ChatFaceView face={face} />
      <View style={styles.words}>
        <View style={styles.line}>
          <ValueText lines={1} style={styles.title}>
            {find.title}
          </ValueText>
          <Text style={styles.time}>{find.time}</Text>
        </View>
        <View style={styles.found}>
          {find.carries === null ? null : (
            <View style={styles.foundIcon}>
              <Icon
                name={find.record === null ? KIND[find.carries].icon : RECORD_ICON[find.record]}
                size={size.iconChip}
                color={color.textMuted}
              />
            </View>
          )}
          <ValueText lines={2} style={styles.previewText}>
            {find.author === null ? null : `${find.author}: `}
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
  face,
  onOpen,
}: {
  readonly entry: ChatInboxEntry;
  readonly face: ReturnType<typeof faceOf>;
  readonly onOpen: (conversationId: string) => void;
}): React.JSX.Element {
  const unread = entry.unread > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        entry.title,
        unread ? t('auth.chat.unread', { count: entry.unread }) : null,
        entry.preview,
        entry.time,
      ]
        .filter((part) => part !== null && part !== '')
        .join(', ')}
      onPress={() => onOpen(entry.id)}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`chat-row-${entry.id}`}
    >
      <ChatFaceView face={face} />
      <View style={styles.words}>
        <View style={styles.line}>
          <ValueText lines={1} style={[styles.title, unread ? styles.titleUnread : null]}>
            {entry.title}
          </ValueText>
          {entry.time === '' ? null : (
            <Text style={[styles.time, unread ? styles.timeUnread : null]}>{entry.time}</Text>
          )}
        </View>
        {entry.preview === '' && !unread ? null : (
          <View style={styles.line}>
            <View style={styles.preview}>
              {entry.tick === null ? null : (
                <TickIcon tick={entry.tick} label={tickLabel(entry.tick)} />
              )}
              <ValueText
                lines={1}
                style={[
                  styles.previewText,
                  entry.previewQuiet ? styles.previewQuiet : null,
                  unread ? styles.previewUnread : null,
                  entry.tick === 'refused' ? styles.previewRefused : null,
                ]}
              >
                {entry.preview}
              </ValueText>
            </View>
            {unread ? <CountBadge count={entry.unread} unseen testID="chat-unread" /> : null}
          </View>
        )}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  search: { paddingBottom: space.sm, gap: space.sm },
  heading: { ...type.caption, fontWeight: '600', color: color.textMuted, paddingTop: space.sm },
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
  pressed: { backgroundColor: color.surfaceAlt },
  words: { flex: 1, gap: space.xs / 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { flex: 1, ...type.body, color: color.text },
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
});
