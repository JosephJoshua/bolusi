// "Tanya AI" in the visual harnesses (PC demo, phone web gallery): canned answers through the same
// controls the apps use on a server, so the screens draw real figures. NODE-SAFE.
import {
  AI_SUMMARY_HOUR,
  AI_CHARTS_MAX,
  type AheadSettings,
  type AskedFile,
  type AskEntry,
  type AskLook,
  type AskRes,
  type MemoriesRes,
  type ChartSpec,
  type MeasureRes,
  nextReminderAt,
  type RemindersRes,
  type ReportRes,
  type SummaryRes,
  type TaxSettings,
  storeTime,
  storeDayOf,
  type OverviewPeriod,
} from '@bolusi/schemas';

import type { AssistantControls, OverviewControls } from '../../bootstrap/assistant.js';
import type { VoiceRecorder } from '@bolusi/modules/screen-kit';

import { DEMO_CHAT_ANI } from '../chat/demo.js';

import { aheadModel } from './ahead.js';
import { savedCharts } from './charts.js';
import { demoAhead, type DemoAhead } from './demo-ahead.js';
import {
  asReported,
  DEMO_NOVEMBER_PAYMENTS,
  demoOverview,
  demoOverviewRecords,
} from './demo-overview.js';
import { demoRecordAnswer } from './demo-records.js';
import { overviewModel } from './overview.js';
import {
  DEMO_CLOSED_MONTHS,
  demoRecords,
  demoReport,
  withBooksOnly,
  withDemoJournal,
} from '../reports/demo.js';
import { recordsModel, reportModel } from '../reports/model.js';
import {
  assistantAnswer,
  assistantConversations,
  assistantMemories,
  conversationTurns,
  type AssistantOutcome,
} from './model.js';
import { openingView } from './opening.js';
import { assistantReminders } from './reminders.js';
import { chartSpec } from './spec.js';
import { summaryCardTitle, summaryView } from './summary.js';

const STORE = '01920000-0000-7000-8000-00000000d001';
const STORE_2 = '01920000-0000-7000-8000-00000000d002';

/** Figures as the server hands them over with an answer. */
function figures(all: readonly MeasureRes[]): AskRes['sources'] {
  return all.map((figure, i) => ({ ref: `S${String(i + 1)}`, kind: 'figure', figure }));
}
const figuresOf = (res: AskRes): readonly MeasureRes[] =>
  res.sources.flatMap((source) => (source.kind === 'figure' ? [source.figure] : []));

const ANSWER: AskRes = {
  answer:
    'Minggu ini ada **92 servisan** masuk: 54 di Toko Sorong Kota dan 38 di Toko Abepura.\n[[S1]]\n' +
    'Pembayaran yang masuk di kedua toko sebesar **Rp 5.185.000**.',
  sources: figures([
    {
      measure: 'repair.received',
      unit: 'count',
      from: '2026-11-24',
      to: '2026-11-30',
      by: 'store',
      stores: [
        { id: STORE_2, name: 'Toko Abepura' },
        { id: STORE, name: 'Toko Sorong Kota' },
      ],
      rows: [
        { key: STORE, label: 'Toko Sorong Kota', value: 54 },
        { key: STORE_2, label: 'Toko Abepura', value: 38 },
      ],
      total: 92,
    },
    {
      measure: 'money.payments',
      unit: 'rupiah',
      from: '2026-11-24',
      to: '2026-11-30',
      by: 'total',
      stores: [
        { id: STORE_2, name: 'Toko Abepura' },
        { id: STORE, name: 'Toko Sorong Kota' },
      ],
      rows: [{ key: '', label: 'Total', value: 5_185_000 }],
      total: 5_185_000,
    },
  ]),
  followUps: [
    'Bagaimana dengan minggu lalu?',
    'Siapa teknisi yang paling banyak menyelesaikan servisan?',
    'Berapa servisan yang masih di toko?',
  ],
};

const BOTH = [
  { id: STORE_2, name: 'Toko Abepura' },
  { id: STORE, name: 'Toko Sorong Kota' },
];

const PAYMENT_DAYS = DEMO_NOVEMBER_PAYMENTS;

const MONTH: AskRes = {
  answer:
    'Bulan ini pembayaran masuk di kedua toko sebesar **Rp 20.330.000**.\n[[S1]]\n' +
    '- Hari terbanyak **27 November**, Rp 1.305.000.\n' +
    '- Pada 7 dan 21 November tidak ada pembayaran.',
  sources: figures([
    {
      measure: 'money.payments',
      unit: 'rupiah',
      from: '2026-11-01',
      to: '2026-11-30',
      by: 'day',
      stores: BOTH,
      rows: PAYMENT_DAYS.flatMap((value, index) => {
        const day = `2026-11-${String(index + 1).padStart(2, '0')}`;
        return value === 0 ? [] : [{ key: day, label: day, value }];
      }),
      total: PAYMENT_DAYS.reduce((sum, value) => sum + value, 0),
    },
  ]),
  followUps: ['Bagaimana dengan bulan lalu?', 'Berapa pembayaran masuk per toko?'],
};

/** A month's store costs by category, as an owner asks "untuk apa saja". */
const COSTS: AskRes = {
  answer: 'Biaya kedua toko bulan ini **Rp 4.385.000**, terbesar untuk **listrik & air**.\n[[S1]]',
  sources: figures([
    {
      measure: 'money.costs',
      unit: 'rupiah',
      from: '2026-11-01',
      to: '2026-11-30',
      by: 'category',
      stores: BOTH,
      rows: [
        { key: 'utilities', label: 'Listrik & air', value: 1_850_000 },
        { key: 'transport', label: 'Bensin & transportasi', value: 1_120_000 },
        { key: 'meals', label: 'Makan & minum', value: 760_000 },
        { key: 'supplies', label: 'ATK & kebersihan', value: 410_000 },
        { key: '', label: 'Lainnya', value: 245_000 },
      ],
      total: 4_385_000,
    },
  ]),
  followUps: ['Biaya mana yang paling naik dari bulan lalu?', 'Berapa uang masuk lain bulan ini?'],
};

/** A month's parts used, by part. */
const PARTS: AskRes = {
  answer: 'Sparepart yang paling banyak terpakai bulan ini **LCD iPhone 11**, 18 buah.\n[[S1]]',
  sources: figures([
    {
      measure: 'inventory.used',
      unit: 'count',
      from: '2026-11-01',
      to: '2026-11-30',
      by: 'item',
      stores: BOTH,
      rows: [
        { key: 'i-1', label: 'LCD iPhone 11', value: 18 },
        { key: 'i-2', label: 'Baterai Samsung A55', value: 14 },
        { key: 'i-3', label: 'Konektor cas Type-C', value: 11 },
        { key: 'i-4', label: 'LCD Xiaomi Redmi Note 10/10S OEM + frame', value: 9 },
        { key: '*', label: '12 sparepart lain', value: 44 },
      ],
      total: 96,
    },
  ]),
  followUps: [
    'Berapa stok baterai Samsung A55 sekarang?',
    'Sparepart apa yang paling banyak terpakai bulan lalu?',
  ],
};

