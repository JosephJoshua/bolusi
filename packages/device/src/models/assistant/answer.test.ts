// A Tanya AI answer as blocks: its words, and the records and reports it names where it names them.
import { REPAIR_DOCUMENT_KIND } from '@bolusi/modules/repair';
import { SALES_DOCUMENT_KIND } from '@bolusi/modules/sales';
import { storeTime, type AskMessage, type AskSource, type AskWhatsApp } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import {
  ANSWER_ROWS_SHOWN,
  answerBlocks,
  answerSources,
  otherSourcesLabel,
  shownList,
  type AnswerBlock,
  type AnswerList,
} from './answer.js';
import { assistantAnswer } from './model.js';

const TODAY = '2026-12-10';
const NOON = Date.parse(`${TODAY}T03:00:00Z`);
const SENTANI = { storeId: 's-1', storeName: 'Toko Sentani' };
const ABEPURA = { storeId: 's-2', storeName: 'Toko Abepura' };

type RepairSource = Extract<AskSource, { kind: 'repairs' }>;
const repair = (
  over: Partial<RepairSource['rows'][number]> = {},
): RepairSource['rows'][number] => ({
  id: 't-1',
  ...SENTANI,
  ticketNumber: 'S1A-0100',
  customerName: 'Yohanis Wenda',
  device: 'Samsung Galaxy A14',
  work: 'Ganti LCD',
  status: 'in_repair',
  late: false,
  technicianName: 'Andi',
  receivedAt: storeTime(2026, 11, 28, 9, 0),
  returnedAt: null,
  total: 450_000,
  owed: 0,
  ...over,
});
const repairs = (ref: string, rows: RepairSource['rows'], found = rows.length): RepairSource => ({
  ref,
  kind: 'repairs',
  rows,
  found,
});

/** The blocks in short: words as text (bold in `*`), points as a list, a source as its ref. */
const short = (blocks: readonly AnswerBlock[]) =>
  blocks.map((block) => {
    const words = (spans: readonly { text: string; bold: boolean }[]) =>
      spans.map((span) => (span.bold ? `*${span.text}*` : span.text)).join('');
    if (block.kind === 'source') return { source: block.source.ref };
    return block.kind === 'text' ? words(block.spans) : block.points.map(words);
  });

function listOf(source: AskSource): AnswerList {
  const [view] = answerSources([source], TODAY, NOON);
  if (view?.kind !== 'list') throw new Error('not drawn as a list');
  return view.list;
}

test('an answer reads as paragraphs and points, each source once where it is named', () => {
  const sources = answerSources([repairs('S1', [repair()]), repairs('S2', [repair()])], TODAY);
  const answer =
    'Ada **9 servisan** terlambat.\n[[S2]]\n\nSebabnya:\n- Sparepart *belum* datang\n- **Andi** cuti\n[[S2]]\nCek Rp 50.000.';
  expect(short(answerBlocks(answer, sources))).toEqual([
    'Ada *9 servisan* terlambat.',
    { source: 'S2' },
    'Sebabnya:',
    ['Sparepart *belum* datang', '*Andi* cuti'],
    'Cek Rp\u00A050.000.',
  ]);
  // A mark at the end of a sentence stands under it; one of nothing found is left out.
  expect(short(answerBlocks('Ada satu. [[S1]] Itu saja. [[S7]]', sources))).toEqual([
    'Ada satu. Itu saja.',
    { source: 'S1' },
  ]);
});

test('steps are numbered, apart from points, and a screen is a button where it is named', () => {
  const sources = answerSources([{ ref: 'S1', kind: 'screen', screen: 'orders' }], TODAY);
  const view = assistantAnswer({
    answer: 'Buka **Belanja**.\n1. Tekan **Retur**.\n2) Pilih supplier.\n- Catatan\n[[S1]]',
    sources: [{ ref: 'S1', kind: 'screen', screen: 'orders' }],
  });
  expect(sources).toEqual([{ kind: 'screen', ref: 'S1', screen: 'orders' }]);
  expect(view.blocks.map((block) => (block.kind === 'points' ? block.start : block.kind))).toEqual([
    'text',
    1,
    null,
    'source',
  ]);
  // Steps written apart are one list, and one cut by its button goes on from its number.
  const lists = (answer: string) =>
    answerBlocks(answer, sources).map((block) =>
      block.kind === 'points' ? [block.start, block.points.length] : block.kind,
    );
  expect(lists('1. Satu\n\n2. Dua\n\n3. Tiga')).toEqual([[1, 3]]);
  expect(lists('1. Satu\n[[S1]]\n2. Dua')).toEqual([[1, 1], 'source', [2, 1]]);
  expect(lists('1. Satu\n\n1. Satu lagi')).toEqual([
    [1, 1],
    [1, 1],
  ]);
  // A finished answer that is only a number keeps it.
  expect(short(answerBlocks('Jumlah servisan:\n12.', []))).toEqual(['Jumlah servisan:\n12.']);
  // One the text names nowhere is still offered, and never folded away as data.
  const unnamed = assistantAnswer({
    answer: 'Buka **Belanja**.',
    sources: [{ ref: 'S1', kind: 'screen', screen: 'orders' }],
  });
  expect(short(unnamed.blocks)).toEqual(['Buka *Belanja*.', { source: 'S1' }]);
  expect(unnamed.others).toEqual([]);
});

