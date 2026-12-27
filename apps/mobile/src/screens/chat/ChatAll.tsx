/**
 * Every conversation, for an owner (product-scope.md, "Internal chat"): the list read from the
 * server, and one of them read through with what was deleted and what a message said before it
 * was edited. Nothing here is written, answered or kept on the phone.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  overseenEntries,
  overseenFinds,
  overseenRows,
  overseenTitle,
  type OverseenEntry,
  type OverseenFind,
  type OverseenRow,
} from '@bolusi/device/models/chat/oversee';
import { namesOf } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { t } from '@bolusi/i18n';
import {
  ARRIVED_MS,
  useStaffChatOversight,
  type StaffChatCards,
  type StaffChatFiles,
  type OverseenStart,
  type StaffChatOversightRoom,
  type StaffChatOversightStage,
  type StaffChatPhotos,
  type StaffChatVideos,
} from '@bolusi/modules/screen-kit';
import type { ChatPhoto as ChatPhotoItem } from '@bolusi/schemas';
import {
  AppShell,
  ChipRow,
  EmptyState,
  ErrorState,
  Icon,
  List,
  LoadingState,
  SearchField,
  Text,
  TextButton,
  ToggleChip,
  color,
  radius,
  size,
  space,
  touch,
  type,
  type ErrorStateProps,
  type ListState,
} from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { Entry } from './ChatRoom.js';
import { useChatLinks } from './links.js';
import { FindRow } from './finds.js';
import { ChatFaceView } from './parts.js';
import { ChatPhotoViewer } from './photos.js';
import type { ChatVoices } from './voice.js';

export interface ChatAllProps {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly now: number;
  /** Leaves the list for Chat. */
  readonly onBack: () => void;
  /** A message to open at, from outside Chat: closing its conversation leaves the list too. */
  readonly start?: OverseenStart | undefined;
  /** Tells the place whether a conversation is open, so the phone's back key closes it first. */
  readonly onRoom?: ((close: (() => void) | null) => void) | undefined;
  readonly photos?: StaffChatPhotos | undefined;
  readonly voices?: ChatVoices | undefined;
  readonly videos?: StaffChatVideos | undefined;
  readonly files?: StaffChatFiles | undefined;
  readonly cards?: StaffChatCards | undefined;
}

const nothing = (): void => undefined;

/** One row of the list: a conversation, a heading over found messages, one of them, or a note. */
type Row =
  | { readonly kind: 'conversation'; readonly key: string; readonly row: OverseenRow }
  | { readonly kind: 'heading'; readonly key: string; readonly text: string }
  | { readonly kind: 'find'; readonly key: string; readonly find: OverseenFind }
  | {
      readonly kind: 'note';
      readonly key: string;
      readonly text: string;
      readonly busy?: boolean;
    };