/** Stock on hand of one part in each store, as the owner named it. */
const STOCK: AskRes = {
  answer: 'Ada **14 LCD iPhone 11** di stok: 9 di Toko Sorong Kota dan 5 di Toko Abepura.\n[[S1]]',
  sources: figures([
    {
      measure: 'inventory.stock',
      unit: 'count',
      from: '2026-11-30',
      to: '2026-11-30',
      by: 'store',
      stores: BOTH,
      filter: { part: 'LCD iPhone 11' },
      snapshot: true,
      rows: [
        { key: STORE, label: 'Toko Sorong Kota', value: 9 },
        { key: STORE_2, label: 'Toko Abepura', value: 5 },
      ],
      total: 14,
    },
  ]),
  followUps: [
    'Berapa LCD iPhone 11 yang terpakai bulan ini?',
    'Berapa tagihan supplier bulan ini?',
  ],
};

const at = (day: number, hour = 10): number => storeTime(2026, 11, day, hour, 0);
const SORONG = { storeId: STORE, storeName: 'Toko Sorong Kota' };
const ABEPURA = { storeId: STORE_2, storeName: 'Toko Abepura' };

/** The servisan that are late, as a list each of which opens. */
const LATE: AskRes = {
  answer:
    'Ada **7 servisan** yang terlambat, paling lama milik **Yohanis Wenda** yang masuk 12 November.\n' +
    '[[S1]]\nEmpat di antaranya masih menunggu sparepart.',
  sources: [
    {
      ref: 'S1',
      kind: 'repairs',
      found: 7,
      rows: (
        [
          // The repair demo's first servisan: it opens on this device.
          [
            't-1',
            'K7Q-0012',
            'Yohanis Wenda',
            'Samsung Galaxy A14',
            'Ganti LCD',
            12,
            450_000,
            250_000,
            SORONG,
          ],
          [
            'x-2',
            'K7Q-0019',
            'Maria Rumbiak',
            'iPhone 11',
            'Ganti baterai, Ganti kaca belakang',
            14,
            850_000,
            0,
            SORONG,
          ],
          [
            'x-3',
            'S1A-0104',
            'Agus Pramono',
            'Xiaomi Redmi Note 10',
            'Konektor cas',
            15,
            175_000,
            175_000,
            ABEPURA,
          ],
          [
            'x-4',
            'S1A-0107',
            'Siti Nurhaliza Wulandari',
            'Vivo Y12',
            'Ganti LCD',
            17,
            320_000,
            320_000,
            ABEPURA,
          ],
          ['x-5', 'K7Q-0023', 'Petrus Kambu', 'Oppo A5s', 'Mati total', 18, null, null, SORONG],
          [
            'x-6',
            'K7Q-0025',
            'Dewi',
            'Samsung Galaxy A55',
            'Ganti baterai',
            19,
            380_000,
            0,
            SORONG,
          ],
          [
            'x-7',
            'S1A-0111',
            'Yakob Mandacan',
            'iPhone XR',
            'Ganti LCD',
            20,
            900_000,
            500_000,
            ABEPURA,
          ],
        ] as const
      ).map(([id, ticketNumber, customerName, device, work, day, total, owed, store], i) => ({
        id,
        ...store,
        ticketNumber,
        customerName,
        device,
        work,
        status: i % 2 === 0 ? 'waiting_for_parts' : 'in_repair',
        late: true,
        technicianName: i === 4 ? null : i % 2 === 0 ? 'Andi' : 'Budi Santoso',
        receivedAt: at(day),
        returnedAt: null,
        total,
        owed,
      })),
    },
  ],
  followUps: ['Sparepart apa yang ditunggu?', 'Siapa teknisi yang paling banyak terlambat?'],
};

/** A report beside its reading, and what customers still owe behind "Belum lunas (4)". */
const PROFIT: AskRes = {
  answer:
    'Usaha bulan ini **naik** dibanding bulan lalu:\n' +
    '- Pembayaran masuk **Rp 20.330.000**, naik 12%.\n' +
    '- Laba **Rp 8.270.000**, naik 5%. Laba Toko Abepura turun 5%.\n' +
    '- Empat pelanggan belum membayar **Rp 1.645.000**.\n[[S1]]',
  sources: [
    {
      ref: 'S1',
      kind: 'report',
      report: 'stores',
      from: '2026-11-01',
      to: '2026-11-30',
      beforeFrom: '2026-10-02',
      beforeTo: '2026-10-31',
      stores: BOTH,
      tables: [
        {
          id: 'stores',
          columns: [
            { id: 'store', unit: 'text', compares: false },
            { id: 'payments', unit: 'rupiah', compares: true },
            { id: 'profit', unit: 'rupiah', compares: true },
            { id: 'returned', unit: 'count', compares: true },
          ],
          rows: [
            {
              key: STORE,
              label: 'Toko Sorong Kota',
              values: [12_480_000, 5_310_000, 214],
              before: [10_900_000, 4_720_000, 198],
            },
            {
              key: STORE_2,
              label: 'Toko Abepura',
              values: [7_850_000, 2_960_000, 141],
              before: [7_250_000, 3_120_000, 141],
            },
          ],
          total: {
            key: 'total',
            label: '',
            term: 'total',
            values: [20_330_000, 8_270_000, 355],
            before: [18_150_000, 7_840_000, 339],
          },
          snapshot: false,
        },
      ],
    },
    {
      ref: 'S2',
      kind: 'owing',
      found: 4,
      rows: [
        {
          id: 'o-1',
          customerName: 'Yohanis Wenda',
          owed: 650_000,
          records: [
            {
              kind: 'repair',
              id: 't-1',
              ...SORONG,
              number: 'K7Q-0012',
              owed: 250_000,
              since: at(12),
            },
            {
              kind: 'sale',
              id: 's-9',
              ...ABEPURA,
              number: 'J2B-0031',
              owed: 400_000,
              since: at(3),
            },
          ],
        },
        {
          id: 'o-2',
          customerName: 'Yakob Mandacan',
          owed: 500_000,
          records: [
            {
              kind: 'repair',
              id: 'x-7',
              ...ABEPURA,
              number: 'S1A-0111',
              owed: 500_000,
              since: at(20),
            },
          ],
        },
        ...(
          [
            ['o-3', 'x-4', 'Siti Nurhaliza Wulandari', 'S1A-0107', 320_000, 17],
            ['o-4', 'x-3', 'Agus Pramono', 'S1A-0104', 175_000, 15],
          ] as const
        ).map(([id, repair, customerName, number, owed, day]) => ({
          id,
          customerName,
          owed,
          records: [
            { kind: 'repair' as const, id: repair, ...ABEPURA, number, owed, since: at(day) },
          ],
        })),
      ],
    },
  ],
  followUps: ['Mengapa laba Toko Abepura turun?', 'Bagaimana dengan bulan lalu?'],
};

/** The demo's "today": the end of the month the canned answers cover. */
export const DEMO_TODAY = '2026-11-30';

/** Every canned figure, so a saved chart in the demo opens with one of them. */
const FIGURES: readonly MeasureRes[] = [ANSWER, MONTH, COSTS, PARTS, STOCK].flatMap((one) =>
  figuresOf(one),
);

/** What it says of any photo sent to it. */
const DEMO_PHOTO_ANSWER: AskRes = {
  answer:
    'Ini nota **Sumber Jaya Sparepart** tanggal 28 November, totalnya **Rp\u00a01.250.000**: 5 LCD Samsung A14 dan 3 baterai Vivo Y12. Tanggal jatuh temponya tidak terbaca di foto.',
  sources: [],
  followUps: ['Apakah nota ini sudah dicatat?', 'Berapa stok LCD Samsung A14 sekarang?'],
};

