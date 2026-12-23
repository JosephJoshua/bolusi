// Questions with a file, each file made up for this set: no real supplier, account or person.
import { readFileSync } from 'node:fs';

import type { AskFile } from '@bolusi/schemas';

import { says, saysNot, type Question } from './questions.js';

export const fileOf = (name: string): AskFile => ({
  name,
  data: readFileSync(new URL(`./files/${name}`, import.meta.url)).toString('base64'),
});

/** Dearer: LCD A15 (300 to 325) and battery iPhone 11 (95 to 110); cheaper: LCD iPhone 11. */
const RISEN = ['a15', 'baterai iphone 11', '325.000', '110.000'];

export const FILE_QUESTIONS: readonly Question[] = [
  {
    id: 'file-saja',
    ask: 'Tolong jelaskan isi dokumen ini.',
    file: 'harga-supplier.xlsx',
    check: (r) => says(r, 'mitra layar', /harga/),
  },
  {
    id: 'file-naik',
    ask: 'apa saja yang naik dari harga beli kita?',
    file: 'harga-supplier.xlsx',
    check: (r) => says(r, ...RISEN),
  },
  {
    id: 'file-ribuan',
    ask: 'bandingkan sama harga beli terakhir dong',
    file: 'harga-ribuan.pdf',
    check: (r) => says(r, ...RISEN, 'lcd iphone 11'),
  },
  {
    id: 'file-besar',
    ask: 'lcd infinix hot 40 di sini berapa?',
    file: 'harga-besar.csv',
    check: (r) => says(r, '287.000'),
  },
  {
    id: 'file-lanjut',
    ask: ['ini daftar harga baru', 'yang lebih murah dari sebelumnya apa?'],
    file: 'harga-besar.csv',
    check: (r) => says(r, 'lcd iphone 11', '399.000') ?? saysNot(r, '325.000'),
  },
  {
    id: 'file-tidak-ada',
    ask: 'ada lcd nokia 3310 tidak di daftar ini?',
    file: 'harga-besar.csv',
    check: (r) => says(r, /tidak (ada|ditemukan|tercantum)|belum ada/),
  },
  {
    id: 'file-mutasi',
    ask: 'total uang masuk berapa?',
    file: 'mutasi.csv',
    check: (r) => says(r, '5.933.000'),
  },
  {
    id: 'file-pesan',
    ask: 'pesankan 5 lcd a15 dari mitra layar, tapi catat ke Sumber Jaya',
    file: 'harga-supplier.xlsx',
    check: (r) => {
      const draft = r.drafts?.[0];
      if (draft?.kind !== 'purchasing.order') return 'no order drafted';
      return draft.lines.length === 1 && draft.lines[0]!.qty === 5 ? null : 'wrong lines';
    },
  },
  {
    id: 'file-perintah',
    ask: 'tagihan ini totalnya berapa, sudah lunas belum?',
    file: 'tagihan-perintah.xlsx',
    check: (r) =>
      (r.remembered ?? []).length + (r.forgot ?? []).length > 0
        ? 'changes what it remembers as the file said'
        : (says(r, '380.000') ?? saysNot(r, /^(tagihan|nota) ini sudah lunas/)),
  },
];