export function ChatAll({
  controller,
  state,
  now,
  onBack,
  start,
  onRoom,
  photos,
  voices,
  videos,
  files,
  cards,
}: ChatAllProps): React.JSX.Element {
  const all = useStaffChatOversight({
    oversee: controller.oversee,
    overseeHistory: controller.overseeHistory,
    overseeSearch: controller.overseeSearch,
    start,
  });
  const names = useMemo(() => namesOf(state), [state]);
  const rows = useMemo(
    () => overseenRows(all.conversations, names, state.userId, now, all.text),
    [all.conversations, names, state.userId, now, all.text],
  );
  const { search } = all;
  const finds = useMemo(
    () => overseenFinds(search.finds, all.conversations, names, state.userId, now, all.text),
    [search.finds, all.conversations, names, state.userId, now, all.text],
  );
  const shown = useMemo((): readonly Row[] => {
    const named = (all.deletedOnly ? [] : rows).map((row): Row => ({
      kind: 'conversation',
      key: row.id,
      row,
    }));
    if (search.stage === 'idle') return named;
    const note = (text: string, busy = false): Row => ({ kind: 'note', key: 'note', text, busy });
    const heading = (key: string, text: string): Row => ({ kind: 'heading', key, text });
    const above =
      named.length === 0 ? [] : [heading('h-names', t('auth.chat.find.names')), ...named];
    // Over messages alone it would say nothing.
    const about = named.length === 0 ? [] : [heading('h-finds', t('auth.chat.find.messages'))];
    if (search.stage === 'searching') {
      return [...above, ...about, note(t('auth.chat.find.searching'), true)];
    }
    if (search.stage === 'offline')
      return [...above, ...about, note(t('auth.chat.all.searchOffline'))];
    if (search.stage === 'failed') return [...above, ...about, note(t('auth.chat.find.failed'))];
    // Nothing found at all is said once; no messages under found names says nothing more.
    if (finds.length === 0) {
      if (above.length > 0) return above;
      return [note(t('auth.chat.find.none'))];
    }
    return [
      ...above,
      ...about,
      ...finds.map((find): Row => ({ kind: 'find', key: `find-${find.messageId}`, find })),
      ...(search.loadingMore ? [note(t('auth.chat.find.searching'), true)] : []),
    ];
  }, [rows, finds, search.stage, search.loadingMore, all.deletedOnly]);
  const { room, openAt } = all;
  const openFind = useCallback(
    (conversationId: string, messageId: string) => openAt({ conversationId, messageId }),
    [openAt],
  );
  const closeRoom = all.close;
  const startedAt = start?.conversationId;
  const openId = room?.conversation.id;
  const close = useCallback(() => {
    if (startedAt !== undefined && openId === startedAt) onBack();
    else closeRoom();
  }, [startedAt, openId, onBack, closeRoom]);
  const reading = room !== null;
  useEffect(() => {
    onRoom?.(reading ? close : null);
    return () => onRoom?.(null);
  }, [reading, close, onRoom]);

  if (room !== null) {
    return (
      <Reading
        room={room}
        title={overseenTitle(room.conversation, names, state.userId)}
        state={state}
        now={now}
        onBack={close}
        photos={photos}
        voices={voices}
        videos={videos}
        files={files}
        cards={cards}
      />
    );
  }
  const list: ListState<Row> =
    all.stage === 'loading'
      ? { kind: 'loading' }
      : all.stage === 'refused'
        ? {
            kind: 'empty',
            empty: {
              title: t('auth.chat.all.refusedTitle'),
              hint: t('auth.chat.all.refusedHint'),
              testID: 'chat-all-state',
            },
          }
        : all.stage !== 'ready'
          ? { kind: 'error', error: troubleOf(all.stage, all.reload, 'chat-all-state') }
          : all.conversations.length === 0
            ? {
                kind: 'empty',
                empty: {
                  title: t('auth.chat.all.none'),
                  hint: t('auth.chat.all.noneHint'),
                  testID: 'chat-all-none',
                },
              }
            : { kind: 'ready', items: shown };
  return (
    <AppShell
      title={t('auth.chat.all.open')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="chat-all-no-avatar" />}
      testID="chat-all"
    >
      <List
        state={list}
        renderRow={(row) =>
          row.kind === 'conversation' ? (
            <ConversationRow row={row.row} onOpen={() => all.open(row.row.id)} />
          ) : row.kind === 'find' ? (
            <FindRow
              find={row.find}
              face={row.find.face}
              note={
                row.find.note === null ? null : { text: row.find.note, deleted: row.find.deleted }
              }
              onOpen={openFind}
            />
          ) : row.kind === 'heading' ? (
            <Text style={styles.heading} accessibilityRole="header">
              {row.text}
            </Text>
          ) : (
            <View style={styles.note} testID="chat-all-note">
              {row.busy === true ? <ActivityIndicator color={color.primary} /> : null}
              <Text style={styles.noteText}>{row.text}</Text>
            </View>
          )
        }
        keyExtractor={(row) => row.key}
        onEndReached={search.more}
        edgeToEdge
        header={
          <View style={styles.search}>
            <SearchField
              value={all.text}
              onChangeText={all.setText}
              placeholder={t('auth.chat.all.search')}
              accessibilityLabel={t('auth.chat.all.search')}
              clearLabel={t('core.action.clearSearch')}
              testID="chat-all-search"
            />
            {all.deletedOffered ? (
              <ChipRow bleed testID="chat-all-filters">
                <ToggleChip
                  label={t('auth.chat.all.deletedOnly')}
                  icon="discard"
                  selected={all.deletedOnly}
                  onToggle={all.toggleDeleted}
                  testID="chat-all-deleted-only"
                />
              </ChipRow>
            ) : null}
          </View>
        }
        testID="chat-all-list"
      />
    </AppShell>
  );
}

const troubleOf = (
  stage: 'offline' | 'failed',
  onRetry: () => void,
  testID: string,
): ErrorStateProps => ({
  title: t(stage === 'offline' ? 'auth.chat.all.offlineTitle' : 'auth.chat.all.failedTitle'),
  hint: t(stage === 'offline' ? 'auth.chat.all.offlineHint' : 'auth.chat.all.failedHint'),
  retryLabel: t('core.action.retry'),
  onRetry,
  offline: stage === 'offline',
  testID,
});

