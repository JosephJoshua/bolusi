// Tasks made from chat messages (product-scope.md, "Internal chat"), as the device shows them: a
// message's task with what the person did to it that still waits, what they may do with it now,
// and their own list ("Tugas"): what is theirs to do, what they asked of others, what is finished.
import { formatDay, formatDayInText, t } from '@bolusi/i18n';
import {
  chatTaskStage,
  chatTaskSteps,
  STORE_UTC_OFFSET_MS,
  storeDayOf,
  type ChatTask,
  type ChatTaskEntry,
  type ChatTaskStep,
} from '@bolusi/schemas';

import type { ChatState } from './state.js';
import { drawnText } from './text.js';

/**
 * A message's task with the person's own waiting steps laid over what the server last said, in
 * the order they took them. `at` stands for the moment a waiting "Selesai" was pressed.
 */
export function taskWithWaiting(
  state: ChatState,
  messageId: string,
  held: ChatTask | null,
  at = 0,
): ChatTask | null {
  let task = held;
  for (const { change, refused } of state.outbox) {
    if (refused !== null) continue;
    if (change.type === 'task.set' && change.messageId === messageId) {
      task = {
        assigneeId: change.assigneeId,
        createdBy: task?.createdBy ?? state.userId,
        dueDay: change.dueDay,
        doneAt: task?.doneAt ?? null,
      };
    } else if (change.type === 'task.done' && change.messageId === messageId && task !== null) {
      task = { ...task, doneAt: change.done ? (task.doneAt ?? at) : null };
    } else if (change.type === 'task.remove' && change.messageId === messageId) {
      task = null;
    }
  }
  return task;
}

/** What the person may do with a message's task now (schemas chat-machine.ts). */
export function taskSteps(task: ChatTask | null, me: string): readonly ChatTaskStep[] {
  return chatTaskSteps(chatTaskStage(task), {
    creator: task?.createdBy === me,
    assignee: task?.assigneeId === me,
  });
}

/** The middle of a store day, as a moment. */
function dayAt(day: string): number {
  return Date.parse(`${day}T12:00:00.000Z`) - STORE_UTC_OFFSET_MS;
}

/** When a task is due, as a day inside a sentence ("hari ini", "besok", "19 Des"), and whether it passed. */
export function taskDue(dueDay: string, now: number): { text: string; late: boolean } {
  return { text: formatDayInText(dayAt(dueDay), now), late: dueDay < storeDayOf(now) };
}

/** A task under a message: whose it is, when it is due and whether it is done, in words. */
export interface ChatTaskMark {
  /** "Tugas untuk Ani", "Tugas Anda". */
  readonly title: string;
  /** "Paling lambat besok", or "Terlambat, seharusnya kemarin" once late; null with no day. */
  readonly due: string | null;
  /** Open and past its day. */
  readonly late: boolean;
  readonly done: boolean;
  readonly steps: readonly ChatTaskStep[];
  /**
   * The task is the person's own to finish: its message then carries the button. Its maker
   * finishes someone else's from the menu or the list instead.
   */
  readonly finishes: boolean;
}

export function taskMark(
  task: ChatTask,
  me: string,
  person: (userId: string) => string | null,
  now: number,
): ChatTaskMark {
  const due = task.dueDay === null ? null : taskDue(task.dueDay, now);
  const done = task.doneAt !== null;
  const late = !done && due !== null && due.late;
  const steps = taskSteps(task, me);
  return {
    title:
      task.assigneeId === me
        ? t('auth.chat.task.yours')
        : t('auth.chat.task.for', { name: person(task.assigneeId) ?? '…' }),
    due:
      due === null
        ? null
        : t(late ? 'auth.chat.task.overdue' : 'auth.chat.task.due', { day: due.text }),
    late,
    done,
    steps,
    finishes: task.assigneeId === me && steps.includes('done'),
  };
}

/** One task on the person's list. */
export interface ChatTaskRow {
  readonly messageId: string;
  readonly conversationId: string;
  /** The message's words; "Pesan tanpa tulisan" where it has none. */
  readonly text: string;
  /** "Dari Joseph" on one's own, "Untuk Ani" on one asked of someone, with the chat's name. */
  readonly who: string;
  readonly due: string | null;
  readonly late: boolean;
  readonly done: boolean;
  readonly steps: readonly ChatTaskStep[];
}

export interface ChatTaskList {
  /** The person's own, still open: the soonest due first, then the newest. */
  readonly mine: readonly ChatTaskRow[];
  /** Asked of someone else, still open. */
  readonly asked: readonly ChatTaskRow[];
  /** Finished lately, the last finished first. */
  readonly done: readonly ChatTaskRow[];
}