test('an answer still being written shows no half marks', () => {
  const half = (text: string) => short(answerBlocks(text, [], true));
  expect(half('Sentani turun.\n[[S')).toEqual(['Sentani turun.']);
  expect(half('Sentani turun.\n[[S1]]\n')).toEqual(['Sentani turun.']);
  expect(half('Total **Rp 5.0')).toEqual(['Total *Rp\u00A05.0*']);
  expect(half('Total **')).toEqual(['Total']);
  expect(half('Total **Rp 5.000*')).toEqual(['Total *Rp\u00A05.000*']);
  expect(half('Sebabnya:\n-')).toEqual(['Sebabnya:']);
  expect(half('Caranya:\n1.')).toEqual(['Caranya:']);
  expect(half('')).toEqual([]);
});

test('an answer that names no source shows the last list it looked up, the rest kept aside', () => {
  const figure: AskSource = {
    ref: 'S3',
    kind: 'figure',
    figure: {
      measure: 'repair.open',
      unit: 'count',
      from: TODAY,
      to: TODAY,
      by: 'total',
      stores: [],
      rows: [],
      total: 2,
    },
  };
  const view = assistantAnswer({
    answer: 'Ada 1 servisan.',
    sources: [repairs('S1', [repair()]), repairs('S2', [repair()]), figure],
    today: TODAY,
  });
  expect(short(view.blocks)).toEqual(['Ada 1 servisan.', { source: 'S2' }]);
  expect(view.others.map((source) => source.ref)).toEqual(['S1', 'S3']);
  // A list with nothing in it is no card.
  expect(
    assistantAnswer({ answer: 'Tidak ada.', sources: [repairs('S1', [])] }).blocks,
  ).toHaveLength(1);
});

test('a servisan says where it stands, what is owed and, among several stores, its store', () => {
  const list = listOf(
    repairs('S1', [
      repair({ late: true, owed: 150_000 }),
      repair({
        id: 't-2',
        ...ABEPURA,
        returnedAt: storeTime(2026, 12, 2, 9, 0),
        status: 'returned',
      }),
    ]),
  );
  expect(list).toMatchObject({ title: 'Servisan', count: '2', meta: '', cut: null });
  const [late, back] = list.sections[0]!.rows;
  expect(late).toMatchObject({ title: 'Yohanis Wenda', value: 'Rp\u00A0450.000' });
  expect(late!.notes.map((note) => note.tone)).toEqual(['plain', 'danger', 'warning']);
  // Taken in on 28 November, read on 10 December.
  expect(late!.notes[1]!.text).toContain('12 hari');
  expect(late!.notes[2]!.text).toContain('Rp\u00A0150.000');
  expect(late!.details.at(-1)).toContain('Toko\u00A0Sentani');
  expect(back!.details.at(-1)).toContain('Diambil\u00A02\u00A0Des');
  expect(late!.record).toMatchObject({ kind: REPAIR_DOCUMENT_KIND, id: 't-1' });
  // One store's own list names it once, over the rows.
  const one = listOf(repairs('S1', [repair()], 30));
  expect(one.meta).toBe('Toko Sentani');
  expect(one.sections[0]!.rows[0]!.details.join()).not.toContain('Sentani');
  expect(one.cut).toBe('Ditampilkan 1 dari 30');
  // Money the person may not read is left out, never Rp 0.
  const hidden = listOf(repairs('S1', [repair({ total: null, owed: null })]));
  expect(hidden.sections[0]!.rows[0]).toMatchObject({ value: null, notes: [{ tone: 'plain' }] });
});