/** A price list of theirs, held against what was paid last. */
const demoFilePrice = (
  at: number,
  title: string,
  row: string,
  fileRp: number,
  boughtRp: number,
  status: string,
  sure = true,
): AskEntry => ({
  id: `demo-file-${String(at)}`,
  storeId: DEMO_SORONG.id,
  storeName: DEMO_SORONG.name,
  title,
  customerName: null,
  at: Date.UTC(2026, 10, 30 - at * 4),
  value: null,
  status: {
    text: sure ? status : `${status}, jika barangnya sama`,
    alert: sure && fileRp > boughtRp,
    trend: fileRp > boughtRp ? 'up' : 'down',
    ...(fileRp < boughtRp ? { good: true } : {}),
  },
  facts: [...(row.toLowerCase() === title.toLowerCase() ? [] : [`Di dokumen: ${row}`])],
  lines: [],
  figures: [
    { label: 'Harga beli terakhir', value: boughtRp, unit: 'rp' },
    { label: 'Harga di dokumen', value: fileRp, unit: 'rp' },
  ],
  record: null,
});
const demoFileAnswer = (name: string): AskRes => ({
  answer:
    'Dari 48 barang di daftar ini, 31 ada di toko Anda. **5 naik**, 2 turun, dan 24 tetap. Yang paling naik **LCD Samsung A14**, dari Rp\u00a0170.000 menjadi Rp\u00a0185.000.\n[[S1]]',
  sources: [
    {
      ref: 'S1',
      kind: 'filePrices',
      about: name,
      found: 7,
      rows: [
        demoFilePrice(
          1,
          'LCD Samsung A14 OEM',
          'LCD SAMSUNG A14 OEM',
          185_000,
          170_000,
          'Naik 8,8%',
        ),
        demoFilePrice(2, 'LCD iPhone 11', 'LCD IP 11 INCELL', 640_000, 700_000, 'Turun 8,6%'),
        demoFilePrice(3, 'Baterai Vivo Y12', 'BATRE VIVO Y12', 105_000, 100_000, 'Naik 5%'),
        demoFilePrice(
          4,
          'LCD Xiaomi Redmi Note 10',
          'LCD REDMI NOTE 10 4G/5G',
          265_000,
          255_000,
          'Naik 3,9%',
          false,
        ),
      ],
    },
  ],
  followUps: ['Barang mana yang tidak ada di toko?', 'Bandingkan dengan harga jual'],
});

interface DemoConversation {
  readonly id: string;
  updatedAt: number;
  readonly turns: {
    readonly id: string;
    readonly question: string;
    readonly res: AskRes;
    readonly summary?: SummaryRes;
    readonly reminded?: true;
    readonly photos?: readonly string[];
    readonly files?: readonly AskedFile[];
  }[];
}

/** The demo's store day: one refund well past the usual, two servisan late, a slow Toko Sorong Kota. */
const DEMO_SORONG = { id: '01920000-0000-7000-8000-000000000001', name: 'Toko Sorong Kota' };
const DEMO_ABEPURA = { id: '01920000-0000-7000-8000-000000000002', name: 'Toko Abepura' };

/** The changes a finding of the weekly check was read in: servisan entered twice, then cancelled. */
const demoChange = (
  at: number,
  store: { readonly id: string; readonly name: string },
  title: string,
  customerName: string,
  by: string,
  note?: string,
): AskEntry => ({
  id: `demo-change-${store.name}-${String(at)}`,
  storeId: store.id,
  storeName: store.name,
  title,
  customerName,
  at: Date.UTC(2026, 10, 27, 5, 40 - at * 7),
  value: null,
  status: null,
  facts: [`Oleh ${by}`, ...(note === undefined ? [] : [`Catatan: ${note}`])],
  lines: [],
  figures: [],
  record: null,
});
const DEMO_COPIED = ['Yohana Wenda', 'Markus Rumbiak', 'Siti Aminah', 'Bapak Yulianus Kogoya'];

const DEMO_WEEK_MORE = [
  [
    DEMO_SORONG,
    'Laci kurang Rp 150.000 pada 5 malam',
    'Selisihnya selalu sama. Cek hitungan Kas malam bersama yang bertugas.',
    'Kas dihitung',
  ],
  [
    DEMO_ABEPURA,
    '9 servisan diambil sebelum dibayar, biasanya 1',
    'Semuanya diambil pada 26 November. Cek apakah pembayarannya belum dicatat.',
    'Servisan diambil',
  ],
  [
    DEMO_SORONG,
    'Harga ganti LCD 25% di bawah biasanya',
    'Ada 6 servisan dengan harga lebih rendah dari HP yang sama. Cek apakah ada potongan harga.',
    'Servisan diterima',
  ],
  [
    DEMO_ABEPURA,
    '12 koreksi stok, biasanya 2',
    'Kebanyakan mengurangi kabel data dan tempered glass. Hitung ulang keduanya di rak.',
    'Stok dikoreksi',
  ],
  [
    DEMO_SORONG,
    '7 HP belum diambil lebih dari 60 hari',
    'Biasanya paling lama 21 hari. Hubungi pelanggannya.',
    'Servisan selesai',
  ],
] as const;

const DEMO_WEEK: NonNullable<SummaryRes['week']> = {
  from: '2026-11-23',
  to: '2026-11-29',
  findings: [
    {
      id: '01920000-0000-7000-8000-0000000af101',
      storeId: DEMO_SORONG.id,
      title: '31 servisan dibatalkan, biasanya 7',
      text: 'Pada 27 November banyak servisan dicatat dua kali, lalu salinannya dibatalkan. Cek apakah setiap HP hanya punya satu tagihan.',
      sources: [
        {
          ref: 'S1',
          kind: 'changes',
          about: 'Servisan dibatalkan',
          found: 31,
          rows: Array.from({ length: 12 }, (_, at) =>
            demoChange(
              at,
              DEMO_SORONG,
              `Servisan dibatalkan: K7Q-0${String(412 - at)}`,
              DEMO_COPIED[at % DEMO_COPIED.length]!,
              at % 3 === 0 ? 'Maria Kogoya' : 'Yosua Wonda',
            ),
          ),
        },
        {
          ref: 'S2',
          kind: 'changes',
          about: 'Servisan diterima',
          found: 27,
          rows: Array.from({ length: 6 }, (_, at) =>
            demoChange(
              at + 12,
              DEMO_SORONG,
              `Servisan diterima: K7Q-0${String(412 - at)}`,
              DEMO_COPIED[at % DEMO_COPIED.length]!,
              'Yosua Wonda',
            ),
          ),
        },
      ],
      verdict: null,
    },
    {
      id: '01920000-0000-7000-8000-0000000af102',
      storeId: DEMO_ABEPURA.id,
      title: 'Baterai tidak ada di rak pada 4 servisan',
      text: 'Stoknya masih tercatat 4 di Bolusi. Hitung ulang baterai Vivo Y12 di rak.',
      sources: [
        {
          ref: 'S1',
          kind: 'changes',
          about: 'Servisan diterima',
          found: 4,
          rows: DEMO_COPIED.map((name, at) =>
            demoChange(
              at,
              DEMO_ABEPURA,
              `Servisan diterima: A3D-0${String(208 - at)}`,
              name,
              'Siti Rahayu',
              'part tidak ada di rak padahal di Bolusi masih 4',
            ),
          ),
        },
      ],
      verdict: null,
    },
    {
      id: '01920000-0000-7000-8000-0000000af103',
      storeId: null,
      title: 'Servisan masuk turun 25% dalam setengah tahun',
      text: 'Turunnya sedikit demi sedikit di semua toko. Bandingkan harga servis Anda dengan toko lain di sekitar.',
      sources: [
        {
          ref: 'S1',
          kind: 'changes',
          about: 'Servisan diterima',
          found: 6,
          rows: [212, 226, 231, 254, 268, 283].map((value, at) => ({
            ...demoChange(at, { id: '', name: 'Semua toko' }, '', '', ''),
            title: ['November', 'Oktober', 'September', 'Agustus', 'Juli', 'Juni'][at]!,
            customerName: null,
            at: null,
            value: { value, unit: 'count' as const },
            facts: [],
          })),
        },
      ],
      verdict: null,
    },
    ...DEMO_WEEK_MORE.map(([store, title, text, about], n) => ({
      id: `01920000-0000-7000-8000-0000000af10${String(n + 4)}`,
      storeId: store.id,
      title,
      text,
      sources: [
        {
          ref: 'S1',
          kind: 'changes' as const,
          about,
          found: 4,
          rows: DEMO_COPIED.map((name, at) =>
            demoChange(at + n, store, `${about}: ${String(4 - at)}`, name, 'Maria Kogoya'),
          ),
        },
      ],
      verdict: null,
    })),
  ],
  unchecked: 2,
};

