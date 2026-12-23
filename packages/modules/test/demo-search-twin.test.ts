/**
 * Every search in the made-up store (Latihan and the previews) finds what the real one finds. The
 * same phones, customers, items, sales and orders are recorded in both stores, and the same words
 * are looked for: typed whole, in part, misspelt, by phone number, by code and by amount.
 */
import { storeDayBounds } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { madeUpStore, realStore, type TwinStore } from './support/twin-stores.js';
import type { Module, Said, Steps } from './support/twin-reads.js';

const DAY = 86_400_000;
const today = (w: TwinStore) => storeDayBounds(w.now()).start;
const photosOf = (w: TwinStore) =>
  ['front', 'back', 'left', 'right', 'top', 'bottom'].map((slot) => ({
    slot,
    label: null,
    ref: w.receipt(),
  }));

const take =
  (
    customer: { readonly name: string; readonly phone: string | null },
    device: object,
    complaint: string,
  ) =>
  (w: TwinStore) =>
    w.repair('counter').run('openTicket', {
      customer,
      device: { color: 'Hitam', imei: null, ...device },
      complaint,
      peripherals: [],
      quoteLines: [{ kind: 'labour', description: 'Servis', amount: 950_000 }],
      photos: photosOf(w),
      repairTypes: ['screen'],
      grades: { screen: 'original' },
    });

const item =
  (name: string, code: string | null, fits: readonly object[] = []) =>
  async (w: TwinStore) => {
    const inventory = w.inventory('owner');
    const { itemId } = await inventory.run('addItem', { name, code, fits });
    await inventory.run('countStock', { counts: [{ itemId, counted: 9 }] });
    await w.sales('owner').run('setPrices', {
      itemId,
      prices: [{ categoryId: w.tenantId, price: 137_000 }],
    });
    return { itemId };
  };

const sold = (items: readonly string[], buyer?: string) => (w: TwinStore, s: Said) =>
  w.sales('counter').run('recordSale', {
    customerId: buyer === undefined ? null : s[buyer].customerId,
    lines: items.map((one) => ({ itemId: s[one].itemId, qty: 1 })),
    payments: [{ account: 'cash', amount: 137_000 * items.length }],
  });

const ordered =
  (supplier: string, items: readonly string[], note: string | null) => (w: TwinStore, s: Said) =>
    w.purchasing('owner').run('draftOrder', {
      supplierId: s[supplier].supplierId,
      note,
      lines: items.map((one) => ({ itemId: s[one].itemId, qty: 5 })),
      place: true,
    });

const billed = (supplier: string, supplierRef: string) => (w: TwinStore, s: Said) =>
  w.purchasing('owner').run('recordBill', {
    supplierId: s[supplier].supplierId,
    orderId: null,
    supplierRef,
    billedOn: today(w) - 2 * DAY,
    dueOn: null,
    charges: 0,
    discount: 0,
    note: null,
    lines: [{ itemId: s['glass'].itemId, qty: 4, unitPrice: 25_000 }],
  });

const supplier = (name: string, phone: string | null) => (w: TwinStore) =>
  w.purchasing('owner').run('addSupplier', { name, phone, note: null });

