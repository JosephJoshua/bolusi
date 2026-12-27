/** A task for a colleague Tanya AI filled in, checked and sent to their chat (phone). */
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import {
  taskCard,
  taskChat,
  taskDayStands,
  taskDueLine,
  taskDueOptions,
} from '@bolusi/device/models/assistant/task-draft';
import { t } from '@bolusi/i18n';
import { useStaffChat, useStaffTaskDraft, type DraftEnd } from '@bolusi/modules/screen-kit';
import { DraftCard } from '@bolusi/modules/screen-kit/screens/draft-card';
import { AI_TASK_TEXT_MAX, type StaffTaskDraft } from '@bolusi/schemas';
import { color, radius, SegmentedControl, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

const TEST_ID = 'assistant-task-card';

export function TaskDraftCard({
  draft,
  turnId,
  corrected,
  chat,
  onOpenChat,
}: {
  readonly draft: StaffTaskDraft;
  readonly turnId: string | null;
  readonly corrected: DraftEnd | undefined;
  readonly chat: ChatController;
  readonly onOpenChat: (at: {
    readonly conversationId: string;
    readonly messageId: string;
  }) => void;
}): React.JSX.Element {
  const now = Date.now();
  const state = useStaffChat(chat);
  const form = useStaffTaskDraft(draft, turnId, chat, now);
  const card = taskCard(draft, { messageId: form.sentId, corrected }, state, now);
  const { outcome } = card;
  const about = outcome?.messageId ?? null;
  const unsent = outcome === null;
  const editing = unsent && form.editing;
  const late = unsent && !taskDayStands(form.dueDay, now);
  return (
    <DraftCard
      title={card.title}
      headline={card.to}
      lines={[
        ...(card.place === null ? [] : [{ said: card.place, tone: 'muted' as const }]),
        ...(editing ? [] : [unsent ? taskDueLine(form.dueDay, now) : card.due]),
      ]}
      warning={
        unsent && !card.gone && card.takesOver.length > 0
          ? t('auth.assistant.task.takesOver')
          : null
      }
      hint={
        card.gone
          ? t('auth.assistant.task.gone', { name: card.name })
          : late
            ? t('auth.assistant.task.past')
            : null
      }
      hintWarns
      primary={
        unsent
          ? {
              label: t('auth.assistant.task.send'),
              onPress: () => form.send(card.takesOver),
              disabled: card.gone || late || !form.worded,
            }
          : undefined
      }
      secondary={
        unsent
          ? [
              {
                label: t(editing ? 'auth.assistant.task.cancelEdit' : 'auth.assistant.task.edit'),
                onPress: form.turn,
                testID: `${TEST_ID}.edit`,
              },
            ]
          : []
      }
      outcome={
        outcome === null
          ? undefined
          : {
              said: outcome.said,
              tone: outcome.tone === 'attention' ? 'warning' : outcome.tone,
              open:
                about === null
                  ? undefined
                  : {
                      label: t('auth.assistant.task.open'),
                      onPress: () =>
                        onOpenChat({
                          conversationId: taskChat(draft, state.userId),
                          messageId: about,
                        }),
                    },
            }
      }
      testID={TEST_ID}
    >
      {editing ? (
        <View style={styles.fields}>
          <TextInput
            label={t('auth.assistant.task.words')}
            value={form.text}
            onChangeText={form.setText}
            multiline
            maxLength={AI_TASK_TEXT_MAX}
            testID={`${TEST_ID}.text`}
          />
          <View style={styles.when}>
            <Text style={styles.ask} accessibilityRole="header">
              {t('auth.chat.task.when')}
            </Text>
            <SegmentedControl
              options={taskDueOptions(form.dues, now)}
              value={form.due}
              onChange={form.setDue}
              testID={`${TEST_ID}.due`}
            />
            <Text style={styles.day}>{taskDueLine(form.dueDay, now)}</Text>
          </View>
        </View>
      ) : (
        <View style={styles.quote}>
          <Text style={styles.words}>{unsent ? form.text : card.text}</Text>
        </View>
      )}
    </DraftCard>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.md },
  when: { gap: space.sm },
  day: { ...type.bodySm, color: color.text },
  ask: { ...type.bodySm, color: color.textMuted, fontWeight: '700' },
  // The words as the colleague will read them, set apart from what the card says about them.
  quote: { padding: space.md, borderRadius: radius.md, backgroundColor: color.surfaceAlt },
  words: { ...type.bodySm, color: color.text },
});