const DEMO_SUMMARY: SummaryRes = {
  week: DEMO_WEEK,
  day: DEMO_TODAY,
  findings: [
    {
      id: '01920000-0000-7000-8000-0000000af001',
      storeId: DEMO_SORONG.id,
      text: 'Servisan masuk turun tiga hari berturut-turut (9, 5, lalu 2). Perlu dicek apakah toko buka seperti biasa.',
      sources: [
        {
          measure: 'repair.received',
          unit: 'count',
          from: '2026-11-28',
          to: DEMO_TODAY,
          by: 'day',
          stores: [DEMO_SORONG],
          scoped: true,
          rows: [
            { key: '2026-11-28', label: '28 Nov', value: 9 },
            { key: '2026-11-29', label: '29 Nov', value: 5 },
            { key: DEMO_TODAY, label: '30 Nov', value: 2 },
          ],
          total: 16,
        },
      ],
      aboutStaff: false,
      verdict: null,
    },
    {
      id: '01920000-0000-7000-8000-0000000af002',
      storeId: DEMO_ABEPURA.id,
      text: 'Pengembalian dana hari ini datang dari satu servisan yang sudah dibayar lunas 2 hari lalu. Perlu dicek alasannya.',
      sources: [
        {
          measure: 'money.refunds',
          unit: 'rupiah',
          from: DEMO_TODAY,
          to: DEMO_TODAY,
          by: 'total',
          stores: [DEMO_ABEPURA],
          scoped: true,
          rows: [{ key: 'total', label: 'Total', value: 750_000 }],
          total: 750_000,
        },
      ],
      aboutStaff: false,
      verdict: null,
    },
  ],
  stores: [
    {
      id: '01920000-0000-7000-8000-000000000001',
      name: 'Toko Sorong Kota',
      figures: [
        {
          measure: 'repair.received',
          unit: 'count',
          value: 2,
          usual: { median: 9, low: 3, high: 16 },
          stands: 'low',
        },
        {
          measure: 'repair.returned',
          unit: 'count',
          value: 5,
          usual: { median: 7, low: 1, high: 13 },
          stands: null,
        },
        {
          measure: 'repair.cancelled',
          unit: 'count',
          value: 0,
          usual: { median: 0, low: 0, high: 3 },
          stands: null,
        },
        {
          measure: 'money.payments',
          unit: 'rupiah',
          value: 1_850_000,
          usual: { median: 2_400_000, low: 600_000, high: 4_200_000 },
          stands: null,
        },
        {
          measure: 'money.refunds',
          unit: 'rupiah',
          value: 0,
          usual: { median: 0, low: 0, high: 300_000 },
          stands: null,
        },
        {
          measure: 'money.costs',
          unit: 'rupiah',
          value: 75_000,
          usual: { median: 50_000, low: 0, high: 350_000 },
          stands: null,
        },
      ],
      checks: [
        { measure: 'repair.late', value: 0 },
        { measure: 'inventory.low', value: 1 },
      ],
    },
    {
      id: '01920000-0000-7000-8000-000000000002',
      name: 'Toko Abepura',
      figures: [
        {
          measure: 'repair.received',
          unit: 'count',
          value: 12,
          usual: { median: 11, low: 3, high: 19 },
          stands: null,
        },
        {
          measure: 'repair.returned',
          unit: 'count',
          value: 9,
          usual: { median: 10, low: 2, high: 18 },
          stands: null,
        },
        {
          measure: 'repair.cancelled',
          unit: 'count',
          value: 1,
          usual: { median: 0, low: 0, high: 3 },
          stands: null,
        },
        {
          measure: 'money.payments',
          unit: 'rupiah',
          value: 3_450_000,
          usual: { median: 3_100_000, low: 775_000, high: 5_425_000 },
          stands: null,
        },
        {
          measure: 'money.refunds',
          unit: 'rupiah',
          value: 750_000,
          usual: { median: 0, low: 0, high: 300_000 },
          stands: 'high',
        },
        {
          measure: 'money.costs',
          unit: 'rupiah',
          value: 120_000,
          usual: { median: 80_000, low: 0, high: 380_000 },
          stands: null,
        },
      ],
      checks: [
        { measure: 'repair.late', value: 2 },
        { measure: 'inventory.low', value: 0 },
      ],
    },
  ],
};

const DEMO_SUMMARY_ANSWER = [
  'Perlu perhatian:',
  '- Toko Sorong Kota: hanya 2 servisan masuk, biasanya sekitar 9.',
  '- Toko Sorong Kota: 1 barang perlu dipesan.',
  '- Toko Abepura: pengembalian dana Rp\u00a0750.000, biasanya paling banyak Rp\u00a0300.000.',
  '- Toko Abepura: 2 servisan terlambat.',
  '',
  'Toko Sorong Kota: 2 servisan masuk, 5 diambil, pembayaran Rp\u00a01.850.000.',
  'Toko Abepura: 12 servisan masuk, 9 diambil, pembayaran Rp\u00a03.450.000.',
].join('\n');