const STEPS: Steps<TwinStore> = {
  'own words': (w) =>
    w.words('owner').run('changeSearchWords', { groups: [['jempol', 'sidik jari']] }),
  'screen of Melkianus': take(
    { name: 'Melkianus Wanggai', phone: '0813-4477-2211' },
    { brand: 'Zentara', model: 'Nova 57 Pro', imei: '356789104455660' },
    'Layar retak setelah jatuh',
  ),
  'battery of Melki': take(
    { name: 'Melki Yoku', phone: '0821-9090-1177' },
    { brand: 'Zentara', model: 'Nova 57' },
    'Baterai cepat habis',
  ),
  'charging of Oktovina': take(
    { name: 'Oktovina Rumbiak', phone: null },
    { brand: 'Vortiq', model: 'X9' },
    'Tidak bisa dicas, sidik jari mati',
  ),
  glass: item('Tempered Glass Zentara Nova 57', 'TG-Z57', [{ brand: 'Zentara', model: 'Nova 57' }]),
  charger: item('Charger Vortiq 33W Type-C', null),
  screen: item('LCD Zentara Nova 57 Pro Original', 'LCD-NV57', [
    { brand: 'Zentara', model: 'Nova 57 Pro' },
  ]),
  case: item('Softcase Bening Vortiq X9', null),
  'glass sold': sold(['glass'], 'screen of Melkianus'),
  'charger and case sold': sold(['charger', 'case']),
  'two sold to Melki': sold(['glass', 'charger'], 'battery of Melki'),
  Anugrah: supplier('Sumber Anugrah Zentara', '0812 7788 3344'),
  Berkat: supplier('UD Berkat Vortiq', null),
  'order of glass': ordered('Anugrah', ['glass', 'screen'], 'Kirim lewat Kapal Ciremai'),
  'order of chargers': ordered('Berkat', ['charger'], null),
  'bill INV': billed('Anugrah', 'INV/2291-Z'),
  'bill other': billed('Berkat', 'VQ-88'),
  'glass damaged': (w, s) =>
    w.inventory('owner').run('moveToRusak', {
      itemId: s['glass'].itemId,
      qty: 1,
      cause: 'supplier',
      note: 'Pecah',
    }),
  returned: (w, s) =>
    w.purchasing('owner').run('sendReturn', {
      supplierId: s['Anugrah'].supplierId,
      orderId: null,
      reason: 'Pecah di kapal',
      lines: [{ itemId: s['glass'].itemId, qty: 1, place: 'rusak' }],
    }),
  price: (w) =>
    w.repair('owner').run('savePrices', {
      rows: [
        ['screen', 'original', 'Nova 57 Pro'],
        ['screen', 'original', 'Nova 57'],
        ['battery', 'original', 'Nova 57'],
      ].map(([repairType, grade, model], n) => ({
        repairType,
        grade,
        models: [{ brand: 'Zentara', model }],
        amount: 300_000 + n * 50_000,
      })),
    }),
};

interface Search {
  readonly of: Module;
  readonly query: string;
  /** The words looked for; a list of whole inputs where the search takes more than words. */
  readonly words: readonly string[];
  readonly input?: (text: string, w: TwinStore, s: Said) => object;
  /** The row's own id. */
  readonly id?: string;
}

const PHONES = [
  'zentara',
  'nova 57',
  'nova57',
  'zentra nva',
  'nova 57 pro',
  'layar',
  'lcd retak',
  'vortiq x9',
  'batre',
  'tidak bisa cas',
  'jempol',
  '356789104455660',
  '4455660',
];
const PEOPLE = [
  'melkianus',
  'melki',
  'melkyanus wangai',
  'wanggai',
  'oktovina',
  'okto rumbiak',
  '081344772211',
  '+62 813 4477 2211',
  '4477',
  '2211',
];
const GOODS = [
  'tempered',
  'antigores nova 57',
  'tg-z57',
  'TGZ57',
  'charger',
  'cas vortiq',
  'casan type c',
  '33w',
  'lcd nova 57 pro',
  'layar zentara',
  'softcase x9',
  'casing bening',
];
const most = { limit: 50 };
const plain = (text: string) => ({ text });

