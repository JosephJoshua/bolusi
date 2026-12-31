// "Servisan tanpa nota" in the visual harnesses and Latihan: a store with fewer servisan than usual,
// reports and phones waiting, one answered, all made up and kept in memory. NODE-SAFE.
import type { MissedRepairControls } from '@bolusi/modules/repair';
import type { MissedRepairs } from '@bolusi/schemas';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const id = (n: number): string => `00000000-0000-4000-8000-0000000e${String(n).padStart(4, '0')}`;
const SORONG = { storeId: id(1), storeName: 'Toko Sorong Kota' };
const ABEPURA = { storeId: id(2), storeName: 'Toko Jayapura Abepura' };

/** A drawn phone with a cracked screen. */
const PHOTO =
  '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';

export function createDemoMissedRepairs(
  now: number,
  wait: () => Promise<void> = () => Promise.resolve(),
): MissedRepairControls {
  let missed: MissedRepairs = {
    fewer: [
      { ...ABEPURA, count: 4, usual: 12, behindSince: null },
      {
        storeId: id(3),
        storeName: 'Toko Manokwari',
        count: 9,
        usual: 21,
        behindSince: now - 3 * DAY,
      },
    ],
    items: [
      {
        kind: 'report',
        id: id(11),
        ...ABEPURA,
        at: now - 20 * HOUR,
        hasPhoto: true,
        decision: null,
        device: 'Samsung Galaxy A14',
        problem: 'Layar pecah, sudah diganti LCD',
        when: 'yesterday',
        paid: 450_000,
        phone: '0812-4433-2211',
        servisan: [
          {
            id: id(21),
            number: 'B4M-0187',
            customer: 'Yosep Wenda',
            device: 'Samsung Galaxy A14 5G',
            createdAt: now - 2 * DAY,
            sameNumber: false,
          },
          {
            id: id(22),
            number: 'B4M-0171',
            customer: 'Marta Itlay',
            device: 'Samsung Galaxy A13',
            createdAt: now - 5 * DAY,
            sameNumber: true,
          },
        ],
      },
      {
        kind: 'report',
        id: id(12),
        ...ABEPURA,
        at: now - 5 * HOUR,
        hasPhoto: false,
        decision: null,
        device: 'Oppo A5s',
        problem: 'Tidak bisa dicas',
        when: 'thisWeek',
        paid: null,
        phone: '0821-9900-1234',
        servisan: [],
      },
      {
        kind: 'phone',
        id: id(13),
        ...SORONG,
        at: now - 3 * HOUR,
        hasPhoto: true,
        decision: null,
        what: 'Redmi 9 biru tanpa SIM',
        foundBy: 'Maria Kogoya',
      },
      {
        kind: 'report',
        id: id(14),
        ...SORONG,
        at: now - 6 * DAY,
        hasPhoto: false,
        decision: { verdict: 'true', by: 'Ocep Wanggai', at: now - 5 * DAY },
        device: 'Vivo Y12',
        problem: 'Baterai cepat habis',
        when: 'today',
        paid: 200_000,
        phone: '0813-5566-7788',
        servisan: [],
      },
    ],
    stores: [
      {
        id: SORONG.storeId,
        name: SORONG.storeName,
        printedName: 'Bolusi Sorong Kota',
        address: 'Jl. Basuki Rahmat 12, Sorong',
      },
      {
        id: ABEPURA.storeId,
        name: ABEPURA.storeName,
        printedName: 'Bolusi Abepura',
        address: 'Jl. Raya Abepura 88, Jayapura',
      },
      {
        id: id(3),
        name: 'Toko Manokwari',
        printedName: 'Bolusi Manokwari',
        address: 'Jl. Merdeka 5, Manokwari',
      },
    ],
  };
  let codes = 0;
  return {
    read: async () => {
      await wait();
      return missed;
    },
    photo: async () => {
      await wait();
      return PHOTO;
    },
    decide: async (itemId, verdict) => {
      await wait();
      missed = {
        ...missed,
        items: missed.items.map((item) =>
          item.id === itemId
            ? {
                ...item,
                decision: verdict === null ? null : { verdict, by: 'Ocep Wanggai', at: now },
              }
            : item,
        ),
      };
    },
    link: async (_storeId, replace) => {
      await wait();
      if (replace) codes += 1;
      return codes === 0 ? 'K7M2Q9XA4BRS' : `K7M2Q9XA4BR${String(codes % 10)}`;
    },
  };
}
