import { storeDayOf } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { DEMO_CHAT_ME, demoChatState } from './demo.js';
import { namesOf } from './rules.js';
import { withChange, type ChatState } from './state.js';
import {
  openTaskCount,
  taskActions,
  taskDue,
  taskList,
  taskMark,
  taskWithWaiting,
} from './tasks.js';
import { conversationsOf, timelineOf } from './view.js';
import { conversationTitle } from './words.js';

const NOW = Date.UTC(2026, 11, 17, 6);
const DAY = 86_400_000;

function listOf(state: ChatState) {
  const names = namesOf(state);
  return taskList(
    state,
    {
      person: names.person,
      conversation: (id) => {
        const conversation = conversationsOf(state).get(id);
        return conversation === undefined
          ? null
          : conversationTitle(conversation, state.userId, names);
      },
    },
    NOW,
  );
}

const messageOf = (state: ChatState, text: string) =>
  [...state.messages.values()].flat().find((message) => message.body.includes(text))!;

test("the list keeps the person's own open tasks, what they asked, and what is finished apart", () => {
  const state = demoChatState(NOW);
  const list = listOf(state);
  // The one already late leads; one's own from a one-to-one chat names no chat twice.
  expect(list.mine.map((row) => [row.late, row.who])).toEqual([
    [true, 'Dari Joseph'],
    [false, 'Dari Ani Wijayanti ·\u00a0Bolusi Sorong'],
  ]);
  expect(list.asked.map((row) => row.who)).toEqual(['Untuk Dewi Lestari']);
  expect(list.done).toHaveLength(1);
  expect(list.done[0]!.steps).toEqual(['reopen']);
  expect(openTaskCount(state)).toBe(2);
});

test('a task finished on this device moves at once, before the server has heard', () => {
  const state = demoChatState(NOW);
  const first = listOf(state).mine[0]!;
  const done = withChange(state, {
    changeId: 'c1',
    type: 'task.done',
    messageId: first.messageId,
    done: true,
  });
  expect(listOf(done).mine.map((row) => row.messageId)).not.toContain(first.messageId);
  expect(listOf(done).done.map((row) => row.messageId)).toContain(first.messageId);
  expect(openTaskCount(done)).toBe(1);
  // Taken back the same way.
  const back = withChange(done, {
    changeId: 'c2',
    type: 'task.done',
    messageId: first.messageId,
    done: false,
  });
  expect(listOf(back).mine.map((row) => row.messageId)).toContain(first.messageId);
});

test('a message made a task here is listed and counted while it waits, and gone once removed', () => {
  const state = demoChatState(NOW);
  const message = messageOf(state, 'Sudah saya catat di Belanja.');
  expect(message.task).toBeNull();
  const made = withChange(state, {
    changeId: 'c1',
    type: 'task.set',
    messageId: message.id,
    assigneeId: DEMO_CHAT_ME,
    dueDay: storeDayOf(NOW + DAY),
  });
  expect(taskWithWaiting(made, message.id, null)).toMatchObject({
    assigneeId: DEMO_CHAT_ME,
    createdBy: DEMO_CHAT_ME,
    doneAt: null,
  });
  expect(listOf(made).mine.map((row) => row.messageId)).toContain(message.id);
  expect(openTaskCount(made)).toBe(3);
  const removed = withChange(made, { changeId: 'c2', type: 'task.remove', messageId: message.id });
  expect(listOf(removed).mine.map((row) => row.messageId)).not.toContain(message.id);
  expect(openTaskCount(removed)).toBe(2);
});

test('a message sent as a task shows it while both still wait', () => {
  const state = demoChatState(NOW);
  const conversationId = [...state.conversations.keys()][0]!;
  const sent = withChange(state, {
    changeId: 'c1',
    type: 'message.send',
    messageId: 'm1',
    conversationId,
    body: 'Tolong hitung stok.',
    media: [],
    card: null,
    location: null,
    replyTo: null,
    mentions: [],
    announcement: false,
    forwardOf: null,
    sentAt: NOW,
  });
  const asked = withChange(sent, {
    changeId: 'c2',
    type: 'task.set',
    messageId: 'm1',
    assigneeId: 'u1',
    dueDay: null,
  });
  const line = timelineOf(asked, conversationId).find((one) => one.id === 'm1');
  expect(line?.task).toMatchObject({ assigneeId: 'u1', createdBy: state.userId });
});

test('the menu offers what the machine allows: nothing on a waiting or deleted message', () => {
  const state = demoChatState(NOW);
  const lines = [...state.messages.keys()].flatMap((id) => timelineOf(state, id));
  const plain = lines.find((line) => line.body.includes('Sudah saya catat di Belanja.'))!;
  expect(taskActions(plain, DEMO_CHAT_ME)).toEqual(['make']);
  const mineToDo = lines.find((line) => line.body.includes('SRV-0412'))!;
  expect(taskActions(mineToDo, DEMO_CHAT_ME)).toEqual(['done']);
  const asked = lines.find((line) => line.task?.createdBy === DEMO_CHAT_ME)!;
  expect(taskActions(asked, DEMO_CHAT_ME)).toEqual(['done', 'change', 'remove']);
  expect(taskActions({ ...plain, seq: null }, DEMO_CHAT_ME)).toEqual([]);
  expect(taskActions({ ...plain, deleted: true }, DEMO_CHAT_ME)).toEqual([]);
});

test('a due day reads as people say it and turns late only once the day has passed', () => {
  expect(taskDue(storeDayOf(NOW), NOW)).toEqual({ text: 'hari ini', late: false });
  expect(taskDue(storeDayOf(NOW - DAY), NOW)).toEqual({ text: 'kemarin', late: true });
  expect(taskDue(storeDayOf(NOW + DAY), NOW).late).toBe(false);
  const task = {
    assigneeId: 'a',
    createdBy: 'b',
    dueDay: storeDayOf(NOW - DAY),
    doneAt: null as number | null,
  };
  expect(taskMark(task, 'a', () => 'Ani', NOW)).toMatchObject({
    title: 'Tugas Anda',
    due: 'Terlambat, seharusnya kemarin',
    late: true,
    done: false,
    finishes: true,
  });
  // Its maker may finish it too, from the menu or the list, but the button is the assignee's.
  expect(taskMark(task, 'b', () => 'Ani', NOW)).toMatchObject({
    steps: ['set', 'done', 'remove'],
    finishes: false,
  });
  // A finished task is never late.
  expect(taskMark({ ...task, doneAt: NOW }, 'c', () => 'Ani', NOW)).toMatchObject({
    title: 'Tugas untuk Ani',
    late: false,
    done: true,
    steps: [],
  });
});