test('a customer who owes opens as the customer, a nameless debt as its own record', () => {
  const debt = (over: object) => ({
    kind: 'sale' as const,
    id: 'x-1',
    ...SENTANI,
    number: 'J-1',
    owed: 40_000,
    since: storeTime(2025, 12, 1, 9, 0),
    ...over,
  });
  const list = listOf({
    ref: 'S1',
    kind: 'owing',
    found: 3,
    rows: [
      {
        id: 'c-1',
        customerName: 'Maria',
        owed: 90_000,
        records: [debt({}), debt({ owed: 50_000 })],
      },
      { id: 'x-1', customerName: null, owed: 40_000, records: [debt({})] },
      { id: 'x-2', customerName: null, owed: 40_000, records: [debt({ kind: 'bon', number: '' })] },
    ],
  });
  const rows = list.sections[0]!.rows;
  expect(rows.map((row) => row.record?.kind)).toEqual([
    'repair.customer',
    SALES_DOCUMENT_KIND,
    undefined,
  ]);
  // Another year's day says its year; each part of a debt says its amount.
  expect(rows[0]!.details[0]).toContain('1\u00A0Des\u00A02025');
  expect(rows[0]!.details[1]).toContain('Rp\u00A050.000');
});

test('a report says each figure under its own name, and a fall in what should grow stands out', () => {
  const list = listOf({
    ref: 'S1',
    kind: 'report',
    report: 'sales',
    from: '2026-12-01',
    to: TODAY,
    beforeFrom: '2026-11-21',
    beforeTo: '2026-11-30',
    stores: [
      { id: 's-1', name: 'Toko Sentani' },
      { id: 's-2', name: 'Toko Abepura' },
    ],
    storeId: 's-1',
    tables: [
      {
        id: 'items',
        columns: [
          { id: 'item', unit: 'text', compares: false },
          { id: 'sold', unit: 'count', compares: true },
          { id: 'payments', unit: 'rupiah', compares: true },
        ],
        rows: [{ key: 'i-1', label: 'Charger Vivan', values: [4, 50_000], before: [2, 100_000] }],
        total: null,
        snapshot: false,
      },
    ],
  });
  expect(list.title).toBe('Laporan Penjualan');
  expect(list.meta).toContain('Toko\u00A0Sentani');
  const row = list.sections[0]!.rows[0]!;
  expect(row).toMatchObject({ title: 'Charger Vivan', value: null, details: [] });
  expect(row.figures).toMatchObject([
    { value: '4', bad: false },
    { value: 'Rp\u00A050.000', bad: true },
  ]);
  expect(row.figures[0]!.change).toMatch(/naik\s100%$/);
  expect(row.figures[1]!.change).toMatch(/turun\s50%$/);
});

test('a long list waits behind "Lihat semua"; one row more is simply shown', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => repair({ id: `t-${String(i)}` }));
  const few = listOf(repairs('S1', rows(ANSWER_ROWS_SHOWN + 1)));
  expect(shownList(few, false)).toEqual({ sections: few.sections, all: null });
  const many = listOf(repairs('S1', rows(12)));
  const closed = shownList(many, false);
  expect(closed.all).toBe('12');
  expect(closed.sections[0]!.rows).toHaveLength(ANSWER_ROWS_SHOWN);
  expect(shownList(many, true).sections[0]!.rows).toHaveLength(12);
});

test('one source left aside is offered by its name, several by how many', () => {
  const [one, two] = answerSources(
    [repairs('S1', [repair()]), repairs('S2', [repair()])],
    TODAY,
  ).filter((source) => source.kind !== 'screen');
  expect(otherSourcesLabel([one!])).toBe('Servisan (1)');
  expect(otherSourcesLabel([one!, two!])).toBe('Data lain (2)');
});

