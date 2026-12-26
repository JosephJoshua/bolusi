// Chats stay within what Google passes on to one phone, and leave some of it for everything else.
import { expect, test } from 'vitest';

import { ChatPacer, PHONE_BURST, REFILL_MS } from './chat-pace.js';

test('a day of busy chats never spends the last of the allowance, and still tells of each chat', async () => {
  const pacer = new ChatPacer();
  let now = 1_000;
  const timers: { at: number; task: () => Promise<void> }[] = [];
  const clock = {
    now: () => now,
    scheduler: {
      schedule: (ms: number, task: () => Promise<void>) => void timers.push({ at: now + ms, task }),
    },
  };
  // Google's count: what it still lets through, and the least it ever came to.
  let left = PHONE_BURST;
  let countedAt = now;
  let least = left;
  const told: { chat: string; seq: number }[] = [];
  const count = (chat: string, seq: number) => {
    left = Math.min(PHONE_BURST, left + (now - countedAt) / REFILL_MS) - 1;
    countedAt = now;
    least = Math.min(least, left);
    told.push({ chat, seq });
  };
  const until = async (end: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      if (timers[0] === undefined || timers[0].at > end) break;
      const next = timers.shift()!;
      now = next.at;
      await next.task();
    }
    now = end;
  };
  const start = now;
  for (let seq = 1; seq <= 600; seq += 1) {
    await until(start + seq * 5_000);
    // Three groups, and now and then someone writes to the person alone.
    const direct = seq % 50 === 0;
    const chat = direct ? 'direct' : `group ${String(seq % 3)}`;
    const notice = {
      deviceId: 'hp',
      conversationId: chat,
      seq,
      named: false,
      personal: direct,
      tell: async () => (count(chat, seq), true),
    };
    if (pacer.admit(notice, clock)) count(chat, seq);
  }
  await until(now + 60 * 60_000);
  expect(least).toBeGreaterThanOrEqual(4.9);
  // Whatever was told last of each chat is the newest there.
  const last = (chat: string) => told.filter((one) => one.chat === chat).at(-1)?.seq;
  expect(last('direct')).toBe(600);
  expect([last('group 0'), last('group 1'), last('group 2')]).toEqual([597, 598, 599]);
  expect(told.length).toBeLessThan(60);
});
