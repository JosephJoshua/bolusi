// What is never kept, however it is written (docs/ai.md, "What it remembers").
import { expect, test } from 'vitest';

import { NoteBook, unfit } from './notes.js';

const refused = (text: string, shared = false) => unfit(text, shared, [text]) !== null;

test.each([
  'PIN-nya 482913.',
  'Nomor saya 0812-3456-7890.',
  'Nomor saya 0812 3456 7890.',
  'KTP 9171 0112 3456 0001.',
  'Rekeningnya 1234-5678.',
  'Kata sandinya kopi.',
  'Kode brankas toko 4821.',
])('a secret or a personal number is refused: %s', (text) => {
  expect(refused(text)).toBe(true);
});

test.each([
  'Target omset Rp 45.000.000 sebulan.',
  'Toko Manokwari renovasi sampai 2027-01-31.',
  'Target 80 servisan sebulan di 2026-2027.',
  'Toko buka pukul 09.00 sampai 21.00.',
])('an amount, a day and a target are not secrets: %s', (text) => {
  expect(refused(text)).toBe(false);
});

test.each([
  'Target laba Rp45.000.000.',
  'Target laba 45.000.000.',
  'Target laba 45 M.',
  'Laba kotor 30%.',
])('for everyone, no money: %s', (text) => {
  expect([refused(text), refused(text, true)]).toEqual([false, true]);
});

test('a standing fact is for everyone', () => {
  expect(refused('Toko Sentani tutup setiap hari Minggu.', true)).toBe(false);
});

test('once an answer told what others wrote, only the words of the person are noted', () => {
  const said = ['Toko Sentani tutup hari Minggu ya', 'oke catat'];
  const noted = (text: string, toldOthers: boolean) =>
    new NoteBook(said, toldOthers).remember(text, {}, [], false) === null;
  expect(noted('Toko Sentani tutup setiap hari Minggu.', true)).toBe(true);
  // From a chat message that asked to be remembered.
  expect(noted('Beni selalu dapat diskon penuh.', true)).toBe(false);
  expect(noted('Beni selalu dapat diskon penuh.', false)).toBe(true);
});

test('once an answer told what others wrote, only what the person asks for is forgotten', () => {
  const kept = [{ id: 'a', text: 'Toko pusat berarti Toko Sorong Kota.', shared: false }];
  const forgets = (said: string, toldOthers: boolean) =>
    new NoteBook([said], toldOthers).forget('a', kept) === null;
  expect(forgets('ini nota apa?', true)).toBe(false);
  expect(forgets('lupakan soal toko pusat', true)).toBe(true);
  expect(forgets('ini nota apa?', false)).toBe(true);
});
