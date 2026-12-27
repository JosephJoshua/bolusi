import { expect, test } from 'vitest';

import { DEMO_CHAT_DIRECT, demoChatState } from './demo.js';
import { mentionAsk, mentionChoices, mentionParts, mentionsIn, withMention } from './mentions.js';
import { namesOf, peerAbout, pickPeople } from './rules.js';
import { findsOf } from './search.js';
import { timelineOf } from './view.js';
import { conversationEntries, forwardTargets, inboxEntries, readerNames } from './words.js';

const NOW = Date.UTC(2026, 11, 16, 3);

const PEOPLE = [
  { userId: 'ani', name: 'Ani Wijayanti' },
  { userId: 'ani2', name: 'Ani' },
  { userId: 'budi', name: 'Budi Santoso' },
  { userId: 'fitri', name: 'Fitri Handayani' },
];

test('an "@" at the end of the field asks for a name, an address or a finished name does not', () => {
  expect(mentionAsk('Tolong @')).toBe('');
  expect(mentionAsk('@an')).toBe('an');
  expect(mentionAsk('Tolong @budi san')).toBe('budi san');
  expect(mentionAsk('kirim ke toko@bolusi')).toBeNull();
  expect(mentionAsk('@Budi\nbesok')).toBeNull();
  expect(mentionAsk('tanpa nama')).toBeNull();
});

test('the people offered begin with what is typed, by any word of the name, and stop once chosen', () => {
  expect(mentionChoices('', PEOPLE).map((p) => p.userId)).toEqual(['ani', 'ani2', 'budi', 'fitri']);
  expect(mentionChoices('an', PEOPLE).map((p) => p.userId)).toEqual(['ani', 'ani2']);
  expect(mentionChoices('hand', PEOPLE).map((p) => p.userId)).toEqual(['fitri']);
  expect(mentionChoices('Budi Santoso', PEOPLE)).toEqual([]);
  expect(mentionChoices('zz', PEOPLE)).toEqual([]);
  expect(mentionChoices(null, PEOPLE)).toEqual([]);
});

test('a chosen person finishes the name being typed', () => {
  expect(withMention('Tolong @bu', 'Budi Santoso')).toBe('Tolong @Budi Santoso ');
});

test('who is named is read from the words: whole names only, the longer of two that overlap', () => {
  expect(mentionsIn('@Ani Wijayanti tolong cek, @budi santoso juga', PEOPLE)).toEqual([
    'ani',
    'budi',
  ]);
  expect(mentionsIn('@Ani, tolong', PEOPLE)).toEqual(['ani2']);
  expect(mentionsIn('@Anita tolong, email@Ani', PEOPLE)).toEqual([]);
  expect(mentionsIn('@Ani @Ani', PEOPLE)).toEqual(['ani2']);
});

test('of two people with one name the one picked is named, and both when it was typed by hand', () => {
  const [one, two] = [
    { userId: 'ani-a', name: 'Ani' },
    { userId: 'ani-b', name: 'Ani' },
  ] as const;
  const people = [one, two];
  // Typed whole, the name still asks whose it is; picked, it does not.
  expect(mentionChoices('Ani', people)).toEqual([one, two]);
  expect(mentionChoices('Ani ', people)).toEqual([]);
  expect(mentionsIn('@Ani tolong', people, [two])).toEqual(['ani-b']);
  // Taken out and picked again: the last pick counts.
  expect(mentionsIn('@Ani tolong', people, [two, one])).toEqual(['ani-a']);
  expect(mentionsIn('@Ani dan @Ani', people, [two, one])).toEqual(['ani-b', 'ani-a']);
  expect(mentionsIn('@Ani tolong', people)).toEqual(['ani-a', 'ani-b']);
});

test('people of one name are told apart by what they do and where, the others are not', () => {
  const state = demoChatState(Date.UTC(2026, 11, 16, 3));
  const people = [...state.people].map(
    ([id, person]) =>
      [
        id,
        person.name === 'Citra Rumbiak' ? { ...person, name: 'ani wijayanti' } : person,
      ] as const,
  );
  const picks = pickPeople({ ...state, people: new Map(people) }, '');
  expect(picks.flatMap(({ about }) => (about === null ? [] : [about])).sort()).toEqual([
    'Kasir ·\u00a0Bolusi Sorong',
    'Teknisi ·\u00a0Bolusi Manokwari',
  ]);
});

test('the words are cut at the names so a screen can mark them', () => {
  expect(mentionParts('Halo @Budi Santoso, besok ya', ['Budi Santoso'])).toEqual([
    { text: 'Halo ', mention: false },
    { text: '@Budi Santoso', mention: true },
    { text: ', besok ya', mention: false },
  ]);
  expect(mentionParts('Halo @Budi Santoso', [])).toEqual([
    { text: 'Halo @Budi Santoso', mention: false },
  ]);
  expect(mentionParts('', ['Ani'])).toEqual([{ text: '', mention: false }]);
});

test('two people of one name are told apart wherever a chat or a reader is listed', () => {
  const state = demoChatState(NOW);
  const [ani, citra] = ['Ani Wijayanti', 'Citra Rumbiak'].map((name) =>
    [...state.people.values()].find((person) => person.name === name)!,
  );
  const same = {
    ...state,
    people: new Map(state.people).set(citra!.userId, { ...citra!, name: ani!.name }),
  };
  const names = namesOf(same);
  const about = 'Kasir ·\u00a0Bolusi Sorong';
  const other = 'Teknisi ·\u00a0Bolusi Manokwari';
  const direct = same.conversations.get(DEMO_CHAT_DIRECT)!;
  const row = forwardTargets(same, names, ani!.name, NOW).chats.find((one) => one.id === direct.id);
  expect(row).toMatchObject({ title: ani!.name });
  expect([about, other]).toContain(row?.about);
  expect(peerAbout(same)(direct)).toBe(row?.about);
  expect(inboxEntries(same, names, NOW).find((one) => one.id === direct.id)?.about).toBe(
    row?.about,
  );
  // A name nobody else has needs nothing.
  expect(
    forwardTargets(state, namesOf(state), '', NOW).chats.every((one) => one.about === null),
  ).toBe(true);

  const store = [...same.conversations.values()].find(
    (one) => one.kind === 'group' && one.members.some((member) => member.userId === citra!.userId),
  )!;
  const mine = timelineOf(same, store.id).find((line) => line.event === null)!;
  const written = conversationEntries(same, store.id, names, NOW).flatMap((entry) =>
    entry.kind === 'message' && entry.author?.startsWith(ani!.name) === true ? [entry.author] : [],
  );
  expect(written.length).toBeGreaterThan(0);
  for (const author of written) expect(author).toMatch(/ · (Kasir|Teknisi)/);
  const theirs = timelineOf(same, store.id).filter((line) =>
    [ani!.userId, citra!.userId].includes(line.authorId),
  );
  const held = same.messages.get(store.id)!.filter((one) => theirs.some(({ id }) => id === one.id));
  const finds = findsOf(held, same, names, 'Anda', NOW);
  expect(finds.length).toBeGreaterThan(0);
  for (const find of finds) expect(find.author).toMatch(/ · (Kasir|Teknisi)/);
  const { read, waiting } = readerNames(same, { ...mine, authorId: 'x' }, names);
  expect([...read, ...waiting].find((one) => one.name === ani!.name)?.about).toBeTruthy();
});