test('a row the server words says what its number counts and what the list is of', () => {
  const kiriman = {
    id: 't-1',
    storeId: 's-1',
    storeName: 'Toko Sentani',
    title: 'Toko Sentani ke Toko Abepura',
    customerName: null,
    at: Date.UTC(2026, 10, 27),
    value: { value: 5, unit: 'pieces' as const },
    status: { text: 'Selesai', alert: false, good: true as const },
    facts: ['KR-A1-0012', 'Dikirim 27 Nov'],
    lines: ['3 buah LCD A14', '2 buah Baterai Y12'],
    figures: [],
    record: null,
  };
  const other = { ...kiriman, id: 't-2', storeId: 's-2', storeName: 'Toko Abepura' };
  const list = listOf({ ref: 'S1', kind: 'transfers', rows: [kiriman, other], found: 2 });
  // The date is said once, by what happened on it, and its stores by the title.
  const plain = (text: string) => text.replaceAll('\u00A0', ' ').replaceAll('\u2060', '');
  const [row] = list.sections[0]!.rows;
  expect(row!.value).toBe('5\u00A0buah');
  expect(row!.notes).toEqual([{ text: 'Selesai', tone: 'success' }]);
  expect(row!.details.map(plain)).toEqual([
    'KR-A1-0012 · Dikirim 27 Nov',
    '3 buah LCD A14',
    '2 buah Baterai Y12',
  ]);
  const moves = listOf({
    ref: 'S1',
    kind: 'stockMoves',
    about: 'LCD A14',
    rows: [{ ...kiriman, value: { value: -3, unit: 'change' }, facts: ['Agus'], lines: [] }],
    found: 1,
  });
  expect(plain(moves.meta)).toBe('LCD A14 · Toko Sentani');
  expect(plain(moves.sections[0]!.rows[0]!.details[0]!)).toBe('Agus · 27 Nov');
});

test('a change says when to the minute, and a customer when they last came', () => {
  const plain = (text: string) => text.replaceAll('\u00A0', ' ').replaceAll('\u2060', '');
  const entry = {
    id: 'c-1',
    storeId: 's-1',
    storeName: 'Sorong',
    title: 'Harga jual diatur',
    customerName: null,
    at: Date.UTC(2026, 10, 27, 3, 40),
    value: null,
    status: null,
    facts: ['Joseph'],
    lines: ['Harga jual: Rp 450.000 → Rp 475.000'],
    figures: [],
    record: null,
  };
  const row = (source: AskSource) => listOf(source).sections[0]!.rows[0]!;
  const change = row({ ref: 'S1', kind: 'changes', rows: [entry], found: 1 });
  expect(change.details.map(plain)).toEqual(['Joseph · 27 Nov 12.40']);
  expect(plain(change.words!)).toBe('Harga jual: Rp 450.000 → Rp 475.000');
  // Their name is the title, so it is not said again.
  const customer = {
    ...entry,
    title: 'Maria Kambu',
    customerName: 'Maria Kambu',
    facts: [],
    lines: [],
  };
  const came = row({ ref: 'S1', kind: 'customers', rows: [customer], found: 1 });
  expect(came.details.map(plain)).toEqual(['Terakhir datang 27 Nov']);
});

test('a message says who wrote it, where and when, and opens at its place', () => {
  const plain = (text: string) => text.replaceAll('\u00A0', ' ').replaceAll('\u2060', '');
  const message = {
    id: 'm-1',
    conversationId: 'c-1',
    chat: 'Andi dan Beni',
    sender: 'Andi',
    mine: false,
    at: Date.UTC(2026, 10, 27, 3, 40),
    text: 'sy pinjam 50rb',
    carries: ['image' as const],
    photo: 'Layar HP retak.',
    card: null,
    task: null,
  };
  const own = {
    ...message,
    id: 'm-2',
    conversationId: 'c-2',
    chat: 'Sorong',
    mine: true,
  };
  const list = listOf({ ref: 'S1', kind: 'messages', rows: [message, own], found: 2 });
  const [theirs, mine] = list.sections[0]!.rows;
  expect(theirs).toMatchObject({
    title: 'Andi',
    words: 'sy pinjam 50rb',
    message: { conversationId: 'c-1', messageId: 'm-1' },
  });
  // What its photo shows is said under their own words, so that it carries one need not be.
  expect(theirs!.details.map(plain)).toEqual(['27 Nov 12.40 · chat Andi dan Beni']);
  expect(plain(theirs!.seen!)).toBe('Isi foto: Layar HP retak.');
  expect(mine!.title).toBe('Anda');
  // One chat only is said once, over the list.
  const one = listOf({ ref: 'S1', kind: 'messages', about: 'Sorong', rows: [own], found: 1 });
  expect(one.meta).toBe('Sorong');
  expect(one.sections[0]!.rows[0]!.details.map(plain)).toEqual(['27 Nov 12.40']);
  // Not described yet, it is still said to carry one.
  const bare = listOf({ ref: 'S1', kind: 'messages', rows: [{ ...own, photo: null }], found: 1 });
  expect(bare.sections[0]!.rows[0]!.details.map(plain)).toEqual(['27 Nov 12.40 · Foto']);
});

