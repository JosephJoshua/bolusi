// A task for a colleague Tanya AI filled in (docs/ai.md, "Tasks"), as its card shows it: still to
// send, or what became of the message it is in Chat. NODE-SAFE.
import { t } from '@bolusi/i18n';
import {
  directConversationId,
  storeDayOf,
  type ChatTask,
  type StaffTaskDraft,
} from '@bolusi/schemas';

import type { ChatState } from '../chat/state.js';
import { taskDue, taskWithWaiting } from '../chat/tasks.js';

/** A message of the person's this device knows: held, on their list of tasks, or waiting to go. */
interface SentMessage {
  /** Its words, where the whole of them is known here. */
  readonly text: string | null;
  readonly task: ChatTask | null;
  readonly stands: 'sent' | 'waiting' | 'refused';
}

function sentMessage(state: ChatState, messageId: string): SentMessage | null {
  const pending = state.outbox.find(
    ({ change }) => change.type === 'message.send' && change.messageId === messageId,
  );
  const entry = state.tasks.find((one) => one.messageId === messageId);
  const held = [...state.messages.values()].flat().find((one) => one.id === messageId);
  const text =
    held !== undefined && held.deletedAt === null
      ? held.body
      : pending?.change.type === 'message.send'
        ? pending.change.body
        : null;
  if (pending === undefined && entry === undefined && held === undefined) return null;
  return {
    text,
    task: taskWithWaiting(state, messageId, entry ?? held?.task ?? null),
    stands: pending === undefined ? 'sent' : pending.refused === null ? 'waiting' : 'refused',
  };
}

export interface TaskCard {
  /** "Tugas · belum dikirim". */
  readonly title: string;
  readonly name: string;
  readonly text: string;
  readonly dueDay: string | null;
  /** "Paling lambat besok"; "Tanpa batas waktu". */
  readonly due: string;
  /** Where they work. */
  readonly place: string | undefined;
  /** Nothing is left to send: what became of it, and the message it is about. */
  readonly outcome: {
    readonly said: string;
    readonly tone: 'success' | 'warning' | 'attention' | 'muted';
    readonly messageId: string | null;
  } | null;
}

/** "Paling lambat besok", or that no day was said. */
export const taskDueLine = (dueDay: string | null, now: number): string =>
  dueDay === null
    ? t('auth.chat.task.noDay')
    : t('auth.chat.task.due', { day: taskDue(dueDay, now).text });

/** Whether a day to be done by is one that can still be met. */
export const taskDayStands = (dueDay: string | null, now: number): boolean =>
  dueDay === null || dueDay >= storeDayOf(now);

/** The one-to-one chat the task goes to. */
export const taskChat = (draft: StaffTaskDraft, me: string): string =>
  directConversationId(me, draft.assigneeId);

/** `messageId`: the message it is sent as, the answer's own id. */
export function taskCard(
  draft: StaffTaskDraft,
  { messageId, corrected }: { readonly messageId: string | null; readonly corrected: boolean },
  state: ChatState,
  now: number,
): TaskCard {
  const own = messageId === null ? null : sentMessage(state, messageId);
  const outcome = ((): TaskCard['outcome'] => {
    if (own !== null || draft.sent === true) {
      const [said, tone] =
        own?.stands === 'refused'
          ? (['refused', 'attention'] as const)
          : own?.stands === 'waiting'
            ? (['waiting', 'warning'] as const)
            : own !== null && own.task !== null && own.task.doneAt !== null
              ? (['done', 'success'] as const)
              : (['sent', 'success'] as const);
      return { said: t(`auth.assistant.task.${said}`), tone, messageId };
    }
    if (corrected) {
      return { said: t('auth.assistant.task.corrected'), tone: 'muted', messageId: null };
    }
    const earlier =
      draft.earlierSent ?? draft.replaces?.find((id) => sentMessage(state, id) !== null);
    return earlier === undefined
      ? null
      : { said: t('auth.assistant.task.earlier'), tone: 'attention', messageId: earlier };
  })();
  const dueDay = own?.task?.dueDay ?? draft.dueDay;
  return {
    title: t(outcome === null ? 'auth.assistant.task.unsent' : 'auth.assistant.task.one'),
    name: draft.assigneeName,
    text: own?.text ?? draft.text,
    dueDay,
    due: taskDueLine(dueDay, now),
    place: draft.assigneeStore,
    outcome,
  };
}