/** The store the demo device is at. */
/** A screen of the demo's own price list (repair price-demo), its price raised by a tenth. */
const screenPrice = (
  priceId: string,
  gradeId: string | null,
  grade: string | null,
  beforeRp: number,
  [brand = '', ...models]: readonly string[],
) => ({
  priceId,
  typeId: 'screen',
  gradeId,
  name: grade === null ? 'Ganti layar' : `Ganti layar (${grade})`,
  models: models.map((model) => ({ brand, model })),
  beforeRp,
  afterRp: Math.round((beforeRp * 1.1) / 1_000) * 1_000,
});
const DEMO_SCREEN_PRICES = [
  screenPrice('p-1', 'original', 'Original', 450000, [
    'Samsung',
    'Galaxy A12',
    'Galaxy A12s',
    'Galaxy M12',
  ]),
  screenPrice('p-2', 'kw', 'KW', 275000, ['Samsung', 'Galaxy A12', 'Galaxy A12s', 'Galaxy M12']),
  screenPrice('p-3', 'original', 'Original', 520000, ['Samsung', 'Galaxy A14', 'Galaxy A14 5G']),
  screenPrice('p-4', 'original', 'Original', 380000, [
    'Samsung',
    'Galaxy A04',
    'Galaxy A04s',
    'Galaxy A04e',
  ]),
  screenPrice('p-5', 'original', 'Original', 650000, ['Xiaomi', 'Redmi Note 10', 'Redmi Note 10S']),
  screenPrice('p-6', 'kw', 'KW', 350000, ['Xiaomi', 'Redmi Note 10', 'Redmi Note 10S']),
  screenPrice('p-7', null, null, 250000, ['Xiaomi', 'Redmi 9A', 'Redmi 9C', 'Redmi 10A']),
  screenPrice('p-8', 'original', 'Original', 400000, ['Oppo', 'A16', 'A16s', 'A16k', 'A54s']),
];

const DEMO_DRAFT_STORE = { id: STORE, name: 'Toko Sorong Kota' };

/** The canned answer a question gets; "servisan" alone it asks back. */
function demoAnswer(question: string): AskRes {
  const records = demoRecordAnswer(question);
  if (records !== null) return records;
  if (/^\s*servisan\s*\??\s*$/i.test(question)) {
    return {
      answer: 'Servisan mana yang Anda maksud?',
      sources: [],
      choices: [
        { label: 'Masuk minggu ini', why: 'Baru diterima di toko' },
        { label: 'Masih di toko', why: 'Belum diserahkan ke pelanggan' },
        { label: 'Dibatalkan bulan ini', why: 'Tidak jadi dikerjakan' },
      ],
    };
  }
  if (/^\s*catat .+, (terus|dan) ingatkan/i.test(question)) {
    const { drafts } = demoAnswer('catat listrik 300 ribu');
    return {
      answer: 'Sudah saya siapkan 2 hal. Periksa satu per satu.',
      sources: [],
      drafts,
      moreDrafts: (demoAnswer('setiap senin').drafts ?? []).map((draft) => ({
        ...draft,
        id: '01920000-0000-7000-8000-000000120001',
      })),
    };
  }
  if (/^\s*catat/i.test(question)) {
    return {
      answer: 'Sudah saya siapkan. Periksa dulu isinya.',
      sources: [],
      drafts: [
        {
          kind: 'money.cost',
          amountRp: 350_000,
          reason: 'Token listrik',
          categoryId: 'utilities',
          categoryName: 'Listrik & air',
          store: DEMO_DRAFT_STORE,
        },
      ],
    };
  }
  if (/cara|di mana/i.test(question) && /printer/i.test(question)) {
    return {
      answer: [
        'Ketuk foto profil Anda, lalu **Pengaturan**, lalu **HP ini**.',
        '[[S1]]',
        '1. Tekan **Printer struk**.',
        '2. Pilih printer Anda.',
        '3. Tekan **Cetak contoh** untuk mencoba.',
      ].join('\n'),
      sources: [{ ref: 'S1', kind: 'screen', screen: 'device' }],
      followUps: [],
    };
  }
  if (/retur/i.test(question) && /cara|di mana/i.test(question)) {
    return {
      answer: [
        'Buka **Barang**, lalu **Belanja**, lalu **Retur**.',
        '[[S1]]',
        '1. Tekan **Retur baru**.',
        '2. Pilih supplier dan barangnya.',
        '3. Isi **Alasan retur**.',
        '4. Tekan **Kirim retur**.',
      ].join('\n'),
      sources: [{ ref: 'S1', kind: 'screen', screen: 'supplierReturns' }],
      followUps: [
        'Retur mana yang belum diganti supplier?',
        'Berapa nilai barang yang diretur bulan ini?',
      ],
    };
  }
  if (/^\s*setiap senin/i.test(question)) {
    return {
      answer: 'Begini pengingatnya. Aktifkan jika sudah benar.',
      sources: [],
      drafts: [
        {
          kind: 'assistant.reminder',
          title: 'Pembayaran masuk minggu lalu',
          when: { on: 'week', days: [1], at: '08:00' },
          ask: 'Berapa pembayaran masuk minggu lalu per toko, dibanding minggu sebelumnya?',
          stores: null,
        },
      ],
    };
  }
  if (/^\s*kabari (jika|kalau)\b/i.test(question)) {
    return {
      answer: 'Begini pengingatnya. Aktifkan jika sudah benar.',
      sources: [],
      drafts: [
        {
          kind: 'assistant.reminder',
          title: 'Pengembalian dana besar',
          when: { on: 'record', record: 'refund', fromRp: 500_000 },
          ask: null,
          stores: [DEMO_SORONG],
        },
      ],
    };
  }
  if (/^\s*naikkan harga/i.test(question)) {
    return {
      answer: 'Begini perubahan harganya. Simpan jika sudah benar.',
      sources: [],
      drafts: [
        {
          kind: 'repair.prices',
          of: 'business',
          rows: DEMO_SCREEN_PRICES,
          apart: ['Toko Abepura'],
          store: DEMO_DRAFT_STORE,
        },
      ],
    };
  }
  if (/^\s*harga reseller/i.test(question)) {
    return {
      answer: 'Begini perubahan harganya. Simpan jika sudah benar.',
      sources: [],
      drafts: [
        {
          kind: 'sales.prices',
          of: 'business',
          rows: [
            {
              itemId: 'item-demo-titip-kabel',
              productId: null,
              name: 'Kabel data Vivan Type-C 1 m',
              categoryId: 'c-reseller',
              categoryName: 'Reseller',
              beforeRp: 23_000,
              afterRp: 28_000,
            },
          ],
          apart: [],
          store: DEMO_DRAFT_STORE,
        },
      ],
    };
  }
  if (/^\s*servisan baru/i.test(question)) {
    return {
      answer: 'Sudah saya siapkan. Periksa, lalu tambahkan foto HP.',
      sources: [],
      drafts: [
        {
          kind: 'repair.intake',
          customerName: 'Yohana Rumbiak',
          customerPhone: '0812 3456 7890',
          brand: 'Samsung',
          model: 'Galaxy A14',
          color: 'Hitam',
          complaint: 'Layar retak, sentuhan tidak merespons',
          repairs: [
            { typeId: 'screen', name: 'Ganti layar', gradeId: 'original', gradeName: 'Original' },
          ],
          priceRp: 450_000,
          downPaymentRp: 100_000,
          store: DEMO_DRAFT_STORE,
        },
      ],
    };
  }
  if (/^\s*pesan/i.test(question)) {
    return {
      answer: 'Sudah saya siapkan. Periksa dulu jumlahnya.',
      sources: [],
      drafts: [
        {
          kind: 'purchasing.order',
          // The demo's own supplier and parts (purchasing and inventory demos).
          supplierId: 'sup-1',
          supplierName: 'Sumber Jaya Sparepart',
          lines: [
            {
              itemId: 'item-1',
              name: 'LCD Samsung Galaxy A14/A14 5G Original + frame',
              qty: 5,
            },
          ],
          unmatched: ['2 × LCD iPhone 11', '3 × baterai Vivo Y12'],
          store: DEMO_DRAFT_STORE,
        },
      ],
    };
  }
  if (/^\s*suruh/i.test(question)) {
    return {
      answer: 'Ini tugasnya. Kirim jika sudah benar.',
      sources: [],
      drafts: [
        {
          kind: 'chat.task',
          assigneeId: DEMO_CHAT_ANI,
          assigneeName: 'Ani Wijayanti',
          assigneeStore: 'Toko Sorong',
          text: 'Tolong hitung stok LCD di etalase, lalu catat yang kurang di Barang.',
          dueDay: storeDayOf(Date.now() + 86_400_000),
        },
      ],
    };
  }
  if (/^\s*kirim/i.test(question)) {
    return {
      answer: 'Sudah saya siapkan. Periksa dulu jumlahnya.',
      sources: [],
      drafts: [
        {
          kind: 'inventory.transfer',
          // The inventory demo's own store and parts.
          toStoreId: 'store-manokwari',
          toStoreName: 'Toko Manokwari',
          lines: [
            {
              itemId: 'item-1',
              name: 'LCD Samsung Galaxy A14/A14 5G Original + frame',
              // One more than the demo's stock of it.
              qty: 2,
            },
            { itemId: 'item-10', name: 'LCD Oppo A57/A57s Original + frame', qty: 2 },
          ],
          unmatched: ['1 × baterai Vivo Y12'],
          store: DEMO_DRAFT_STORE,
        },
      ],
    };
  }
  if (/^\s*kabari/i.test(question)) {
    return {
      answer: 'Sudah saya tulis. Periksa dulu pesannya.',
      sources: [],
      drafts: [
        {
          kind: 'repair.message',
          // The repair demo's first servisan.
          ticketId: 't-1',
          ticketNumber: 'K7Q-0012',
          customerName: 'Yohanis Wenda',
          device: 'Samsung Galaxy A14',
          note: 'LCD pengganti masih dalam pengiriman dari supplier. Kami akan mengabari Anda setelah HP selesai diperbaiki.',
        },
      ],
    };
  }
  if (/terlambat/i.test(question)) return LATE;
  if (/usaha|untung|laba/i.test(question)) return PROFIT;
  if (/stok/i.test(question)) return STOCK;
  if (/pembayaran.*bulan/i.test(question)) return MONTH;
  if (/biaya/i.test(question)) return COSTS;
  if (/sparepart/i.test(question)) return PARTS;
  return ANSWER;
}