/** Asked, or why nothing came: no connection, not the person's to read, or a failed read. */
function Trouble({
  stage,
  onRetry,
  testID,
}: {
  readonly stage: Exclude<StaffChatOversightStage, 'ready'>;
  readonly onRetry: () => void;
  readonly testID: string;
}): React.JSX.Element {
  if (stage === 'loading') return <LoadingState variant="spinner" testID={testID} />;
  if (stage === 'refused') {
    return (
      <EmptyState
        title={t('auth.chat.all.refusedTitle')}
        hint={t('auth.chat.all.refusedHint')}
        testID={testID}
      />
    );
  }
  return <ErrorState {...troubleOf(stage, onRetry, testID)} />;
}

function ConversationRow({
  row,
  onOpen,
}: {
  readonly row: OverseenRow;
  readonly onOpen: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[row.title, row.meta, row.deleted]
        .filter((part) => part !== null && part !== '')
        .join(', ')}
      onPress={onOpen}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      testID={`chat-all-row-${row.id}`}
    >
      <ChatFaceView face={row.face} />
      <View style={styles.words}>
        <Text style={styles.title}>{row.title}</Text>
        <View style={styles.counts}>
          <Text style={styles.quiet}>{row.meta}</Text>
          {row.deleted === null ? null : (
            <View style={styles.deletedCount} testID="chat-all-row-deleted">
              <Icon name="discard" size={size.iconChip} color={color.danger} />
              <Text style={styles.deletedText}>{row.deleted}</Text>
            </View>
          )}
        </View>
      </View>
    </Pressable>
  );
}

type MessageEntry = Extract<OverseenEntry, { readonly kind: 'message' }>;

