// A task for a colleague Tanya AI filled in, checked and sent to their chat (PC).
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
import { DraftCard } from '@bolusi/modules/screen-kit/desktop/draft-card';
import { AI_TASK_TEXT_MAX, type StaffTaskDraft } from '@bolusi/schemas';
import { Segmented, TextArea } from '@bolusi/ui-web';
import { Send } from 'lucide-react';

const TEST_ID = 'desktop.assistant.task';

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
              icon: Send,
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
                testId: `${TEST_ID}.edit`,
              },
            ]
          : []
      }
      outcome={
        outcome === null
          ? undefined
          : {
              said: outcome.said,
              tone: outcome.tone,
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
      testId={TEST_ID}
    >
      {editing ? (
        <div className="flex flex-col gap-4">
          <TextArea
            label={t('auth.assistant.task.words')}
            value={form.text}
            onChange={(event) => form.setText(event.target.value)}
            maxLength={AI_TASK_TEXT_MAX}
            rows={2}
            data-testid={`${TEST_ID}.text`}
          />
          <section className="flex flex-col gap-2">
            <h3 className="text-small font-bold text-text-muted">{t('auth.chat.task.when')}</h3>
            <Segmented
              options={taskDueOptions(form.dues, now)}
              value={form.due}
              onChange={form.setDue}
              label={t('auth.chat.task.when')}
              testId={`${TEST_ID}.due`}
            />
            <p className="text-body text-text">{taskDueLine(form.dueDay, now)}</p>
          </section>
        </div>
      ) : (
        <p className="whitespace-pre-line rounded-md bg-surface-alt px-3 py-2 text-body text-text">
          {unsent ? form.text : card.text}
        </p>
      )}
    </DraftCard>
  );
}