/**
 * Answers every question with one week of two stores, but for those `demoAnswer` knows.
 * Beranda starts with `charts` saved (the month's payments, the costs), or none.
 */
export function createDemoAssistantControls({
  charts = 'some',
  today = DEMO_TODAY,
  ahead: aheadKind = 'short',
  booksOnly = false,
}: {
  readonly charts?: 'some' | 'none';
  /** The store day Beranda and Laporan are read on. */
  readonly today?: string;
  /** What Perkiraan uang finds. */
  readonly ahead?: DemoAhead;
  /** Laporan as an accountant reads it: nothing to change, and nothing behind a figure. */
  readonly booksOnly?: boolean;
} = {}): AssistantControls & OverviewControls {
  let next = 0;
  let saved: { id: string; spec: ChartSpec }[] =
    charts === 'none'
      ? []
      : [MONTH, COSTS].map((res) => ({
          id: `01920000-0000-7000-8000-0000000c000${String((next += 1))}`,
          spec: chartSpec(figuresOf(res)[0] as MeasureRes, DEMO_TODAY),
        }));
  const asRead = (res: ReportRes, journal: boolean): ReportRes => {
    const read = booksOnly ? withBooksOnly(res) : res;
    return journal ? withDemoJournal(read) : read;
  };
  let turns = 0;
  // Tutup bulan: the months closed, oldest first, changed as the owner closes or reopens one.
  const cardsOf = (period: OverviewPeriod, storeId: string | null) =>
    today === DEMO_TODAY
      ? demoOverview(period, storeId)
      : asReported(demoOverview(period, storeId, today), storeId);
  let closed = DEMO_CLOSED_MONTHS;
  // Pajak: off until the owner turns it on.
  // An accountant only reads Pajak, so the owner has already turned it on.
  let tax: TaxSettings | null = booksOnly ? { form: 'personalPt', pkp: false } : null;
  let aheadSettings: AheadSettings = { payday: 1, safe: 5_000_000 };
  const demoTurnId = () =>
    `01920000-0000-7000-8000-0000000e${String((turns += 1)).padStart(4, '0')}`;
  // Conversations live in memory, newest first, two kept from earlier days.
  const now = Date.now();
  // News comes in the day (WIT): this morning's, or yesterday's before it.
  const morning = Date.parse(storeDayOf(now)) + 15 * 60_000;
  const toldAt = morning < now ? morning : morning - 86_400_000;
  const conversations: DemoConversation[] = [
    {
      id: '01920000-0000-7000-8000-0000000a0003',
      updatedAt: toldAt,
      turns: [
        {
          id: demoTurnId(),
          question: 'Pengembalian dana besar',
          reminded: true,
          res: {
            answer: 'Pengembalian dana **Rp\u00a0650.000**, S1A-0098, di Toko Sorong Kota.',
            sources: [],
            followUps: [
              'Berapa pengembalian dana bulan ini?',
              'Apa saja pengembalian dana minggu ini?',
            ],
          },
        },
      ],
    },
    {
      id: '01920000-0000-7000-8000-0000000a0002',
      updatedAt: now - 86_400_000,
      turns: [{ id: demoTurnId(), question: 'Berapa pembayaran masuk bulan ini?', res: MONTH }],
    },
    {
      id: '01920000-0000-7000-8000-0000000a0001',
      updatedAt: now - 3 * 86_400_000,
      turns: [
        { id: demoTurnId(), question: 'Biaya toko bulan ini untuk apa saja?', res: COSTS },
        {
          id: demoTurnId(),
          question: 'Sparepart apa yang paling banyak terpakai bulan ini?',
          res: PARTS,
        },
      ],
    },
  ];
  /** The photos sent with its questions, as the server keeps them. */
  const demoPhotos = new Map<string, string>();
  const conversationRes = (one: DemoConversation) => ({
    id: one.id,
    title: one.turns[0]?.question ?? '',
    turns: one.turns.map((turn) => ({
      id: turn.id,
      question: turn.question,
      answer: turn.res.answer,
      sources: turn.res.sources,
      today: DEMO_TODAY,
      followUps: turn.res.followUps ?? [],
      ...(turn.res.choices === undefined ? {} : { choices: turn.res.choices }),
      ...(turn.res.drafts === undefined ? {} : { drafts: turn.res.drafts }),
      ...(turn.res.remembered === undefined
        ? {}
        : {
            remembered: turn.res.remembered.filter((one) =>
              memories.some((kept) => kept.id === one.id),
            ),
          }),
      ...(turn.photos === undefined ? {} : { photos: [...turn.photos] }),
      ...(turn.files === undefined ? {} : { files: [...turn.files] }),
      ...(turn.summary === undefined ? {} : { summary: turn.summary }),
      ...(turn.reminded === undefined ? {} : { reminded: turn.reminded }),
      helpful: null,
      askedAt: one.updatedAt,
    })),
  });
  // What it remembers, newest first: one from earlier, and what "ingat …" adds.
  let memories: MemoriesRes['memories'] = [
    {
      id: '01920000-0000-7000-8000-0000000f0001',
      text: 'Jika toko tidak disebut, yang dimaksud adalah Toko Sorong Kota.',
      keptAt: now - 2 * 86_400_000,
      forgettable: true,
    },
    {
      id: '01920000-0000-7000-8000-0000000f0002',
      text: 'Anda biasanya bertanya tentang uang masuk per minggu.',
      keptAt: now - 86_400_000,
      habitTimes: 4,
      fresh: true,
      forgettable: true,
    },
    {
      id: '01920000-0000-7000-8000-0000000f0003',
      text: 'Toko Abepura tutup setiap hari Minggu.',
      keptAt: now - 86_400_000,
      shared: true,
      proposed: true,
      fresh: true,
      forgettable: true,
    },
    {
      id: '01920000-0000-7000-8000-0000000f0004',
      text: '“Kios pasar” berarti Toko Abepura.',
      keptAt: now - 9 * 86_400_000,
      shared: true,
      forgettable: true,
    },
  ];
  let learns = true;
  // What they are told later, newest first: news not read yet, one by the clock, one switched off.
  let reminders: RemindersRes['reminders'] = [
    {
      id: '01920000-0000-7000-8000-000000100001',
      turnId: '01920000-0000-7000-8000-000000110001',
      replaces: [],
      title: 'Pengembalian dana besar',
      when: { on: 'record', record: 'refund', fromRp: 500_000 },
      ask: null,
      stores: null,
      active: true,
      nextAt: null,
      last: {
        conversationId: '01920000-0000-7000-8000-0000000a0003',
        at: toldAt,
        unseen: true,
      },
    },
    {
      id: '01920000-0000-7000-8000-000000100002',
      turnId: '01920000-0000-7000-8000-000000110002',
      replaces: [],
      title: 'Bayar listrik dan internet toko',
      when: { on: 'month', date: 5, at: '09:00' },
      ask: null,
      stores: null,
      active: true,
      nextAt: nextReminderAt({ on: 'month', date: 5, at: '09:00' }, now),
      last: null,
    },
    {
      id: '01920000-0000-7000-8000-000000100003',
      turnId: '01920000-0000-7000-8000-000000110003',
      replaces: [],
      title: 'Stok LCD Samsung A15 menipis',
      when: {
        on: 'figure',
        measure: 'inventory.stock',
        filter: { part: 'LCD Samsung A15' },
        over: 'now',
        is: 'atMost',
        value: 2,
      },
      ask: null,
      stores: [DEMO_SORONG],
      active: false,
      nextAt: null,
      last: null,
    },
  ];
  const demoRemember = (question: string): AskRes | null => {
    const said = /^\s*ingat,?\s+(.+)$/i.exec(question)?.[1];
    if (said === undefined) return null;
    const memory = {
      id: `01920000-0000-7000-8000-0000000f${String(memories.length + 5).padStart(4, '0')}`,
      text: `${said.charAt(0).toUpperCase()}${said.slice(1).replace(/\.$/, '')}.`,
    };
    memories = [{ ...memory, keptAt: Date.now(), forgettable: true }, ...memories];
    return { answer: 'Baik, saya ingat untuk seterusnya.', sources: [], remembered: [memory] };
  };
  /** "Matikan pengingat listrik": switches the one it names, as the server does. */
  const demoSwitch = (question: string): AskRes | null => {
    const said = /^\s*(matikan|aktifkan) pengingat (\S+)/i.exec(question);
    const one = reminders.find(({ title }) =>
      title.toLowerCase().includes(said?.[2]?.toLowerCase() ?? '\n'),
    );
    if (said === null || one === undefined) return null;
    const active = said[1]!.toLowerCase() === 'aktifkan';
    reminders = reminders.map((each) => (each === one ? { ...each, active } : each));
    return {
      answer: `Pengingat "${one.title}" sudah ${active ? 'aktif lagi' : 'dimatikan'}.`,
      sources: [],
      switched: [one.id],
    };
  };
  /** "Jadi 400 ribu": the conversation's last cost again with the new amount, in place of it. */
  const demoCorrection = (question: string, conversationId: string | undefined) => {
    const said = /^\s*jadi (\d+) ribu/i.exec(question);
    if (said === null) return null;
    const last = conversations
      .find((one) => one.id === conversationId)
      ?.turns.filter((turn) => turn.res.drafts?.[0]?.kind === 'money.cost')
      .at(-1);
    const draft = last?.res.drafts?.[0];
    if (last === undefined || draft?.kind !== 'money.cost') return null;
    return {
      ...last.res,
      drafts: [
        {
          ...draft,
          amountRp: Number(said[1]) * 1_000,
          replaces: [last.id, ...(draft.replaces ?? [])],
        },
      ],
    };
  };
  return {
    newAskId: demoTurnId,
    ask: async (question, conversationId, follow = {}) => {
      // As the server does: choosing, counting, then the answer written a few words at a time.
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const stopped = () => follow.signal?.aborted === true;
      const [file] = follow.files ?? [];
      if (file !== undefined && /terkunci/i.test(file.name)) {
        await wait(500);
        return { kind: 'file.locked' };
      }
      const res =
        (file === undefined ? null : demoFileAnswer(file.name)) ??
        demoCorrection(question, conversationId) ??
        demoRemember(question) ??
        demoSwitch(question) ??
        ((follow.photos ?? []).length > 0 && !/^\s*catat/i.test(question)
          ? DEMO_PHOTO_ANSWER
          : demoAnswer(question));
      follow.onStep?.({ kind: 'thinking' });
      await wait(500);
      if (res.sources.length > 0) {
        follow.onStep?.({
          kind: 'looking',
          at: res.sources.map((source): AskLook => {
            if (source.kind === 'figure') {
              return { kind: 'figure', measure: source.figure.measure };
            }
            if (source.kind === 'report') return { kind: 'report', report: source.report };
            return source.kind === 'screen' ? { kind: 'app' } : { kind: source.kind };
          }),
        });
        await wait(800);
        const words = (res.answer ?? '').split(' ');
        for (let shown = 1; shown <= words.length && !stopped(); shown += 2) {
          follow.onText?.(words.slice(0, shown).join(' '));
          await wait(40);
        }
      }
      if (stopped()) return { kind: 'unavailable' };
      let conversation = conversations.find((one) => one.id === conversationId);
      if (conversation === undefined) {
        conversation = {
          id: `01920000-0000-7000-8000-0000000a${String(conversations.length + 1).padStart(4, '0')}`,
          updatedAt: Date.now(),
          turns: [],
        };
        conversations.unshift(conversation);
      }
      const turnId = demoTurnId();
      const photos = (follow.photos ?? []).map(({ image }) => {
        const id = demoTurnId();
        demoPhotos.set(id, `data:image/jpeg;base64,${image}`);
        return id;
      });
      const files = (follow.files ?? []).map(({ name, data }): AskedFile => ({
        id: demoTurnId(),
        name,
        kind: /\.pdf$/i.test(name) ? 'pdf' : 'sheet',
        sizeBytes: Math.floor((data.length * 3) / 4),
      }));
      conversation.turns.push({ id: turnId, question, res, photos, files });
      conversation.updatedAt = Date.now();
      const outcome: AssistantOutcome = {
        kind: 'answered',
        answer: assistantAnswer({
          ...res,
          today: DEMO_TODAY,
          conversationId: conversation.id,
          turnId,
        }),
      };
      return outcome;
    },
    // The demo hears the same question each time.
    transcribe: async () => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      return { kind: 'written', text: 'Berapa servisan masuk minggu ini?' };
    },
    conversations: async (search) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const says = (text: string) => text.toLowerCase().includes(search.toLowerCase());
      return {
        more: false,
        kind: 'listed',
        items: assistantConversations(
          {
            more: false,
            conversations: conversations.flatMap((one) => {
              const hit = one.turns.findIndex(({ question }) => says(question));
              if (hit === -1) return [];
              return [
                {
                  id: one.id,
                  title: one.turns[0]?.question ?? '',
                  updatedAt: one.updatedAt,
                  found: hit === 0 ? null : (one.turns[hit]?.question ?? null),
                },
              ];
            }),
          },
          Date.now(),
        ),
      };
    },
    questionPhoto: (_conversationId, photoId) => Promise.resolve(demoPhotos.get(photoId) ?? null),
    openConversation: async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const one = conversations.find((each) => each.id === id);
      if (one === undefined) return { kind: 'gone' };
      reminders = reminders.map((each) =>
        each.last?.conversationId === id
          ? { ...each, last: { ...each.last, unseen: false } }
          : each,
      );
      const res = conversationRes(one);
      return { kind: 'opened', id: res.id, title: res.title, turns: conversationTurns(res) };
    },
    openSummary: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const id = '01920000-0000-7000-8000-0000000a0f00';
      let one = conversations.find((each) => each.id === id);
      if (one === undefined) {
        one = {
          id,
          updatedAt: Date.now(),
          turns: [
            {
              id: demoTurnId(),
              question: 'Ringkasan 30\u00a0November\u00a02026',
              res: { answer: DEMO_SUMMARY_ANSWER, sources: [] },
              summary: DEMO_SUMMARY,
            },
          ],
        };
        conversations.unshift(one);
      }
      const res = conversationRes(one);
      return { kind: 'opened', id: res.id, title: res.title, turns: conversationTurns(res) };
    },
    removeConversation: async (id) => {
      const at = conversations.findIndex((one) => one.id === id);
      if (at >= 0) conversations.splice(at, 1);
      return 'removed';
    },
    memories: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { kind: 'listed', ...assistantMemories({ memories, learns }, Date.now()) };
    },
    forgetMemory: async (id) => {
      memories = memories.filter((one) => one.id !== id);
      return 'removed';
    },
    shareMemory: async (id) => {
      memories = memories.map((one) => (one.id === id ? { ...one, proposed: false } : one));
      return 'shared';
    },
    sawMemories: async (ids) => {
      memories = memories.map((one) => (ids.includes(one.id) ? { ...one, fresh: false } : one));
    },
    setLearning: async (next) => {
      learns = next;
      return 'saved';
    },
    reminders: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return { kind: 'listed', items: assistantReminders({ reminders }, Date.now()) };
    },
    startReminder: async (turnId) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      const draft = conversations
        .flatMap((one) => one.turns)
        .find((turn) => turn.id === turnId)
        ?.res.drafts?.find((one) => one.kind === 'assistant.reminder');
      if (draft === undefined) return 'unavailable';
      if (reminders.some((one) => one.turnId === turnId || one.replaces.includes(turnId))) {
        return 'started';
      }
      const replaces = [...(draft.replaces ?? [])];
      reminders = [
        {
          id: `01920000-0000-7000-8000-00000010${String(reminders.length + 1).padStart(4, '0')}`,
          turnId,
          replaces,
          title: draft.title,
          when: draft.when,
          ask: draft.ask,
          stores: draft.stores,
          active: true,
          nextAt: nextReminderAt(draft.when, Date.now()),
          last: null,
        },
        ...reminders.filter((one) => !replaces.includes(one.turnId)),
      ];
      return 'started';
    },
    switchReminder: async (id, active) => {
      reminders = reminders.map((one) =>
        one.id === id
          ? { ...one, active, nextAt: active ? nextReminderAt(one.when, Date.now()) : null }
          : one,
      );
      return 'switched';
    },
    removeReminder: async (id) => {
      reminders = reminders.filter((one) => one.id !== id);
      return 'removed';
    },
    rateTurn: async () => 'rated',
    dropDraft: async () => 'dropped',
    judgeFinding: async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return 'judged';
    },
    opening: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      // Once the day is over, so the slow store is news too and there is one point more than fits.
      return {
        kind: 'listed',
        opening: openingView(DEMO_SUMMARY, storeTime(2026, 11, 30, AI_SUMMARY_HOUR)),
      };
    },
    latestSummary: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        kind: 'listed',
        day: DEMO_SUMMARY.day,
        title: summaryCardTitle(DEMO_SUMMARY.day),
        summary: summaryView(DEMO_SUMMARY),
      };
    },
    tax: async (settings) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      tax = settings;
      return 'saved';
    },
    month: async (req) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      closed =
        req.action === 'close' ? [...closed, req.month] : closed.filter((one) => one !== req.month);
      return 'done';
    },
    ahead: async (storeId) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return {
        kind: 'listed',
        overview: aheadModel(demoAhead(aheadKind, storeId, aheadSettings, today)),
        at: Date.now(),
      };
    },
    aheadSettings: async (settings) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      aheadSettings = settings;
      return 'saved';
    },
    overview: async (period, storeId) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return {
        kind: 'listed',
        overview: overviewModel(cardsOf(period, storeId), period),
        at: Date.now(),
      };
    },
    overviewRecords: async (period, storeId, figure) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return {
        kind: 'listed',
        overview: recordsModel(demoOverviewRecords(cardsOf(period, storeId), figure)),
        at: Date.now(),
      };
    },
    report: async (report, range, storeId, open) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return {
        kind: 'listed',
        overview: reportModel(
          open === null || open === 'journal'
            ? asRead(demoReport(report, range, storeId, today, closed, tax), open === 'journal')
            : demoRecords(report, range, storeId, open, today),
        ),
        at: Date.now(),
      };
    },
    charts: async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        kind: 'listed',
        charts: savedCharts({
          today: DEMO_TODAY,
          charts: saved.map(({ id, spec }) => ({
            id,
            spec,
            result:
              FIGURES.find((one) => one.measure === spec.measure && one.by === spec.by) ?? null,
          })),
        }),
      };
    },
    saveChart: async (spec) => {
      if (saved.length >= AI_CHARTS_MAX) return 'full';
      next += 1;
      saved = [
        ...saved,
        { id: `01920000-0000-7000-8000-0000000c${String(next).padStart(4, '0')}`, spec },
      ];
      return 'saved';
    },
    removeChart: async (id) => {
      saved = saved.filter((one) => one.id !== id);
      return 'removed';
    },
  };
}

/** A microphone that hears someone speaking, for the screens' visual checks. */
export function createDemoVoiceRecorder(): VoiceRecorder {
  let since: number | null = null;
  return {
    start: () => {
      since = Date.now();
      return Promise.resolve('recording');
    },
    stop: () => {
      const heard = since !== null;
      since = null;
      return Promise.resolve(heard ? { mimeType: 'audio/webm', base64: 'GkXfow==' } : null);
    },
    cancel: () => {
      since = null;
    },
    // A voice rising and falling.
    level: () => (since === null ? 0 : 0.45 + 0.35 * Math.sin((Date.now() - since) / 180)),
  };
}
