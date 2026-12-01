// "Tanya AI" in the visual harnesses (PC demo, phone web gallery): canned answers through the same
// controls the apps use on a server, so the screens draw real figures. NODE-SAFE.
import type { AskRes } from '@bolusi/schemas';

import type { AssistantControls } from '../../bootstrap/assistant.js';

import { assistantAnswer } from './model.js';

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

/** Answers every question with one week of two stores; "stok" is a question it cannot answer. */
export function createDemoAssistantControls(): AssistantControls {
  return {
    ask: async (question) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      if (/stok/i.test(question)) {
        return {
          kind: 'answered',
          answer: { answer: 'Stok barang belum bisa ditanyakan ke asisten.', figures: [] },
        };
      }
      return { kind: 'answered', answer: assistantAnswer(ANSWER) };
    },
  };
}
