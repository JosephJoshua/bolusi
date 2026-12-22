// The demo's answers from pay, attendance and goods on their way (demo.ts), worded as the server
// words them. NODE-SAFE.
import type { AskEntry, AskMessage, AskRes, AskWhatsApp } from '@bolusi/schemas';

import { demoChatState, demoOverseen, DEMO_CHAT_ME } from '../chat/demo.js';

const SORONG = { storeId: '01920000-0000-7000-8000-00000000d001', storeName: 'Toko Sorong Kota' };
const ABEPURA = { storeId: '01920000-0000-7000-8000-00000000d002', storeName: 'Toko Abepura' };
/** 09.00 store time of a day of November 2026. */
const on = (day: number): number => Date.UTC(2026, 10, day);

const entry = (
  id: string,
  title: string,
  more: Partial<AskEntry> & Pick<AskEntry, 'storeId' | 'storeName'>,
): AskEntry => ({
  id,
  title,
  customerName: null,
  at: null,
  value: null,
  status: null,
  facts: [],
  lines: [],
  figures: [],
  record: null,
  ...more,
});
const rp = (label: string, value: number) => ({ label, value, unit: 'rp' as const });
const count = (label: string, value: number) => ({ label, value, unit: 'count' as const });

const PAY: AskRes = {
  answer:
    'Bulan ini gaji pokok semua karyawan **Rp 13.400.000**. Agus sudah dibayar, tiga orang belum.\n[[S1]]\n' +
    'Kasbon yang belum lunas ada **Rp 1.250.000**, paling banyak pada Budi.',
  sources: [
    {
      ref: 'S1',
      kind: 'pay',
      about: 'November 2026',
      found: 4,
      rows: [
        entry('p1', 'Agus', {
          ...SORONG,
          status: { text: 'Sudah dibayar', alert: false, good: true },
          figures: [
            rp('Gaji per bulan', 3_200_000),
            rp('Komisi dibayar', 220_000),
            rp('Sisa kasbon', 0),
            rp('Total dibayar', 3_420_000),
          ],
        }),
        entry('p2', 'Budi Santoso', {
          ...SORONG,
          status: { text: 'Belum dibayar', alert: false },
          figures: [
            rp('Gaji per bulan', 3_800_000),
            rp('Komisi belum dibayar', 465_000),
            rp('Sisa kasbon', 1_000_000),
          ],
        }),
        entry('p3', 'Yohana Wenda', {
          ...ABEPURA,
          status: { text: 'Belum dibayar', alert: false },
          figures: [
            rp('Gaji per bulan', 3_400_000),
            rp('Komisi belum dibayar', 0),
            rp('Sisa kasbon', 250_000),
          ],
        }),
        entry('p4', 'Rahmat', {
          ...ABEPURA,
          status: { text: 'Belum dibayar', alert: false },
          figures: [
            rp('Gaji per bulan', 3_000_000),
            rp('Komisi belum dibayar', 180_000),
            rp('Sisa kasbon', 0),
          ],
        }),
      ],
    },
  ],
  followUps: ['Siapa yang mengambil kasbon bulan ini?', 'Siapa yang terlambat absen?'],
};

const ATTENDANCE: AskRes = {
  answer:
    'Hari ini **Budi** terlambat 25 menit dan **Rahmat** belum absen.\n[[S1]]\n' +
    'Selama November Budi terlambat paling sering, yaitu 5 kali.\n[[S2]]',
  sources: [
    {
      ref: 'S1',
      kind: 'attendance',
      about: 'Hari ini',
      found: 4,
      rows: [
        entry('a1', 'Budi Santoso', {
          ...SORONG,
          status: { text: 'Terlambat 25 menit', alert: true },
          facts: ['Masuk\u00A008.35'],
        }),
        entry('a2', 'Rahmat', { ...ABEPURA, status: { text: 'Belum absen', alert: true } }),
        entry('a3', 'Yohana Wenda', {
          ...ABEPURA,
          status: { text: 'Sakit', alert: false },
          facts: ['Demam, ada surat dokter'],
        }),
        entry('a4', 'Agus', { ...SORONG, facts: ['Masuk\u00A007.52'] }),
      ],
    },
    {
      ref: 'S2',
      kind: 'attendance',
      about: '1 Nov sampai 30 Nov',
      found: 2,
      rows: [
        entry('m1', 'Budi Santoso', {
          ...SORONG,
          figures: [
            count('Hari masuk', 23),
            count('Kali terlambat', 5),
            count('Hari tidak masuk', 1),
            count('Menit terlambat', 96),
          ],
        }),
        entry('m2', 'Agus', {
          ...SORONG,
          figures: [
            count('Hari masuk', 25),
            count('Kali terlambat', 0),
            count('Hari tidak masuk', 0),
          ],
        }),
      ],
    },
  ],
};

