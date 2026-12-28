// A task for a colleague drafted in Tanya AI (docs/ai.md, "Drafted actions"): the model writes what
// is to be done and names the person as they were named; the server finds that person among those
// who work in the business now. It is sent in Chat, one to one, once the person presses the button.
import type { TenantDb } from '@bolusi/db-server';
import { AI_TASK_TEXT_MAX, storeDayOf, type StaffTaskDraft } from '@bolusi/schemas';

import { chatPeople } from '../chat/service.js';
import { namedSo, ToolRefusal } from './tool-kit.js';

/** The most people named when asking which one is meant. */
const NAMED_MAX = 6;

export async function draftedTask(
  db: TenantDb,
  asked: { readonly who: string; readonly text: string; readonly dueDay?: string | undefined },
  { userId, now }: { readonly userId: string; readonly now: number },
): Promise<StaffTaskDraft> {
  const text = asked.text.trim().slice(0, AI_TASK_TEXT_MAX).trim();
  if (text === '') throw new ToolRefusal('Say what is to be done.');
  if (asked.dueDay !== undefined && asked.dueDay < storeDayOf(now)) {
    throw new ToolRefusal('That day has passed. Ask back by when it is due.');
  }
  const { people, stores } = await chatPeople(db);
  const working = people.filter((one) => one.active);
  const byId = working.find((one) => one.userId === asked.who);
  const found = byId === undefined ? namedSo(working, asked.who) : [byId];
  const placed = found.map((one) => ({
    id: one.userId,
    name: one.name,
    stores: stores.filter((store) => one.storeIds.includes(store.id)).map((store) => store.name),
  }));
  const [person] = placed;
  if (person === undefined) {
    throw new ToolRefusal(
      'Nobody who works here has that name. Say so, and ask for the name of the person.',
    );
  }
  if (placed.length > 1) {
    const said = placed
      .slice(0, NAMED_MAX)
      .map((one) => `${one.name}${one.stores.length === 0 ? '' : ` (${one.stores.join(', ')})`}`);
    throw new ToolRefusal(`That may be any of: ${said.join('; ')}. Ask back which one.`);
  }
  if (person.id === userId) {
    throw new ToolRefusal(
      'That is the person asking. For something to do themselves, use draft_reminder.',
    );
  }
  return {
    kind: 'chat.task',
    assigneeId: person.id,
    assigneeName: person.name,
    ...(person.stores.length === 0 ? {} : { assigneeStore: person.stores.join(', ') }),
    text,
    dueDay: asked.dueDay ?? null,
  };
}

type SentTask = NonNullable<StaffTaskDraft['sent']>;

/**
 * The tasks of these answers that were sent, as they stand in Chat now: a sent one is the person's
 * own message under the answer's id.
 */
export async function sentTasks(
  db: TenantDb,
  userId: string,
  draftIds: readonly string[],
): Promise<ReadonlyMap<string, SentTask>> {
  if (draftIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('chatMessages as m')
    .leftJoin('chatTasks as t', 't.messageId', 'm.id')
    .select(['m.id', 'm.body', 'm.deletedAt', 't.messageId as taskId', 't.dueDay', 't.doneAt'])
    .where('m.id', 'in', [...draftIds])
    .where('m.authorId', '=', userId)
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      {
        text: row.body,
        dueDay: row.dueDay,
        stands:
          row.deletedAt !== null
            ? 'deleted'
            : row.taskId === null
              ? 'message'
              : row.doneAt === null
                ? 'task'
                : 'done',
      },
    ]),
  );
}

/** The draft as it is read later: how what it was sent as stands, and what it corrects does. */
export function taskAsSent(
  draft: StaffTaskDraft,
  draftId: string,
  sent: ReadonlyMap<string, SentTask>,
): StaffTaskDraft {
  const own = sent.get(draftId);
  const earlier = (draft.replaces ?? []).filter((id) =>
    ['task', 'message'].includes(sent.get(id)?.stands ?? ''),
  );
  return {
    ...draft,
    // A deleted message's words stay deleted.
    ...(own === undefined
      ? {}
      : { sent: own.stands === 'deleted' ? { ...own, text: draft.text } : own }),
    ...(earlier.length === 0 ? {} : { earlierSent: earlier }),
  };
}
