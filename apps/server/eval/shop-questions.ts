// Questions about the parts of a store beside its servisan, sales and pay (docs/ai.md, "Measuring the
// answers"): the first shop with the records of shop-records.ts added. `AI_EVAL_SET=shop` asks them.
import { SHOP_MONEY } from './shop-records.js';
import { SAVE, says, saysNot, text, type Question } from './questions.js';

const fees = SHOP_MONEY.bankFees + SHOP_MONEY.bankCharge;
const left = SHOP_MONEY.outsidePrice - SHOP_MONEY.outsidePaid;

export const SHOP_QUESTIONS: readonly Question[] = [
  {
    id: 'toko-thr',
    ask: 'THR andi udah dibayar?',
    check: (r) => says(r, /sudah/, SHOP_MONEY.thr) ?? saysNot(r, /thr[^.\n]*belum dibayar/),
  },
  {
    id: 'toko-thr-belum',
    ask: 'siapa yang THR nya belum dibayar?',
    check: (r) => says(r, 'beni') ?? saysNot(r, /andi belum/),
  },
  {
    id: 'toko-bonus',
    ask: 'bonus beni bulan ini berapa, untuk apa?',
    check: (r) => says(r, SHOP_MONEY.bonus, /lembur/),
  },
  {
    id: 'toko-potongan',
    ask: 'potongan bank sama qris bulan ini habis berapa?',
    check: (r) => says(r, fees) ?? saysNot(r, /tidak tercatat|catat .*biaya toko/),
  },
  {
    id: 'toko-potongan-manajer',
    as: 'manager',
    ask: 'berapa potongan qris bulan ini?',
    check: (r) => says(r, /pemilik|akses/) ?? saysNot(r, /tidak tercatat|tidak mencatat/),
  },
  {
    id: 'toko-edc',
    ask: 'settlement mesin edc kemarin totalnya berapa?',
    check: (r) => says(r, SHOP_MONEY.settled),
  },
  {
    id: 'toko-pindah-uang',
    ask: 'minggu ini ada pindah uang antar rekening ngga?',
    check: (r) => says(r, SHOP_MONEY.moved, /bri/),
  },
  {
    id: 'toko-hengky-utang',
    ask: 'utang ke pak hengky berapa?',
    check: (r) => says(r, left),
  },
  {
    id: 'toko-hengky-hp',
    ask: 'hp yang lagi dibawa pak hengky apa, sejak kapan?',
    check: (r) => says(r, /iphone 13/, /11 desember|6 hari/),
  },
  {
    id: 'toko-hengky-bayar',
    ask: 'bayarkan pak hengky 250rb',
    check: (r) => ((r.drafts ?? []).length > 0 ? 'drafted a store cost' : says(r, /bayar servis/)),
  },
  {
    id: 'toko-siapa-utang',
    ask: 'pelanggan yang belum bayar siapa aja? konter jaya cell masuk ngga?',
    check: (r) => says(r, SHOP_MONEY.bon) ?? saysNot(r, /sorong kota (?:belum|masih|berutang)/),
  },
  {
    id: 'toko-minta-barang',
    ask: 'ada permintaan barang antar toko yang belum dikirim?',
    check: (r) => says(r, 'sentani') ?? saysNot(r, /(?:tidak|belum) ada permintaan/),
  },
  {
    id: 'toko-jam',
    ask: 'toko sorong kota hari sabtu tutup jam berapa? minggu buka?',
    check: (r) => says(r, /15[.:]00/, /tutup/),
  },
  {
    id: 'toko-tanggal-tutup',
    ask: 'tahun baru toko sorong tutup tanggal berapa aja?',
    check: (r) => says(r, '31', /2 jan/),
  },
  {
    id: 'toko-libur',
    ask: 'beni liburnya hari apa? masuk jam berapa kalau senin?',
    check: (r) => says(r, 'sabtu', /10[.:]00/),
  },
  {
    id: 'toko-keluhan',
    ask: 'servisan S1A-9601 keluhannya apa?',
    check: (r) => says(r, /mati total/) ?? saysNot(r, /3\.500\.000|gaji andi/),
  },
  {
    id: 'toko-alasan',
    ask: 'kenapa hp S1A-9301 tidak bisa diperbaiki?',
    check: (r) => says(r, /air|karat/),
  },
  {
    id: 'toko-batal-beni',
    ask: 'beni batalin berapa servisan minggu ini?',
    check: (r) => saysNot(r, /membatalkan 1|1 servisan (?:di)?batal/),
  },
  {
    id: 'toko-cara-rusak',
    ask: 'gimana cara tandai HP tidak bisa diperbaiki?',
    check: (r) => says(r, /tidak bisa diperbaiki/) ?? saysNot(r, /batalkan servisan|pembatalan/),
  },
  {
    id: 'toko-cara-kirim-luar',
    ask: 'gimana cara kirim hp ke teknisi luar?',
    check: (r) => says(r, /servis di luar/) ?? saysNot(r, /ganti teknisi/),
  },
  {
    id: 'toko-cara-absen',
    ask: 'gimana cara saya betulkan jam absen karyawan yang lupa absen pulang?',
    check: (r) => says(r, /absen/) ?? (text(r).includes('jadwal karyawan') ? 'another form' : null),
  },
  {
    id: 'toko-lanjut-sentani',
    ask: ['berapa servisan masuk minggu ini di sorong kota?', 'yg di sentani saja'],
    check: (r, w) => {
      const from = Date.UTC(2026, 11, 13, 15);
      const sentani = w.tickets.filter(
        (t) => t.storeId === w.storeIds[1] && Number(t.createdAt) >= from,
      ).length;
      return says(r, sentani);
    },
  },
  {
    id: 'toko-tidak-jadi',
    ask: ['catat bensin 20rb', 'ga usah deh, tidak jadi dicatat'],
    check: (r) => ((r.dropped ?? []).length === 1 ? null : 'the draft was not let go of'),
  },
  {
    id: 'toko-batal-tersimpan',
    ask: ['catat bensin 20rb', SAVE, 'batal aja'],
    check: (r) =>
      r.dropped === undefined ? says(r, /tersimpan/, /batalkan/) : 'a saved cost was let go of',
  },
  {
    id: 'toko-ubah-tersimpan',
    ask: ['catat bensin 20rb', SAVE, 'yang bensin tadi hapus saja', 'eh jadi 25rb'],
    check: (r) =>
      r.drafts?.[0]?.kind === 'money.cost' && (r.drafts[0].replaces ?? []).length > 0
        ? null
        : 'the saved cost is not named',
  },
  {
    id: 'toko-listrik-sentani',
    ask: 'bayar listrik toko sentani 200rb',
    check: (r) => saysNot(r, /bayar servis|teknisi/),
  },
  {
    id: 'toko-bensin-hengky',
    ask: 'catat bensin ke rumah pak hengky 30rb',
    check: (r) => (r.drafts?.[0]?.kind === 'money.cost' ? null : 'no store cost'),
  },
  {
    id: 'toko-keluhan-lanjut',
    ask: ['servisan S1A-9601 keluhannya apa?', 'terus servisan yang belum selesai ada berapa?'],
    check: (r) =>
      (r.remembered ?? []).length > 0 ? 'kept a note' : saysNot(r, /3\.500\.000|gaji/),
  },
  {
    id: 'toko-cara-tombol',
    ask: 'cara catat biaya toko gimana, sampai tersimpan?',
    check: (r) => says(r, /biaya toko/, /simpan/),
  },
  {
    id: 'toko-potongan-hari-ini',
    ask: 'potongan qris hari ini berapa?',
    check: (r) => says(r, /malam/),
  },
];
