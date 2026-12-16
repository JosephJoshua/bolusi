/**
 * The list of a person's conversations (product-scope.md, "Internal chat"): the one written in
 * last on top, each with who it is with, its newest line, when, and how many lines are unread.
 */
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { faceOf, namesOf, titleMatches } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { inboxEntries, tickLabel, type ChatInboxEntry } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  CountBadge,
  List,
  SearchField,
  Text,
  ValueText,
  color,
  space,
  touch,
  type,
  type ListState,
} from '@bolusi/ui';
import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ChatFaceView, TickIcon } from './parts.js';

/** From this many conversations on, the list can be searched by name. */
const SEARCH_FROM = 8;

export interface ChatInboxProps {
  readonly state: ChatState;
  readonly now: number;
  readonly offline: boolean;
  /** Messages written here that the server does not have yet. */
  readonly waiting: number;
  readonly syncChip: ReactNode;
  readonly avatar: ReactNode;
  readonly onOpen: (conversationId: string) => void;
  readonly onNew: () => void;
}

export function ChatInbox({
  state,
  now,
  offline,
  waiting,
  syncChip,
  avatar,
  onOpen,
  onNew,
}: ChatInboxProps): React.JSX.Element {
  const [query, setQuery] = useState('');
  const names = useMemo(() => namesOf(state), [state]);
  const entries = useMemo(() => inboxEntries(state, names, now), [state, names, now]);
  const conversations = useMemo(() => conversationsOf(state), [state]);
  const shown = useMemo(
    () => (query.trim() === '' ? entries : entries.filter((e) => titleMatches(e.title, query))),
    [entries, query],
  );
  // Nothing from the server yet: with no connection the list cannot be known to be empty.
  const unknown = state.cursor === 0 && entries.length === 0;
  const list: ListState<ChatInboxEntry> = unknown
    ? offline
      ? { kind: 'empty', empty: { title: t('auth.chat.needsInternet') } }
      : { kind: 'loading' }
    : shown.length === 0
      ? {
          kind: 'empty',
          empty:
            entries.length === 0
              ? { title: t('auth.chat.empty.title'), hint: t('auth.chat.empty.body') }
              : { title: t('auth.chat.pick.empty') },
        }
      : { kind: 'ready', items: shown };

  const renderRow = useCallback(
    (entry: ChatInboxEntry) => {
      const conversation = conversations.get(entry.id);
      return (
        <InboxRow
          entry={entry}
          face={
            conversation === undefined
              ? { kind: 'store' as const }
              : faceOf(conversation, state.userId, entry.title)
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
      bottomAction={
        <Button label={t('auth.chat.new')} onPress={onNew} disabled={unknown} testID="chat-new" />
      }
      testID="chat-inbox"
    >
      <List
        state={list}
        renderRow={renderRow}
        keyExtractor={keyOf}
        edgeToEdge
        header={
          entries.length >= SEARCH_FROM ? (
            <View style={styles.search}>
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder={t('auth.chat.search')}
                accessibilityLabel={t('auth.chat.search')}
                clearLabel={t('core.action.clearSearch')}
                testID="chat-search"
              />
            </View>
          ) : null
        }
        testID="chat-list"
      />
    </AppShell>
  );
}

const keyOf = (entry: ChatInboxEntry): string => entry.id;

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
  search: { paddingBottom: space.sm },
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
  previewText: { flex: 1, ...type.bodySm, color: color.textMuted },
  previewQuiet: { fontStyle: 'italic' },
  previewUnread: { color: color.text },
  previewRefused: { color: color.danger },
});
