// How a task Tanya AI filled in stands on its card, from what this device knows of its message.
import { directConversationId, storeDayOf, type StaffTaskDraft } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { emptyChatState, withChange, type ChatState } from '../chat/state.js';
import { taskCard, taskChat, taskDayStands } from './task-draft.js';

const id = (n: number): string => `018f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const NOW = Date.UTC(2026, 10, 30, 1);
const [ME, ANI, TURN, EARLIER] = [id(1), id(2), id(11), id(12)];
const draft: StaffTaskDraft = {
  kind: 'chat.task',
  assigneeId: ANI,
  assigneeName: 'Ani',
  text: 'Tolong hitung stok LCD.',
  dueDay: '2026-12-01',
};
const at = { messageId: TURN, corrected: undefined };

const sent = (messageId: string, body = draft.text): ChatState =>
  withChange(
    withChange(emptyChatState(ME), {
      type: 'message.send',
      changeId: id(21),
      messageId,
      conversationId: directConversationId(ME, ANI),
      body,
      media: [],
      card: null,
      location: null,
      replyTo: null,
      mentions: [],
      announcement: false,
      forwardOf: null,
      sentAt: NOW,
    }),
    { type: 'task.set', changeId: id(22), messageId, assigneeId: ANI, dueDay: '2026-12-02' },
  );

test('a task not sent yet has nothing said of it; sent, it shows what went', () => {
  expect(taskCard(draft, at, emptyChatState(ME), NOW).outcome).toBeNull();
  const card = taskCard(draft, at, sent(TURN, 'Hitung baterai.'), NOW);
  expect(card).toMatchObject({
    text: 'Hitung baterai.',
    dueDay: '2026-12-02',
    outcome: { tone: 'warning', messageId: TURN },
  });
});

test('refused by the server it says so; done by the colleague it says that', () => {
  const waiting = sent(TURN);
  const refused: ChatState = {
    ...waiting,
    outbox: waiting.outbox.map((one) => ({ ...one, refused: 'unknownPerson' as const })),
  };
  expect(taskCard(draft, at, refused, NOW).outcome?.tone).toBe('attention');
  const done: ChatState = {
    ...emptyChatState(ME),
    tasks: [
      {
        messageId: TURN,
        conversationId: taskChat(draft, ME),
        text: draft.text,
        assigneeId: ANI,
        createdBy: ME,
        dueDay: null,
        doneAt: NOW,
        createdAt: NOW,
      },
    ],
  };
  expect(taskCard(draft, at, done, NOW).outcome?.said).toBe('Sudah selesai');
});

test('sent on another device it shows what went, and cannot be sent again', () => {
  const none = emptyChatState(ME);
  const went = { text: 'Hitung baterai.', dueDay: null, stands: 'task' } as const;
  expect(taskCard({ ...draft, sent: went }, at, none, NOW)).toMatchObject({
    text: 'Hitung baterai.',
    dueDay: null,
    outcome: { tone: 'success', messageId: TURN },
  });
  const deleted = { ...draft, sent: { ...went, stands: 'deleted' as const } };
  expect(taskCard(deleted, at, none, NOW).outcome).toMatchObject({ messageId: null });
});

test('a correction takes the place of the open tasks sent before it, and of no other', () => {
  const none = emptyChatState(ME);
  const later = { ...draft, replaces: [EARLIER] };
  const over = (one: StaffTaskDraft, state: ChatState) => taskCard(one, at, state, NOW).takesOver;
  expect(over(later, none)).toEqual([]);
  expect(over({ ...later, earlierSent: [EARLIER] }, none)).toEqual([EARLIER]);
  const waiting = sent(EARLIER);
  expect(over(later, waiting)).toEqual([EARLIER]);
  // Refused, or already deleted here: nothing stands.
  const refused = waiting.outbox.map((one) => ({ ...one, refused: 'unknownPerson' as const }));
  expect(over(later, { ...waiting, outbox: refused })).toEqual([]);
  const removed = withChange(waiting, {
    type: 'message.delete',
    changeId: id(23),
    messageId: EARLIER,
  });
  expect(over({ ...later, earlierSent: [EARLIER] }, removed)).toEqual([]);
});

test('nothing is sent to someone who no longer works here', () => {
  const state: ChatState = {
    ...emptyChatState(ME),
    people: new Map([[ANI, { userId: ANI, name: 'Ani', storeIds: [], active: false, roles: [] }]]),
  };
  expect(taskCard(draft, at, state, NOW).gone).toBe(true);
});

test('a day that has passed cannot be met', () => {
  expect(taskDayStands(storeDayOf(NOW), NOW)).toBe(true);
  expect(taskDayStands(null, NOW)).toBe(true);
  expect(taskDayStands('2026-11-29', NOW)).toBe(false);
});