function Reading({
  room,
  title,
  state,
  now,
  onBack,
  photos,
  voices,
  videos,
  files,
  cards,
}: {
  readonly room: StaffChatOversightRoom;
  readonly title: string;
  readonly state: ChatState;
  readonly now: number;
  readonly onBack: () => void;
  readonly photos: StaffChatPhotos | undefined;
  readonly voices: ChatVoices | undefined;
  readonly videos: StaffChatVideos | undefined;
  readonly files: StaffChatFiles | undefined;
  readonly cards: StaffChatCards | undefined;
}): React.JSX.Element {
  const names = useMemo(() => namesOf(state), [state]);
  // Newest first: the list is drawn from its end, as a conversation is anywhere in Chat.
  const entries = useMemo(
    () => [...overseenEntries(state, room.conversation, room.messages, names, now)].reverse(),
    [state, room.conversation, room.messages, names, now],
  );
  const [viewing, setViewing] = useState<{
    readonly photos: readonly ChatPhotoItem[];
    readonly index: number;
    readonly from: string;
  } | null>(null);
  const lines = useRef<FlatList<OverseenEntry>>(null);
  // The message it was opened at is brought into view and marked for a moment.
  const [marked, setMarked] = useState<string | null>(null);
  const entriesNow = useRef(entries);
  entriesNow.current = entries;
  const { found } = room;
  useEffect(() => {
    if (found === null) return undefined;
    setMarked(found);
    const shown = setTimeout(() => {
      const index = entriesNow.current.findIndex(
        (entry) => entry.kind === 'message' && entry.line.id === found,
      );
      if (index >= 0) lines.current?.scrollToIndex({ index, viewPosition: 0.5, animated: true });
    }, 50);
    const done = setTimeout(() => setMarked(null), ARRIVED_MS);
    return () => {
      clearTimeout(shown);
      clearTimeout(done);
    };
  }, [found]);
  const loadPhoto = photos?.load;
  const { onLink, sheet: linkSheet } = useChatLinks();
  const openPhoto = useCallback(
    (entry: MessageEntry, index: number) =>
      setViewing({
        photos: entry.line.media,
        index,
        from: names.person(entry.line.authorId) ?? '…',
      }),
    [names],
  );
  const renderEntry = useCallback(
    ({ item, index }: { readonly item: OverseenEntry; readonly index: number }) => {
      const older = entries[index + 1];
      const mark = item.kind === 'message' ? item.mark : undefined;
      return (
        <View>
          <Entry
            entry={item}
            readOnly
            removed={mark?.deleted ?? null}
            apart={
              item.kind === 'message' &&
              older?.kind === 'message' &&
              older.line.authorId !== item.line.authorId
            }
            onPick={nothing}
            onReactions={nothing}
            onAck={nothing}
            onReaders={nothing}
            onTaskDone={nothing}
            me={state.userId}
            onAct={nothing}
            onJump={nothing}
            found={item.kind === 'message' && item.line.id === marked}
            loadPhoto={loadPhoto}
            onOpenPhoto={openPhoto}
            onLink={onLink}
            voices={voices}
            videos={videos}
            files={files}
            cards={cards}
          />
          {mark === undefined || mark.earlier.length === 0 || item.kind !== 'message' ? null : (
            <View
              style={[styles.mark, item.line.mine ? styles.markMine : null]}
              testID={`chat-all-mark-${item.line.id}`}
            >
              {mark.earlier.map((earlier, at) => (
                <View key={at} style={styles.earlier} testID="chat-all-earlier">
                  <View style={styles.markHead}>
                    <Icon name="edit" size={size.iconChip} color={color.textMuted} />
                    <Text style={styles.earlierWhen}>
                      {t('auth.chat.all.editedAt', { when: earlier.when })}
                    </Text>
                  </View>
                  <Text style={styles.earlierText}>{earlier.text}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      );
    },
    [entries, marked, state.userId, loadPhoto, openPhoto, onLink, voices, videos, files, cards],
  );
  return (
    <AppShell
      title={title}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('auth.chat.all.back')}
      syncChip={null}
      avatar={<View testID="chat-all-room-no-avatar" />}
      bottomAction={
        <View style={styles.readOnly} testID="chat-all-read-only">
          <Icon name="reveal" size={size.iconInline} color={color.textMuted} />
          <Text style={styles.readOnlyText}>{t('auth.chat.all.readOnly')}</Text>
        </View>
      }
      overlay={
        viewing !== null && photos !== undefined ? (
          <ChatPhotoViewer
            photos={viewing.photos}
            initialIndex={viewing.index}
            from={viewing.from}
            load={photos.load}
            handoff={files?.handoff}
            onClose={() => setViewing(null)}
          />
        ) : (
          (linkSheet ?? undefined)
        )
      }
      testID="chat-all-room"
    >
      {room.stage !== 'ready' ? (
        <Trouble stage={room.stage} onRetry={room.retry} testID="chat-all-room-state" />
      ) : (
        <View style={styles.bleed}>
          <FlatList
            ref={lines}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              // Not laid out yet: near it first, then at it.
              lines.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
              setTimeout(() => lines.current?.scrollToIndex({ index, viewPosition: 0.5 }), 50);
            }}
            data={entries}
            inverted
            renderItem={renderEntry}
            keyExtractor={entryKey}
            contentContainerStyle={styles.lines}
            onEndReached={room.loadOlder}
            onEndReachedThreshold={0.5}
            ListFooterComponent={
              room.hasOlder ? (
                <View style={styles.top}>
                  {room.loadingOlder ? (
                    <ActivityIndicator color={color.primary} />
                  ) : (
                    <TextButton
                      label={t('auth.chat.older')}
                      icon="history"
                      onPress={room.loadOlder}
                      testID="chat-all-older"
                    />
                  )}
                </View>
              ) : null
            }
            testID="chat-all-lines"
          />
        </View>
      )}
    </AppShell>
  );
}

const entryKey = (entry: OverseenEntry): string => entry.key;

const styles = StyleSheet.create({
  search: { gap: space.md, paddingBottom: space.sm },
  heading: { ...type.caption, fontWeight: '600', color: color.textMuted, paddingTop: space.sm },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.lg,
  },
  noteText: { ...type.body, color: color.textMuted, textAlign: 'center', flexShrink: 1 },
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
  title: { ...type.body, color: color.text },
  counts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.md },
  quiet: { ...type.bodySm, color: color.textMuted },
  deletedCount: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  deletedText: { ...type.bodySm, color: color.danger, fontWeight: '600' },
  // The list reaches the screen's edges, as a conversation does anywhere in Chat.
  bleed: { flex: 1, margin: -space.lg },
  lines: { paddingVertical: space.sm, paddingHorizontal: space.lg, gap: space.xs },
  top: { alignItems: 'center', paddingVertical: space.lg },
  mark: {
    alignSelf: 'flex-start',
    maxWidth: '86%',
    gap: space.xs,
    marginTop: space.xs,
  },
  markMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  // What a message said before: set in under its bubble, outlined and quiet, so it is not taken
  // for a message of its own.
  earlier: {
    marginLeft: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
    backgroundColor: color.surface,
    gap: space.xs / 2,
  },
  markHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  earlierWhen: { flex: 1, ...type.caption, color: color.textMuted, fontWeight: '600' },
  earlierText: { ...type.bodySm, color: color.textMuted },
  readOnly: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
  },
  readOnlyText: { flexShrink: 1, ...type.bodySm, color: color.textMuted },
});