test('a chat task says for whom and by when, late ones in red', () => {
  const task = (more: object) => ({
    id: 'm-1',
    conversationId: 'c-1',
    chat: 'Sorong',
    sender: 'Marten',
    mine: false,
    at: Date.UTC(2026, 10, 27, 3, 40),
    text: 'Hitung casing',
    carries: [],
    photo: null,
    card: null,
    task: {
      assignee: 'Andi',
      yours: false,
      dueOn: '2026-11-28',
      overdue: true,
      done: false,
      ...more,
    },
  });
  const rows = [
    task({}),
    task({ done: true, overdue: false }),
    task({ dueOn: null, overdue: false }),
  ];
  const list = listOf({ ref: 'S1', kind: 'chatTasks', rows, found: 3 });
  const [late, done, open] = list.sections[0]!.rows;
  expect(late).toMatchObject({
    title: 'Hitung casing',
    details: ['Untuk\u00A0Andi', 'Dari\u00A0Marten'],
  });
  expect(late!.words).toBeUndefined();
  expect(late!.notes[0]).toMatchObject({ tone: 'danger' });
  expect(done!.notes).toEqual([{ text: 'Selesai', tone: 'success' }]);
  expect(open!.notes).toEqual([]);
});

test('days are said as in Chat, against the day the answer is read', () => {
  const plain = (text: string) => text.replaceAll('\u00A0', ' ').replaceAll('\u2060', '');
  const at = Date.UTC(2026, 10, 27, 3, 40);
  const row = {
    id: 'm-1',
    conversationId: 'c-1',
    chat: 'Marten',
    sender: 'Marten',
    mine: false,
    at,
    text: 'Hitung casing',
    carries: [],
    photo: null,
    card: null,
    task: null,
  };
  const task = { assignee: 'Andi', yours: true, dueOn: '2026-11-28', overdue: false, done: false };
  const elsewhere = { ...row, id: 'm-2', chat: 'Belanja' };
  const read = (kind: 'messages' | 'chatTasks', rows: AskMessage[], now: number) => {
    const [source] = answerSources([{ ref: 'S1', kind, rows, found: rows.length }], TODAY, now);
    if (source?.kind !== 'list') throw new Error('no list');
    return source.list.sections[0]!.rows;
  };
  const DAY = 86_400_000;
  const [direct] = read('messages', [row, elsewhere], at);
  expect(plain(direct!.details[0]!)).toBe('Hari ini 12.40 · kepada Anda');
  expect(plain(read('messages', [row, elsewhere], at + DAY)[1]!.details[0]!)).toBe(
    'Kemarin 12.40 · chat Belanja',
  );
  const [ahead] = read('chatTasks', [{ ...row, task }, elsewhere], at);
  expect(ahead!.details.map(plain)).toEqual(['Untuk Anda · Paling lambat besok', 'Dari Marten']);
  expect(ahead!.notes).toEqual([]);
  const [due] = read('chatTasks', [{ ...row, task }, elsewhere], at + DAY);
  expect(due!.notes).toEqual([{ text: 'Paling lambat hari ini', tone: 'warning' }]);
});

test('WhatsApp tells who wrote, and a list of who waits is called so', () => {
  const row = {
    id: 'w1',
    customerName: 'Yohanis',
    storeName: 'Sorong',
    fromCustomer: true,
    at: Date.UTC(2026, 10, 30, 1),
    text: 'jadi Rp 450.000?',
    carries: null,
  };
  const ours = { ...row, id: 'w2', fromCustomer: false, text: '', carries: 'image' as const };
  const listOf = (rows: AskWhatsApp[], unanswered?: true) => {
    const source = { ref: 'S1', kind: 'whatsApp' as const, rows, found: rows.length };
    const [shown] = answerSources(
      [unanswered ? { ...source, unanswered } : source],
      '2026-11-30',
      row.at,
    );
    if (shown?.kind !== 'list') throw new Error('no list');
    return { title: shown.list.title, rows: shown.list.sections[0]!.rows };
  };
  const chat = listOf([row, ours]);
  expect(chat.title).toBe('WhatsApp dengan Yohanis');
  expect(chat.rows.map((one) => [one.title, one.words])).toEqual([
    ['Yohanis', 'jadi Rp\u00a0450.000?'],
    ['Toko', 'Foto'],
  ]);
  const several = listOf([{ ...row, customerName: null }, ours]);
  expect(several.title).toBe('WhatsApp pelanggan');
  expect(several.rows.map((one) => one.title)).toEqual([
    'Nomor disembunyikan',
    'Toko kepada Yohanis',
  ]);
  expect(listOf([{ ...ours, storeName: null }, row]).rows[0]!.title).toBe('Anda');
  expect(listOf([row], true).title).toBe('Belum dibalas di WhatsApp');
});
