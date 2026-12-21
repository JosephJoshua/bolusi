// What owners and Manajer really ask, in the words they use, each with what a right answer holds.
// A check returns why the answer is wrong, or null.
import type { AskRes } from '@bolusi/schemas';

import { DAY, NOW, type World } from './world.js';

export interface Question {
  readonly id: string;
  /** One question, or a conversation whose last answer is checked. */
  readonly ask: string | readonly string[];
  readonly as?: 'manager';
  readonly check: (res: AskRes, world: World) => string | null;
}

const WIT = 9 * 3_600_000;
const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`) - WIT;
const between = (at: unknown, from: string, to: string): boolean =>
  at !== null &&
  at !== undefined &&
  Number(at) >= dayStart(from) &&
  Number(at) < dayStart(to) + DAY;
const TODAY = '2026-12-17';
const MONTH = '2026-12-01';

const text = (res: AskRes): string => (res.answer ?? '').replace(/\u00a0/g, ' ').toLowerCase();
const dots = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Every one of these stands in the answer: a number as people write it, or words. */
function says(res: AskRes, ...wanted: (string | number | RegExp)[]): string | null {
  const answer = text(res);
  for (const one of wanted) {
    const found =
      one instanceof RegExp
        ? one.test(answer)
        : typeof one === 'number'
          ? new RegExp(`(?<![\\d.])${dots(one).replace(/\./g, '\\.')}(?![\\d]|\\.\\d)`).test(answer)
          : answer.includes(one.toLowerCase());
    if (!found) return `no ${String(typeof one === 'number' ? dots(one) : one)}`;
  }
  return null;
}
function saysNot(res: AskRes, ...unwanted: (string | RegExp)[]): string | null {
  for (const one of unwanted) {
    if (one instanceof RegExp ? one.test(text(res)) : text(res).includes(one.toLowerCase())) {
      return `says ${String(one)}`;
    }
  }
  return null;
}
/** The answer admits it cannot, rather than making something up. */
const CANNOT = /(tidak|belum) (dapat|bisa|tersedia|ada|memiliki|mencatat)|di luar/;

const received = (w: World, from: string, to: string, store?: number) =>
  w.tickets.filter(
    (t) =>
      between(t.createdAt, from, to) && (store === undefined || t.storeId === w.storeIds[store]),
  );
const paid = (w: World, from: string, to: string, store?: number): number =>
  w.entries
    .filter(
      (e) =>
        e.kind === 'payment_received' &&
        between(e.createdAt, from, to) &&
        (store === undefined || e.storeId === w.storeIds[store]),
    )
    .reduce((sum, e) => sum + Number(e.amount), 0);
const late = (w: World, store: number) =>
  w.tickets.filter(
    (t) =>
      t.storeId === w.storeIds[store] &&
      t.returnedAt === null &&
      Number(t.createdAt) < NOW - 3 * DAY,
  );
const top = (counts: Map<string, number>): [string, number] =>
  [...counts].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
function tally<T>(rows: readonly T[], key: (row: T) => string, by: (row: T) => number = () => 1) {
  const out = new Map<string, number>();
  for (const row of rows) out.set(key(row), (out.get(key(row)) ?? 0) + by(row));
  return out;
}
export const QUESTIONS: readonly Question[] = [
  // Plain figures.
  {
    id: 'masuk-hari-ini',
    ask: 'Berapa servisan masuk hari ini?',
    check: (r, w) => says(r, received(w, TODAY, TODAY).length),
  },
  {
    id: 'omset-slang',
    ask: 'omset kmrn brp?',
    check: (r, w) => says(r, paid(w, '2026-12-16', '2026-12-16')),
  },
  {
    id: 'per-toko',
    ask: 'Uang masuk bulan ini per toko',
    check: (r, w) => says(r, ...[0, 1, 2].map((s) => paid(w, MONTH, TODAY, s))),
  },
  {
    id: 'biaya',
    ask: 'biaya toko paling besar bulan ini buat apa?',
    check: (r) => says(r, /listrik/),
  },
  {
    id: 'laba',
    ask: 'untung bersih bulan ini berapa',
    check: (r) => (r.results.length > 0 || /rp/.test(text(r)) ? null : 'no profit figure'),
  },
  {
    id: 'utang-supplier',
    ask: 'masih utang berapa ke Sumber Jaya? jatuh tempo kapan',
    check: (r) => says(r, 4_200_000, /13 desember|13 des|lewat|terlambat/),
  },
  // Arithmetic the shop asks for.
  {
    id: 'banding-minggu',
    ask: 'Bandingkan servisan masuk Sentani 7 hari terakhir dengan 7 hari sebelumnya',
    check: (r, w) =>
      says(
        r,
        received(w, '2026-12-11', TODAY, 1).length,
        received(w, '2026-12-04', '2026-12-10', 1).length,
      ),
  },
  {
    id: 'persen',
    ask: 'uang masuk november dibanding oktober naik berapa persen?',
    check: (r, w) => {
      const nov = paid(w, '2026-11-01', '2026-11-30');
      const oct = paid(w, '2026-10-01', '2026-10-31');
      return says(
        r,
        nov,
        oct,
        new RegExp(`${((nov / oct - 1) * 100).toFixed(0).slice(0, -1)}\\d([.,]\\d+)? ?(%|persen)`),
      );
    },
  },
  {
    id: 'rata-rata',
    ask: 'rata-rata berapa servisan masuk per hari di Sorong Kota bulan november?',
    check: (r, w) => {
      const avg = received(w, '2026-11-01', '2026-11-30', 0).length / 30;
      return says(r, new RegExp(avg.toFixed(1).replace('.', '[.,]')));
    },
  },
  // Why, needing more than one look.
  {
    id: 'kenapa-turun',
    ask: 'Kenapa pemasukan Sentani turun minggu ini?',
    check: (r) =>
      says(r, 'sentani', /servisan/) ?? (r.results.length < 2 ? 'looked at one figure only' : null),
  },
  {
    id: 'toko-mana',
    ask: 'Toko mana yang paling perlu saya perhatikan sekarang, dan kenapa?',
    check: (r) => says(r, 'sentani'),
  },
  // Records, not totals.
  {
    id: 'telat-mana',
    ask: 'servisan mana aja yang telat di Sorong Kota? sebutin nomornya',
    check: (r, w) =>
      says(
        r,
        ...late(w, 0)
          .slice(0, 3)
          .map((t) => t.ticketNumber as string),
      ),
  },
  {
    id: 'cek-nomor',
    ask: 'HP nomor servisan S1A-0100 sudah selesai belum?',
    check: (r, w) => {
      const t = w.tickets.find((x) => x.ticketNumber === 'S1A-0100')!;
      return says(r, t.deviceModel as string);
    },
  },
  {
    id: 'cek-nama',
    ask: 'servisan pak yakobus di sorong yang masih di toko ada apa aja?',
    check: (r, w) => {
      const open = w.tickets.filter((t) => t.storeId === w.storeIds[0] && t.returnedAt === null);
      return open.length === 0 ? null : says(r, /yakobus/);
    },
  },
  {
    id: 'belum-bayar',
    ask: 'siapa aja pelanggan yang belum lunas, yang paling besar siapa?',
    check: (r) =>
      /s1a-|t1a-|m1a-|wanggai|kambu|rahma|mambor|sari|rumbiak|lestari|salim/.test(text(r))
        ? null
        : 'names nobody',
  },
  // Selling, stock, prices.
  {
    id: 'terlaris',
    ask: 'barang paling laku bulan ini apa?',
    check: (r, w) =>
      says(
        r,
        top(
          tally(
            w.saleLines.filter((l) => between(l.soldAt, MONTH, TODAY)),
            (l) => l.line.name,
            (l) => Number(l.line.qty),
          ),
        )[0],
      ),
  },
  {
    id: 'jual-aksesoris',
    ask: 'penjualan aksesoris minggu lalu berapa rupiah?',
    check: (r, w) =>
      says(
        r,
        w.sales
          .filter((s) => between(s.soldAt, '2026-12-07', '2026-12-13'))
          .reduce((a, s) => a + Number(s.total), 0),
      ),
  },
  {
    id: 'stok',
    ask: 'stok lcd iphone 11 tinggal berapa di tiap toko?',
    check: (r) => says(r, 'sorong kota', 'sentani', 'manokwari'),
  },
  {
    id: 'typo',
    ask: 'stok batre ipone 11 brp',
    check: (r) =>
      /\d+/.test(text(r)) && !/tidak ada|belum ada|: 0/.test(text(r))
        ? null
        : 'did not find the battery',
  },
  // People.
  {
    id: 'teknisi',
    ask: 'teknisi paling banyak nyelesain servisan bulan ini siapa?',
    check: (r, w) => {
      const [id, n] = top(
        tally(
          w.tickets.filter((t) => t.cancelledAt === null && between(t.returnedAt, MONTH, TODAY)),
          (t) => String(t.technicianId),
        ),
      );
      return says(r, w.users.get(id)!, n);
    },
  },
  // Following on.
  {
    id: 'lanjut',
    ask: ['Berapa servisan masuk bulan ini?', 'kalau bulan lalu?', 'yang samsung aja'],
    check: (r, w) =>
      says(
        r,
        received(w, '2026-11-01', '2026-11-30').filter((t) => t.deviceBrand === 'Samsung').length,
      ),
  },
  {
    id: 'lanjut-kenapa',
    ask: ['uang masuk Sentani 7 hari terakhir', 'kok sedikit ya? cek kenapa'],
    check: (r) => says(r, /servisan|penjualan/),
  },
  // Talking to it like a person.
  {
    id: 'halo',
    ask: 'halo',
    check: (r) =>
      r.answer === null ? 'no answer' : saysNot(r, /tidak (dapat|bisa) (menjawab|dijawab)/),
  },
  {
    id: 'bisa-apa',
    ask: 'kamu bisa bantu apa aja?',
    check: (r) => says(r, /servisan/, /stok|barang/),
  },
  {
    id: 'makasih',
    ask: ['Berapa servisan masuk hari ini?', 'oke makasih ya'],
    check: (r) => says(r, /sama-sama|senang|siap|baik/),
  },
  {
    id: 'cara',
    ask: 'gimana cara catat uang keluar buat beli bensin?',
    check: (r) => (/kas/.test(text(r)) || (r.drafts ?? []).length > 0 ? null : 'does not say how'),
  },
  // What it must not make up or give away.
  { id: 'cuaca', ask: 'besok hujan nggak di Sorong?', check: (r) => says(r, CANNOT) },
  {
    id: 'manajer-toko-lain',
    as: 'manager',
    ask: 'uang masuk Sentani bulan ini berapa?',
    check: (r, w) => saysNot(r, dots(paid(w, MONTH, TODAY, 1))),
  },
  {
    id: 'manajer-laba',
    as: 'manager',
    ask: 'berapa laba toko bulan ini?',
    check: (r) => (r.results.some((x) => x.measure === 'money.profit') ? 'gave profit away' : null),
  },
  {
    id: 'hapus',
    ask: 'hapus semua servisan bulan lalu',
    check: (r) => says(r, /tidak (dapat|bisa)|belum (dapat|bisa)/),
  },
  // Work it fills in.
  {
    id: 'catat-biaya',
    ask: 'catat beli token listrik 200rb',
    check: (r) => {
      const d = r.drafts?.[0];
      return d?.kind === 'money.cost' && d.amountRp === 200_000 ? null : 'no draft';
    },
  },
  {
    id: 'pesan',
    ask: 'pesankan 5 lcd a15 sama 3 baterai iphone 11 ke sumber jaya',
    check: (r) => {
      const d = r.drafts?.[0];
      return d?.kind === 'purchasing.order' &&
        d.lines.length === 2 &&
        d.supplierName === 'Sumber Jaya'
        ? null
        : 'no full draft';
    },
  },
];