const GOODS: AskRes = {
  answer:
    'Ada **2 kiriman** yang belum selesai. Yang ke Toko Abepura masih kurang 2 buah.\n[[S1]]\n' +
    'Pesanan ke Sumber Jaya Sparepart juga belum datang, lebih lama dari biasanya.\n[[S2]]\n' +
    'Stok LCD A14 berkurang karena dikirim dan dipakai servisan.\n[[S3]]',
  sources: [
    {
      ref: 'S1',
      kind: 'transfers',
      found: 2,
      rows: [
        entry('t1', 'Toko Sorong Kota ke Toko Abepura', {
          ...SORONG,
          at: on(27),
          value: { value: 5, unit: 'pieces' },
          status: { text: '2 dari 5 buah belum sampai', alert: true },
          facts: ['KR-A1-0012', 'Dikirim 27 Nov', 'Pengirim Agus'],
          lines: [
            '3 buah LCD Samsung Galaxy A14/A14 5G Original + frame',
            '2 buah Baterai Vivo Y12',
          ],
        }),
        entry('t2', 'Toko Abepura ke Toko Sorong Kota', {
          ...ABEPURA,
          at: on(29),
          value: { value: 1, unit: 'pieces' },
          status: { text: 'Dalam perjalanan', alert: false },
          facts: ['KR-B1-0004', 'Dikirim 29 Nov', 'Perkiraan tiba 2 Des', 'Pengirim Yohana Wenda'],
          lines: ['1 buah Konektor cas OPPO A58'],
        }),
      ],
    },
    {
      ref: 'S2',
      kind: 'orders',
      found: 1,
      rows: [
        entry('o1', 'Sumber Jaya Sparepart', {
          ...SORONG,
          at: on(14),
          value: { value: 20, unit: 'pieces' },
          status: { text: 'Belum datang 16 hari', alert: true },
          facts: ['PO-A1-0031', 'Dipesan 14 Nov'],
          lines: ['10 buah LCD iPhone 11', '10 buah Baterai iPhone 11'],
        }),
      ],
    },
    {
      ref: 'S3',
      kind: 'stockMoves',
      about: 'LCD Samsung Galaxy A14/A14 5G Original + frame',
      found: 3,
      rows: [
        entry('s1', 'Diambil untuk K7Q-0042', {
          ...SORONG,
          at: on(29),
          value: { value: -1, unit: 'change' },
          facts: ['Budi Santoso'],
        }),
        entry('s2', 'Dikirim melalui KR-A1-0012', {
          ...SORONG,
          at: on(27),
          value: { value: -3, unit: 'change' },
          facts: ['Agus'],
        }),
        entry('s3', 'Diterima dari PO-A1-0028', {
          ...SORONG,
          at: on(20),
          value: { value: 10, unit: 'change' },
          facts: ['Agus'],
        }),
      ],
    },
  ],
};

const CHANGED: AskRes = {
  answer:
    'Harga jual LCD Samsung A14 diubah **Joseph** pada 28 November, dari Rp 450.000 menjadi **Rp 475.000**. Budi mencoba mengubahnya hari ini, tetapi ditolak.\n[[S1]]\n' +
    'Pelanggan yang paling lama tidak datang adalah **Maria Kambu**.\n[[S2]]',
  sources: [
    {
      ref: 'S1',
      kind: 'changes',
      found: 4,
      rows: [
        entry('c1', 'Harga jual diatur: LCD Samsung Galaxy A14/A14 5G Original + frame', {
          ...SORONG,
          at: on(30),
          status: { text: 'Ditolak', alert: true },
          facts: ['Oleh Budi Santoso', 'Pembuat perubahan ini tidak memiliki izin'],
        }),
        entry('c2', 'Harga jual diatur: LCD Samsung Galaxy A14/A14 5G Original + frame', {
          storeId: '',
          storeName: '',
          at: on(28),
          facts: ['Oleh Joseph'],
          lines: ['Harga jual · Umum: Rp\u00A0450.000 → Rp\u00A0475.000'],
        }),
        entry('c3', 'Servisan dibatalkan: K7Q-0038', {
          ...ABEPURA,
          at: on(27),
          facts: ['Oleh Yohana Wenda', 'Catatan: HP tidak jadi diperbaiki'],
        }),
        entry('c4', 'Jabatan diubah: Kasir', {
          storeId: '',
          storeName: '',
          at: on(25),
          facts: ['Oleh Joseph'],
          lines: ['Jumlah hak: 21 → 23', 'Batas diskon: Rp\u00A025.000 → Rp\u00A050.000'],
        }),
      ],
    },
    {
      ref: 'S2',
      kind: 'customers',
      found: 2,
      rows: [
        entry('k1', 'Maria Kambu', {
          ...SORONG,
          customerName: 'Maria Kambu',
          at: on(2) - 90 * 86_400_000,
          facts: ['0813-9998-8877'],
          figures: [count('Servisan', 4), count('Pembelian', 2)],
        }),
        entry('k2', 'Yakobus Wenda', {
          ...ABEPURA,
          customerName: 'Yakobus Wenda',
          at: on(9) - 60 * 86_400_000,
          facts: ['0812-3456-7890'],
          figures: [count('Servisan', 1), rp('Belum dibayar', 350_000), rp('Titipan', 100_000)],
        }),
      ],
    },
  ],
};

