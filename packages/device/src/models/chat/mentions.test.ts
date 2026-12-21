import { expect, test } from 'vitest';

import { mentionAsk, mentionChoices, mentionParts, mentionsIn, withMention } from './mentions.js';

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
