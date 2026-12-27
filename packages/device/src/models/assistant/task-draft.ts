// A task for a colleague Tanya AI filled in (docs/ai.md, "Tasks"), as its card shows it: still to
// send, or what became of the message it is in Chat. NODE-SAFE.
import { t } from '@bolusi/i18n';
import { draftEndSaid, type DraftEnd } from '@bolusi/modules/screen-kit';
import {
  directConversationId,
  storeDayOf,
  type ChatTask,
  type StaffTaskDraft,
} from '@bolusi/schemas';

import type { ChatState } from '../chat/state.js';
import { taskDue, taskDueChoice, taskWithWaiting } from '../chat/tasks.js';

/** A message of the person's this device knows: held, on their list of tasks, or waiting to go. */
interface SentMessage {
  /** Its words, where the whole of them is known here. */
  readonly text: string | null;
  readonly task: ChatTask | null;
  readonly stands: 'sent' | 'waiting' | 'refused' | 'deleted';
}

function sentMessage(state: ChatState, messageId: string): SentMessage | null {
  const pending = state.outbox.find(
    ({ change }) => change.type === 'message.send' && change.messageId === messageId,
  );
  const entry = state.tasks.find((one) => one.messageId === messageId);
  const held = [...state.messages.values()].flat().find((one) => one.id === messageId);
  if (pending === undefined && entry === undefined && held === undefined) return null;
  const deleted =
    (held !== undefined && held.deletedAt !== null) ||
    state.outbox.some(
      ({ change, refused }) =>
        refused === null && change.type === 'message.delete' && change.messageId === messageId,
    );
  const text =
    held !== undefined && held.deletedAt === null
      ? held.body
      : pending?.change.type === 'message.send'
        ? pending.change.body
        : null;
  return {
    text,
    task: taskWithWaiting(state, messageId, entry ?? held?.task ?? null),
    stands: deleted
      ? 'deleted'
      : pending === undefined
        ? 'sent'
        : pending.refused === null
          ? 'waiting'
          : 'refused',
  };
}

/** What is said of a message by how it stands. */
const SAID = {
  waiting: { key: 'waiting', tone: 'warning' },
  refused: { key: 'refused', tone: 'attention' },
  task: { key: 'sent', tone: 'success' },
  done: { key: 'done', tone: 'success' },
  message: { key: 'plain', tone: 'success' },
  deleted: { key: 'deleted', tone: 'muted' },
} as const;

export interface TaskCard {
  /** "Tugas · belum dikirim". */
  readonly title: string;
  readonly name: string;
  /** "Untuk Ani". */
  readonly to: string;
  readonly text: string;
  readonly dueDay: string | null;
  /** "Paling lambat besok"; "Tanpa batas waktu". */
  readonly due: string;
  /** Where they work. */
  readonly place: string | null;
  /** Nothing is left to send: what became of it, and the message it is about. */
  readonly outcome: {
    readonly said: string;
    readonly tone: 'success' | 'warning' | 'attention' | 'muted';
    readonly messageId: string | null;
  } | null;
  /** The messages of the tasks it corrects that are still open: they go when this one is sent. */
  readonly takesOver: readonly string[];
  /** The person no longer works here: nothing is sent to them. */
  readonly gone: boolean;
}

/** "Paling lambat besok", or that no day was said. */
export const taskDueLine = (dueDay: string | null, now: number): string =>
  dueDay === null
    ? t('auth.chat.task.noDay')
    : t('auth.chat.task.due', { day: taskDue(dueDay, now).text });

/**
 * The days its card offers, in few words so several stand on one row: the soonest first and "Tanpa
 * batas" last. The card says the date of the one chosen under them.
 */
export function taskDueOptions<K extends string>(
  dues: readonly { readonly key: K; readonly day: string | null }[],
  now: number,
): { readonly value: K; readonly label: string }[] {
  const said = ({ key, day }: { readonly key: K; readonly day: string | null }): string =>
    day === null
      ? t('auth.assistant.task.noDay')
      : key === 'in3'
        ? t('auth.chat.task.in3')
        : key === 'in7'
          ? t('auth.chat.task.in7')
          : taskDueChoice({ key, day }, now);
  return [...dues.filter(({ day }) => day !== null), ...dues.filter(({ day }) => day === null)].map(
    (one) => ({ value: one.key, label: said(one) }),
  );
}

/** Whether a day to be done by is one that can still be met. */
export const taskDayStands = (dueDay: string | null, now: number): boolean =>
  dueDay === null || dueDay >= storeDayOf(now);

/** The one-to-one chat the task goes to. */
export const taskChat = (draft: StaffTaskDraft, me: string): string =>
  directConversationId(me, draft.assigneeId);

/** `messageId`: the message it is sent as, the answer's own id. */
export function taskCard(
  draft: StaffTaskDraft,
  {
    messageId,
    corrected,
  }: { readonly messageId: string | null; readonly corrected: DraftEnd | undefined },
  state: ChatState,
  now: number,
): TaskCard {
  const own = messageId === null ? null : sentMessage(state, messageId);
  const stands =
    own === null
      ? draft.sent?.stands
      : own.stands !== 'sent'
        ? own.stands
        : own.task === null
          ? 'message'
          : own.task.doneAt === null
            ? 'task'
            : 'done';
  const outcome: TaskCard['outcome'] =
    stands !== undefined
      ? {
          said: t(`auth.assistant.task.${SAID[stands].key}`),
          tone: SAID[stands].tone,
          messageId: stands === 'deleted' ? null : messageId,
        }
      : corrected !== undefined
        ? {
            said: draftEndSaid(corrected, t('auth.assistant.task.corrected')),
            tone: 'muted',
            messageId: null,
          }
        : null;
  // What this device knows of an earlier one is newer than what the server said on reading.
  const takesOver = (draft.replaces ?? []).filter((id) => {
    const earlier = sentMessage(state, id);
    return earlier === null
      ? draft.earlierSent?.includes(id) === true
      : (earlier.stands === 'sent' || earlier.stands === 'waiting') &&
          (earlier.task === null || earlier.task.doneAt === null);
  });
  const { dueDay } = own?.task ?? draft.sent ?? draft;
  return {
    title: t(outcome === null ? 'auth.assistant.task.unsent' : 'auth.assistant.task.one'),
    name: draft.assigneeName,
    to: t('auth.chat.task.to', { name: draft.assigneeName }),
    text: own?.text ?? draft.sent?.text ?? draft.text,
    dueDay,
    due: taskDueLine(dueDay, now),
    place: draft.assigneeStore ?? null,
    outcome,
    takesOver,
    gone: state.people.get(draft.assigneeId)?.active === false,
  };
}
