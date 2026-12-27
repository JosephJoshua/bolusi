import type { ChatOverseenConversation, ChatOverseenMessage } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { DEMO_CHAT_ME, demoChatState } from './demo.js';
import { overseenEntries, overseenFinds, overseenRows, overseenTitle } from './oversee.js';
import { namesOf } from './rules.js';

const NOW = Date.UTC(2026, 11, 17, 6);
const MIN = 60_000;
const state = demoChatState(NOW);
const names = namesOf(state);
const [ani, citra] = [...state.people.values()]
  .filter((person) => person.userId !== DEMO_CHAT_ME)
  .map((person) => person.userId) as [string, string];

const apart: ChatOverseenConversation = {
  id: '00000000-0000-4000-8000-00000000aaaa',
  kind: 'direct',
  storeId: null,
  title: null,
  memberIds: [ani, citra],
  lastAt: NOW - MIN,
  messages: 3,
  deleted: 1,
};

function say(
  seq: number,
  authorId: string,
  body: string,
  more: Partial<ChatOverseenMessage> = {},
): ChatOverseenMessage {
  return {
    id: `00000000-0000-4000-8000-0000000000${String(10 + seq)}`,
    conversationId: apart.id,
    seq,
    authorId,
    body,
    media: [],
    card: null,
    location: null,
    event: null,
    reactions: [],
    mentions: [],
    announcement: false,
    forwarded: false,
    acks: [],
    task: null,
    replyTo: null,
    quote: null,
    arriving: [],
    lost: [],
    sentAt: NOW - (10 - seq) * MIN,
    receivedAt: null,
    editedAt: null,
    deletedAt: null,
    versions: [],
    ...more,
  };
}

test('a one-to-one is named by its two people, and the list is kept to the typed words', () => {
  const title = overseenTitle(apart, names, DEMO_CHAT_ME);
  expect(title).toBe(`${names.person(ani)!} dan ${names.person(citra)!}`);
  const rows = overseenRows([apart], names, DEMO_CHAT_ME, NOW);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    title,
    faceName: names.person(ani),
    deleted: '1 dihapus',
  });
  expect(rows[0]!.meta).toMatch(/^3 pesan · /);
  // One the reader is in is named as Chat names it: by the other person.
  expect(overseenTitle({ ...apart, memberIds: [DEMO_CHAT_ME, citra] }, names, DEMO_CHAT_ME)).toBe(
    names.person(citra),
  );
  expect(overseenRows([{ ...apart, deleted: 0 }], names, DEMO_CHAT_ME, NOW)[0]!.deleted).toBeNull();
  expect(
    overseenRows([apart], names, DEMO_CHAT_ME, NOW, names.person(citra)!.slice(0, 4)),
  ).toHaveLength(1);
  expect(overseenRows([apart], names, DEMO_CHAT_ME, NOW, 'zzzz')).toHaveLength(0);
});

test('a deleted message reads as it was written and an edited one keeps its earlier words', () => {
  const entries = overseenEntries(
    state,
    apart,
    [
      say(1, ani, 'Harga 310 ribu.', {
        editedAt: NOW - 8 * MIN,
        versions: [{ body: 'Harga 280 ribu.', replacedAt: NOW - 8 * MIN }],
      }),
      say(2, citra, 'Satu saya bawa dulu.', { deletedAt: NOW - 5 * MIN }),
      say(3, citra, 'Besok saya ganti.'),
    ],
    names,
    NOW,
  ).filter((entry) => entry.kind === 'message');
  expect(entries.map((entry) => entry.text)).toEqual([
    'Harga 310 ribu.',
    'Satu saya bawa dulu.',
    'Besok saya ganti.',
  ]);
  // Each writer is named where the writer changes, though it is a one-to-one.
  expect(entries.map((entry) => entry.author)).toEqual([
    names.person(ani),
    names.person(citra),
    null,
  ]);
  expect(entries[0]!.mark?.deleted).toBeNull();
  expect(entries[0]!.mark?.earlier.map((earlier) => earlier.text)).toEqual(['Harga 280 ribu.']);
  expect(entries[1]!.mark?.deleted).toMatch(/^Dihapus /);
  expect(entries[1]!.line.deleted).toBe(false);
  expect(entries[2]!.mark).toBeUndefined();
});

test('nothing on an overseen line is the reader’s to press', () => {
  const [entry] = overseenEntries(
    state,
    { ...apart, kind: 'group', title: 'Kasir', memberIds: [ani, citra, DEMO_CHAT_ME] },
    [
      say(1, ani, 'Toko tutup pukul 20.00.', {
        announcement: true,
        task: {
          assigneeId: DEMO_CHAT_ME,
          createdBy: ani,
          dueDay: null,
          doneAt: null,
        },
      }),
    ],
    names,
    NOW,
  ).filter((one) => one.kind === 'message');
  expect(entry!.announcement).toEqual({ canAck: false, acked: false, readers: null });
  expect(entry!.task).toMatchObject({ finishes: false, steps: [] });
});

test('a find is shown in the text that has the words, and says when that was deleted or edited', () => {
  const found = (typed: string) =>
    overseenFinds(
      [
        say(3, citra, 'Satu saya bawa dulu.', { deletedAt: NOW - 5 * MIN }),
        say(1, ani, 'Harga 310 ribu.', {
          editedAt: NOW - 8 * MIN,
          versions: [
            { body: 'Harga 250 ribu.', replacedAt: NOW - 9 * MIN },
            { body: 'Harga 280 ribu.', replacedAt: NOW - 8 * MIN },
          ],
        }),
        { ...say(2, ani, 'Lain'), conversationId: DEMO_CHAT_ME },
      ],
      [apart],
      names,
      DEMO_CHAT_ME,
      NOW,
      typed,
    );
  // One in a conversation the list does not have is left out.
  expect(found('')).toMatchObject([
    { said: 'Satu saya bawa dulu.', author: names.person(citra), deleted: true },
    { said: 'Harga 310 ribu.', author: names.person(ani), deleted: false, note: null },
  ]);
  expect(found('')[0]!.note).toMatch(/^Dihapus /);
  expect(found('250')[1]).toMatchObject({ said: 'Harga 250 ribu.' });
  expect(found('250')[1]!.note).toMatch(/^Sebelum diedit /);
  // As it stands wherever that has the words too.
  expect(found('harga')[1]).toMatchObject({ said: 'Harga 310 ribu.', note: null });
});