/** The person's tasks, with what they did that still waits. */
export function taskList(
  state: ChatState,
  names: {
    readonly person: (userId: string) => string | null;
    readonly conversation: (conversationId: string) => string | null;
  },
  now: number,
): ChatTaskList {
  const entries = new Map<string, ChatTaskEntry>(
    state.tasks.map((entry) => [entry.messageId, entry]),
  );
  // A task the person just made is not on the server's list yet: its message is held here.
  for (const { change, refused } of state.outbox) {
    if (refused !== null || change.type !== 'task.set' || entries.has(change.messageId)) continue;
    for (const [conversationId, messages] of state.messages) {
      const message = messages.find((one) => one.id === change.messageId);
      if (message === undefined) continue;
      entries.set(message.id, {
        messageId: message.id,
        conversationId,
        text: message.body,
        createdAt: now,
        assigneeId: change.assigneeId,
        createdBy: state.userId,
        dueDay: change.dueDay,
        doneAt: null,
      });
      break;
    }
  }
  const me = state.userId;
  const mine: { readonly row: ChatTaskRow; readonly entry: ChatTaskEntry }[] = [];
  const asked: typeof mine = [];
  const done: typeof mine = [];
  for (const entry of entries.values()) {
    const task = taskWithWaiting(state, entry.messageId, entry, now);
    if (task === null || (task.assigneeId !== me && task.createdBy !== me)) continue;
    const mark = taskMark(task, me, names.person, now);
    // A one-to-one chat is named after the other person, whom the row already names.
    const place =
      state.conversations.get(entry.conversationId)?.kind === 'direct'
        ? null
        : names.conversation(entry.conversationId);
    const person =
      task.assigneeId === me
        ? task.createdBy === me
          ? null
          : t('auth.chat.task.from', { name: names.person(task.createdBy) ?? '…' })
        : t('auth.chat.task.to', { name: names.person(task.assigneeId) ?? '…' });
    const row: ChatTaskRow = {
      messageId: entry.messageId,
      conversationId: entry.conversationId,
      text: entry.text.trim() === '' ? t('auth.chat.task.wordless') : drawnText(entry.text.trim()),
      who: [person, place].filter((part): part is string => part !== null).join(' ·\u00a0'),
      due: mark.due,
      late: mark.late,
      done: mark.done,
      steps: mark.steps,
    };
    (row.done ? done : task.assigneeId === me ? mine : asked).push({
      row,
      entry: { ...entry, ...task },
    });
  }
  const open = (a: (typeof mine)[number], b: (typeof mine)[number]): number =>
    (a.entry.dueDay ?? '9').localeCompare(b.entry.dueDay ?? '9') ||
    b.entry.createdAt - a.entry.createdAt ||
    a.entry.messageId.localeCompare(b.entry.messageId);
  const strip = (rows: typeof mine): ChatTaskRow[] => rows.map(({ row }) => row);
  return {
    mine: strip(mine.sort(open)),
    asked: strip(asked.sort(open)),
    done: strip(
      done.sort(
        (a, b) =>
          (b.entry.doneAt ?? 0) - (a.entry.doneAt ?? 0) ||
          a.entry.messageId.localeCompare(b.entry.messageId),
      ),
    ),
  };
}

/** How many tasks are the person's own and still open, for the mark on the "Tugas" button. */
export function openTaskCount(state: ChatState): number {
  let count = 0;
  const seen = new Set<string>();
  for (const entry of state.tasks) {
    seen.add(entry.messageId);
    const task = taskWithWaiting(state, entry.messageId, entry);
    if (task !== null && task.assigneeId === state.userId && task.doneAt === null) count += 1;
  }
  for (const { change, refused } of state.outbox) {
    if (refused !== null || change.type !== 'task.set' || seen.has(change.messageId)) continue;
    seen.add(change.messageId);
    const task = taskWithWaiting(state, change.messageId, null);
    if (task !== null && task.assigneeId === state.userId && task.doneAt === null) count += 1;
  }
  return count;
}

/** What the menu of a message offers about its task, in order. */
export const CHAT_TASK_ACTIONS = ['done', 'reopen', 'make', 'change', 'remove'] as const;
export type ChatTaskAction = (typeof CHAT_TASK_ACTIONS)[number];

/** What the person may do about a message's task now. A waiting or deleted message offers none. */
export function taskActions(
  line: {
    readonly seq: number | null;
    readonly deleted: boolean;
    readonly event: unknown;
    readonly task: ChatTask | null;
  },
  me: string,
): readonly ChatTaskAction[] {
  if (line.seq === null || line.deleted || line.event !== null) return [];
  const steps = taskSteps(line.task, me);
  return CHAT_TASK_ACTIONS.filter((action) =>
    action === 'make'
      ? line.task === null && steps.includes('set')
      : action === 'change'
        ? line.task !== null && steps.includes('set')
        : steps.includes(action),
  );
}

export function taskActionLabel(action: ChatTaskAction): string {
  return t(
    (
      {
        make: 'auth.chat.task.make',
        change: 'auth.chat.task.change',
        done: 'auth.chat.task.markDone',
        reopen: 'auth.chat.task.reopen',
        remove: 'auth.chat.task.remove',
      } as const
    )[action],
  );
}

/** A due day as the form offers it: "Tanpa batas waktu", "Besok", "3 hari lagi (20 Des)". */
export function taskDueChoice(
  choice: { readonly key: string; readonly day: string | null },
  now: number,
): string {
  if (choice.day === null) return t('auth.chat.task.noDay');
  const day = formatDay(dayAt(choice.day), now);
  if (choice.key === 'in3') return `${t('auth.chat.task.in3')} (${day})`;
  if (choice.key === 'in7') return `${t('auth.chat.task.in7')} (${day})`;
  return day;
}
