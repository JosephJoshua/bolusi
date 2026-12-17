/**
 * The person's tasks from chat (product-scope.md, "Internal chat"): what is theirs to do, what
 * they asked of others, and what was finished lately. A task is a message someone made into one,
 * so a row opens its message; the round mark finishes it or takes that back.
 */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { namesOf } from '@bolusi/device/models/chat/rules';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { taskList, type ChatTaskRow } from '@bolusi/device/models/chat/tasks';
import { conversationsOf } from '@bolusi/device/models/chat/view';
import { conversationTitle } from '@bolusi/device/models/chat/words';
import { t } from '@bolusi/i18n';
import {
  AppShell,
  EmptyState,
  Icon,
  Rows,
  Text,
  ValueText,
  color,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export interface ChatTasksProps {
  readonly controller: ChatController;
  readonly state: ChatState;
  readonly now: number;
  readonly onBack: () => void;
  /** Opens the message a task was made from. */
  readonly onOpen: (conversationId: string, messageId: string) => void;
}

export function ChatTasks({
  controller,
  state,
  now,
  onBack,
  onOpen,
}: ChatTasksProps): React.JSX.Element {
  const list = useMemo(() => {
    const names = namesOf(state);
    const conversations = conversationsOf(state);
    return taskList(
      state,
      {
        person: names.person,
        conversation: (id) => {
          const conversation = conversations.get(id);
          return conversation === undefined
            ? null
            : conversationTitle(conversation, state.userId, names);
        },
      },
      now,
    );
  }, [state, now]);
  const none = list.mine.length + list.asked.length + list.done.length === 0;
  const section = (title: string, rows: readonly ChatTaskRow[], testID: string) =>
    rows.length === 0 ? null : (
      <View testID={testID}>
        <Text style={styles.heading} accessibilityRole="header">
          {`${title} (${String(rows.length)})`}
        </Text>
        <Rows>
          {rows.map((row) => (
            <TaskRow
              key={row.messageId}
              row={row}
              onOpen={onOpen}
              onDone={(done) => controller.doneTask(row.messageId, done)}
            />
          ))}
        </Rows>
      </View>
    );
  return (
    <AppShell
      title={t('auth.chat.task.title')}
      titleVariant="detail"
      onBack={onBack}
      backLabel={t('core.action.back')}
      syncChip={null}
      avatar={<View testID="chat-tasks-no-avatar" />}
      scrollable
      testID="chat-tasks"
    >
      {none ? (
        <EmptyState
          title={t('auth.chat.task.none')}
          hint={t('auth.chat.task.noneHint')}
          testID="chat-tasks-none"
        />
      ) : (
        <View style={styles.page}>
          {section(t('auth.chat.task.mine'), list.mine, 'chat-tasks-mine')}
          {section(t('auth.chat.task.asked'), list.asked, 'chat-tasks-asked')}
          {section(t('auth.chat.task.finished'), list.done, 'chat-tasks-done')}
        </View>
      )}
    </AppShell>
  );
}

/** The round mark's glyph: large enough to read as the thing to press. */
const TASK_MARK = 28;

function TaskRow({
  row,
  onOpen,
  onDone,
}: {
  readonly row: ChatTaskRow;
  readonly onOpen: (conversationId: string, messageId: string) => void;
  readonly onDone: (done: boolean) => void;
}): React.JSX.Element {
  const marks = row.done ? row.steps.includes('reopen') : row.steps.includes('done');
  const mark = (
    <Icon
      name={row.done ? 'success' : 'todo'}
      size={TASK_MARK}
      color={row.done ? color.success : marks ? color.primary : color.textMuted}
    />
  );
  return (
    <View style={styles.row} testID={`chat-task-row-${row.messageId}`}>
      {marks ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(row.done ? 'auth.chat.task.reopen' : 'auth.chat.task.markDone')}
          onPress={() => onDone(!row.done)}
          style={({ pressed }) => [styles.mark, pressed ? styles.pressed : null]}
          testID="chat-task-mark"
        >
          {mark}
        </Pressable>
      ) : (
        <View style={styles.mark}>{mark}</View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[row.text, row.who, row.due, t('auth.chat.task.open')]
          .filter((part) => part !== null && part !== '')
          .join(', ')}
        onPress={() => onOpen(row.conversationId, row.messageId)}
        style={({ pressed }) => [styles.words, pressed ? styles.pressed : null]}
        testID="chat-task-open"
      >
        <ValueText lines={3} style={[styles.text, row.done ? styles.textDone : null]}>
          {row.text}
        </ValueText>
        {row.who === '' ? null : <Text style={styles.quiet}>{row.who}</Text>}
        {row.due === null || row.done ? null : (
          <Text style={[styles.quiet, row.late ? styles.late : null]}>{row.due}</Text>
        )}
      </Pressable>
      <Icon name="chevron" size={size.iconInline} color={color.textMuted} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: space.lg },
  heading: {
    ...type.caption,
    fontWeight: '600',
    color: color.textMuted,
    paddingBottom: space.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  mark: {
    width: touch.min,
    minHeight: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -space.sm,
  },
  words: { flex: 1, minHeight: touch.min, justifyContent: 'center', paddingVertical: space.sm },
  text: { ...type.body, color: color.text },
  textDone: { color: color.textMuted },
  quiet: { ...type.caption, color: color.textMuted },
  late: { color: color.danger, fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