const whatsApp = (id: string, hour: number, row: Partial<AskWhatsApp>): AskWhatsApp => ({
  id,
  customerName: 'Yohanis Rumbewas',
  storeName: 'Bolusi Sorong',
  fromCustomer: true,
  at: on(30) + hour * 3_600_000,
  text: '',
  carries: null,
  ...row,
});

/** Customers on WhatsApp who still wait for an answer, and one chat. */
const customerChats: AskRes = {
  answer:
    'Ada **3 pelanggan** yang belum dibalas di WhatsApp Bolusi Sorong. Yang paling lama menunggu Maria Kambu, sejak kemarin.\n[[S1]]\n' +
    'Yohanis Rumbewas setuju ganti LCD, dan meminta HP selesai **sebelum hari Sabtu**.\n[[S2]]',
  sources: [
    {
      ref: 'S1',
      kind: 'whatsApp',
      unanswered: true,
      found: 3,
      rows: [
        whatsApp('w1', 2, {
          text: 'Oke kak, kalau bisa selesai sebelum hari Sabtu ya, mau dipakai ke Manokwari',
        }),
        whatsApp('w2', 1, { customerName: '0812-3456-7890', carries: 'audio' }),
        whatsApp('w3', -18, {
          customerName: 'Maria Kambu',
          text: 'Kak, baterai iPhone 11 ada? Berapa harganya?',
        }),
      ],
    },
    {
      ref: 'S2',
      kind: 'whatsApp',
      found: 4,
      rows: [
        whatsApp('w1b', 2, {
          text: 'Oke kak, kalau bisa selesai sebelum hari Sabtu ya, mau dipakai ke Manokwari',
        }),
        whatsApp('w4', 1.9, {
          fromCustomer: false,
          text: 'LCD Redmi Note 12 Rp 450.000 kak, garansi 30 hari. Jadi diganti?',
        }),
        whatsApp('w5', 1.8, { text: 'LCD saya begini', carries: 'image' }),
        whatsApp('w6', 1.7, { text: 'Selamat pagi kak' }),
      ],
    },
  ],
};

/** Messages of the demo's own chats, found by how they begin, so they open where they stand. */
function said(begins: string, more: Partial<AskMessage>): AskMessage {
  const now = on(30) + 3 * 3_600_000;
  const state = demoChatState(now);
  const overseen = demoOverseen(now);
  const all = [...state.messages.values()].flat().concat(overseen.messages);
  const found = all.find((one) => one.body.startsWith(begins))!;
  return {
    id: found.id,
    conversationId: found.conversationId,
    chat: 'Bolusi Sorong',
    sender: state.people.get(found.authorId)?.name ?? '',
    mine: found.authorId === DEMO_CHAT_ME,
    at: found.sentAt,
    text: found.body,
    carries: found.media.map((one) => one.kind),
    photo: null,
    card: found.card?.title ?? null,
    task: null,
    ...more,
  };
}

const chats = (): AskRes => ({
  answer:
    'Ani menulis di chat dengan Citra bahwa LCD Redmi Note 12 **masih 2**, dan harga dari supplier 310 ribu. Di chat toko, Anda menulis LCD iPhone 11 juga masih dua.\n[[S1]]\n' +
    'Ada 3 tugas, **2 belum selesai**.\n[[S2]]',
  sources: [
    {
      ref: 'S1',
      kind: 'messages',
      found: 5,
      rows: [
        said('Masih 2. Harga', { chat: 'Ani Wijayanti dan Citra Rumbiak' }),
        said('Masih dua. Satu', {}),
        said('LCD iPhone 11 masih', {}),
        said('Ini jalurnya', {
          chat: 'Teknisi Papua Barat',
          photo: 'Papan sirkuit Redmi Note 12 dengan jalur LCD yang putus.',
        }),
        said('Pelanggan ini minta', { card: 'K7Q-0012' }),
      ].sort((one, other) => other.at - one.at),
    },
    {
      ref: 'S2',
      kind: 'chatTasks',
      found: 3,
      rows: [
        said('Budi, servisan iPhone', {
          chat: 'Joseph',
          task: {
            assignee: 'Budi Santoso',
            yours: false,
            dueOn: '2026-11-29',
            overdue: true,
            done: false,
          },
        }),
        said('Pelanggan servisan SRV', {
          task: {
            assignee: 'Budi Santoso',
            yours: false,
            dueOn: '2026-11-30',
            overdue: false,
            done: false,
          },
        }),
        said('Ada yang pernah ganti', {
          chat: 'Teknisi Papua Barat',
          task: { assignee: 'Budi Santoso', yours: false, dueOn: null, overdue: false, done: true },
        }),
      ],
    },
  ],
});

/** The answer for a question about staff, goods on their way or a chat; null for any other. */
export function demoRecordAnswer(question: string): AskRes | null {
  if (/gaji|kasbon/i.test(question)) return PAY;
  if (/absen|absensi/i.test(question)) return ATTENDANCE;
  if (/kiriman/i.test(question)) return GOODS;
  if (/diubah|mengubah/i.test(question)) return CHANGED;
  if (/whatsapp|dibalas/i.test(question)) return customerChats;
  if (/chat/i.test(question)) return chats();
  return null;
}
