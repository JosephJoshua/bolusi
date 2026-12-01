// "Tanya AI" in the visual harnesses (PC demo, phone web gallery): canned answers through the same
// controls the apps use on a server, so the screens draw real figures. NODE-SAFE.
import { AI_CHARTS_MAX, type AskRes, type ChartSpec, type MeasureRes } from '@bolusi/schemas';

import type { AssistantControls } from '../../bootstrap/assistant.js';

import { savedCharts } from './charts.js';
import { assistantAnswer } from './model.js';
import { chartSpec } from './spec.js';

const STORE = '01920000-0000-7000-8000-00000000d001';
const STORE_2 = '01920000-0000-7000-8000-00000000d002';

const ANSWER: AskRes = {
  answer:
    'Minggu ini (24–30 November 2026) Toko Sentani menerima 46 servisan dan Toko Abepura 31, ' +
    'jumlahnya 77. Pembayaran yang masuk di kedua toko sebesar Rp 18.450.000.',
  results: [
    {
      measure: 'repair.received',
      unit: 'count',
      from: '2026-11-24',
      to: '2026-11-30',
      by: 'store',
      stores: [
        { id: STORE_2, name: 'Toko Abepura' },
        { id: STORE, name: 'Toko Sentani' },
      ],
      rows: [
        { key: STORE, label: 'Toko Sentani', value: 46 },
        { key: STORE_2, label: 'Toko Abepura', value: 31 },
      ],
      total: 77,
    },
    {
      measure: 'money.payments',
      unit: 'rupiah',
      from: '2026-11-24',
      to: '2026-11-30',
      by: 'total',
      stores: [
        { id: STORE_2, name: 'Toko Abepura' },
        { id: STORE, name: 'Toko Sentani' },
      ],
      rows: [{ key: '', label: 'Total', value: 18_450_000 }],
      total: 18_450_000,
    },
  ],
};

const BOTH = [
  { id: STORE_2, name: 'Toko Abepura' },
  { id: STORE, name: 'Toko Sentani' },
];

/** A month's payments day by day, two days with none. */
const PAYMENT_DAYS: readonly number[] = [
  610, 540, 720, 480, 905, 1_120, 0, 655, 590, 700, 515, 880, 1_240, 430, 600, 575, 690, 525, 940,
  1_180, 0, 640, 610, 735, 560, 910, 1_305, 470, 620, 585,
].map((thousands) => thousands * 1_000);

const MONTH: AskRes = {
  answer:
    'Bulan ini (1–30 November 2026) pembayaran masuk di kedua toko sebesar Rp 20.330.000. ' +
    'Hari terbanyak 27 November (Rp 1.305.000); pada 7 dan 21 November tidak ada pembayaran.',
  results: [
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
  ],
};

/** A month's store costs by category, as an owner asks "untuk apa saja". */
const COSTS: AskRes = {
  answer:
    'Biaya kedua toko bulan ini (1–30 November 2026) sebesar Rp 4.385.000, terbesar untuk listrik ' +
    '& air Rp 1.850.000, lalu bensin & transportasi Rp 1.120.000 dan makan & minum Rp 760.000.',
  results: [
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
  ],
};

/** A month's parts used, by part. */
const PARTS: AskRes = {
  answer:
    'Bulan ini (1–30 November 2026) sparepart yang paling banyak terpakai adalah LCD iPhone 11 ' +
    '(18 buah), Baterai Samsung A55 (14 buah) dan Konektor cas Type-C (11 buah), dari total 96 ' +
    'sparepart yang terpakai.',
  results: [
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
  ],
};

/** Stock on hand of one part in each store, as the owner named it. */
const STOCK: AskRes = {
  answer:
    'Per 30 November 2026 ada 14 LCD iPhone 11 di stok: 9 di Toko Sentani dan 5 di Toko Abepura.',
  results: [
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
        { key: STORE, label: 'Toko Sentani', value: 9 },
        { key: STORE_2, label: 'Toko Abepura', value: 5 },
      ],
      total: 14,
    },
  ],
};

/** The demo's "today": the end of the month the canned answers cover. */
const DEMO_TODAY = '2026-11-30';

/** Every canned figure, so a saved chart in the demo opens with one of them. */
const FIGURES: readonly MeasureRes[] = [ANSWER, MONTH, COSTS, PARTS, STOCK].flatMap(
  (one) => one.results,
);

/**
 * Answers every question with one week of two stores; "gaji" is a question it cannot answer.
 * Beranda starts with `charts` saved (the month's payments, the costs), or none.
 */
export function createDemoAssistantControls({
  charts = 'some',
}: { readonly charts?: 'some' | 'none' } = {}): AssistantControls {
  const answer = (res: AskRes) => assistantAnswer({ ...res, today: DEMO_TODAY });
  let next = 0;
  let saved: { id: string; spec: ChartSpec }[] =
    charts === 'none'
      ? []
      : [MONTH, COSTS].map((res) => ({
          id: `01920000-0000-7000-8000-0000000c000${String((next += 1))}`,
          spec: chartSpec(res.results[0] as MeasureRes, DEMO_TODAY),
        }));
  return {
    ask: async (question) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      if (/gaji/i.test(question)) {
        return {
          kind: 'answered',
          answer: { answer: 'Gaji karyawan belum bisa ditanyakan ke asisten.', figures: [] },
        };
      }
      if (/stok/i.test(question)) return { kind: 'answered', answer: answer(STOCK) };
      if (/pembayaran.*bulan/i.test(question)) return { kind: 'answered', answer: answer(MONTH) };
      if (/biaya/i.test(question)) return { kind: 'answered', answer: answer(COSTS) };
      if (/sparepart/i.test(question)) return { kind: 'answered', answer: answer(PARTS) };
      return { kind: 'answered', answer: answer(ANSWER) };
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
