// The made-up store's chat: a question waits there, and an answer arrives at once.
import { expect, test } from 'vitest';

import { PRACTICE_CHAT_ME, PRACTICE_CHAT_WITH } from '@bolusi/modules/repair/practice';

import { createPracticeChat } from './practice.js';
import { unreadTotal } from './view.js';

test('a colleague’s question is unread, and the answer is told of and waits for nothing', () => {
  const heard: string[] = [];
  const chat = createPracticeChat({
    name: 'Siti',
    storeName: 'Toko Latihan',
    now: () => 1_800_000_000_000,
    hear: (command) => heard.push(command),
  });
  expect(unreadTotal(chat.state())).toBe(1);
  chat.markRead(PRACTICE_CHAT_WITH);
  chat.send(PRACTICE_CHAT_WITH, 'Sudah');
  expect(unreadTotal(chat.state())).toBe(0);
  expect(heard).toEqual(['sendChat']);
  expect(chat.state().outbox).toEqual([]);
  expect(chat.state().messages.get(PRACTICE_CHAT_WITH)?.at(-1)).toMatchObject({
    authorId: PRACTICE_CHAT_ME,
    body: 'Sudah',
  });
});