const SEARCHES: Readonly<Record<string, Search>> = {
  Servisan: {
    of: 'repair',
    query: 'searchTickets',
    words: [...PHONES, ...PEOPLE],
    input: (text) => ({ text, ...most }),
  },
  Pelanggan: {
    of: 'repair',
    query: 'searchCustomers',
    words: [...PEOPLE, 'zentara'],
    input: (text) => ({ text, ...most }),
  },
  'Pelanggan di Kasir': {
    of: 'sales',
    query: 'saleCustomers',
    words: ['', ...PEOPLE],
    input: (text) => ({ text, ...most }),
  },
  'Daftar harga': { of: 'repair', query: 'priceList', words: PHONES, input: plain },
  Barang: { of: 'inventory', query: 'listItems', words: GOODS, input: plain },
  'Barang, diurutkan': {
    of: 'inventory',
    query: 'listItems',
    words: GOODS,
    input: (text) => ({ text, sort: 'name.asc' }),
  },
  'Kode barang': {
    of: 'inventory',
    query: 'findByCode',
    words: ['TG-Z57', 'tg-z57', 'LCD-NV57', 'Z57'],
    input: (code) => ({ code }),
  },
  'Barang untuk HP': {
    of: 'inventory',
    query: 'itemsFitting',
    words: ['Nova 57', 'nova 57', 'Nova 57 Pro', 'Nova 5'],
    input: (model) => ({ brand: 'Zentara', model }),
  },
  Penjualan: {
    of: 'sales',
    query: 'findSales',
    words: [
      ...GOODS,
      ...PEOPLE,
      '137000',
      'Rp274.000',
      '274.000 charger',
      'charger melki',
      'glass melki',
    ],
    input: (text) => ({ text, ...most }),
  },
  Supplier: {
    of: 'purchasing',
    query: 'listSuppliers',
    words: ['anugrah', 'anugerah', 'sumber', 'berkat', 'UD', '7788', '081277883344', 'zentara'],
    input: plain,
  },
  Pesanan: {
    of: 'purchasing',
    query: 'listOrders',
    words: ['anugrah', 'berkat', 'ciremai', 'glass', 'charger', 'nova 57', 'zzz'],
    input: plain,
  },
  Tagihan: {
    of: 'purchasing',
    query: 'listBills',
    words: ['anugrah', 'INV/2291', '2291', 'vq-88', 'VQ', 'glass', 'zzz'],
    input: (text) => ({ text, filter: 'all' }),
  },
  Retur: {
    of: 'purchasing',
    query: 'listReturns',
    words: ['anugrah', 'berkat', 'pecah', 'glass', 'kapal', 'zzz'],
    input: (text) => ({ text, filter: 'all' }),
  },
};

type Found = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** What each search finds of the steps' own records, best first, named by the step. */
async function finds(w: TwinStore): Promise<Found> {
  const said: Record<string, unknown> = {};
  const names = new Map<string, string>();
  const learn = (value: unknown, name: string): void => {
    if (typeof value === 'string' && value !== '' && !names.has(value)) names.set(value, name);
    if (typeof value === 'object' && value !== null) {
      for (const [key, one] of Object.entries(value)) learn(one, `${name}.${key}`);
    }
  };
  for (const [name, step] of Object.entries(STEPS)) {
    try {
      said[name] = await step(w, said);
    } catch (error) {
      throw new Error(`${name}: ${String(error)}`, { cause: error });
    }
    learn(said[name], name);
  }
  const found: Record<string, Record<string, unknown>> = {};
  for (const [name, { of, query, words, input = plain }] of Object.entries(SEARCHES)) {
    const heard: Record<string, unknown> = (found[name] = {});
    for (const text of words) {
      const { rows } = await w[of]('owner').query(query, input(text, w, said));
      heard[text] = (rows as { id: string }[]).flatMap((row) => names.get(row.id) ?? []);
    }
  }
  await w.close();
  return found;
}

let real: Found;
let madeUp: Found;
beforeAll(async () => {
  const { store } = await realStore(7701);
  const now = store.now();
  real = await finds(store);
  madeUp = await finds(await madeUpStore(true, now));
}, 120_000);

test.each(Object.keys(SEARCHES))('%s', (name) => {
  expect(madeUp[name]).toEqual(real[name]);
  expect(Object.values(real[name]!).flat().length).toBeGreaterThan(0);
});
