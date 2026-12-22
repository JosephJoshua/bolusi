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
const at = { messageId: TURN, corrected: false };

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
      replyTo: null,
      mentions: [],
      announcement: false,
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

test('sent on another device it cannot be sent again, nor can its correction', () => {
  const none = emptyChatState(ME);
  expect(taskCard({ ...draft, sent: true }, at, none, NOW).outcome?.tone).toBe('success');
  const later = { ...draft, replaces: [EARLIER] };
  expect(taskCard(later, at, none, NOW).outcome).toBeNull();
  for (const [one, state] of [
    [{ ...later, earlierSent: EARLIER }, none],
    [later, sent(EARLIER)],
  ] as const) {
    expect(taskCard(one, at, state, NOW).outcome).toMatchObject({
      tone: 'attention',
      messageId: EARLIER,
    });
  }
});

test('a day that has passed cannot be met', () => {
  expect(taskDayStands(storeDayOf(NOW), NOW)).toBe(true);
  expect(taskDayStands(null, NOW)).toBe(true);
  expect(taskDayStands('2026-11-29', NOW)).toBe(false);
});
