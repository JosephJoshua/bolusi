// A realistic store history for the sync benchmarks: tickets written through the real repair
// commands on one counter device, with the mix of journeys a busy store sees (returning customers,
// technician quote proposals, parts waits, cancellations, corrected customer details, paid
// handovers). With `salesPerDay`, the store also sells goods from a catalog through the real sales
// commands and runs its Kas day: costs with a receipt photo, the evening bank deposit and the
// closing cash count, with a weekly supplier delivery to refill what sold.
import type { SignedOperation } from '@bolusi/schemas';
import { mulberry32, type Prng } from '@bolusi/test-support';
import { readWireOps } from '@bolusi/test-support/chaos';

import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from '../test/support/repair-harness.js';

const FIRST_NAMES = [
  'Yohanis',
  'Maria',
  'Yakobus',
  'Agustina',
  'Markus',
  'Elisabeth',
  'Petrus',
  'Fransiska',
  'Daniel',
  'Ruth',
  'Andreas',
  'Selfina',
  'Simon',
  'Yuliana',
  'Musa',
  'Dorkas',
  'Budi',
  'Siti',
  'Ahmad',
  'Dewi',
];
const LAST_NAMES = [
  'Wenda',
  'Kogoya',
  'Tabuni',
  'Wonda',
  'Mandacan',
  'Rumbiak',
  'Kambu',
  'Yoku',
  'Ayomi',
  'Saragih',
  'Sinaga',
  'Pratama',
  'Wibowo',
  'Kurniawan',
  'Hutagalung',
  'Mofu',
  'Rumere',
  'Iba',
  'Krey',
  'Sawaki',
];
const DEVICES = [
  ['Samsung', 'Galaxy A14'],
  ['Samsung', 'Galaxy A05s'],
  ['Oppo', 'A17'],
  ['Oppo', 'Reno 8'],
  ['Vivo', 'Y17s'],
  ['Xiaomi', 'Redmi Note 12'],
  ['Xiaomi', 'Redmi 13C'],
  ['Realme', 'C55'],
  ['Infinix', 'Hot 40'],
  ['Apple', 'iPhone 11'],
  ['Apple', 'iPhone XR'],
  ['Nokia', '105'],
] as const;
const COLORS = ['Hitam', 'Putih', 'Biru', 'Hijau', 'Ungu', 'Emas'];
const COMPLAINTS = [
  'Layar retak, sentuhan tidak responsif',
  'Tidak bisa dicas, port longgar',
  'Baterai cepat habis dan kembung',
  'Mati total setelah jatuh ke air',
  'Speaker tidak bunyi saat telepon',
  'Kamera belakang buram',
  'Lupa pola kunci, minta reset',
  'Sinyal hilang, tidak baca SIM',
];
const PARTS = [
  ['LCD original', 650_000],
  ['Baterai', 250_000],
  ['Konektor cas', 120_000],
  ['Speaker', 90_000],
  ['Kamera belakang', 300_000],
  ['Flex on/off', 80_000],
] as const;

export interface StoreHistoryOptions {
  readonly days: number;
  readonly ticketsPerDay: number;
  readonly seed: number;
  /** Goods sales a day at the counter, with the Kas day around them. Default none (repairs only). */
  readonly salesPerDay?: number;
  /** Items in the catalog the sales pick from. Default 5,000, about the larger store's Olsera list. */
  readonly catalogItems?: number;
  /** Tickets still in the shop at the end, in every stage a busy counter sees. Default none. */
  readonly openTickets?: number;
  /** Called after each simulated day, for progress output on long runs. */
  readonly onDay?: (day: number) => void;
  /** Write into this business, store and people (cashier, technicians, nobody, owner, store
   *  owner) instead of made-up ones, as `openRepairHarness` takes them. */
  readonly shared?: { tenantId: string; storeId: string; users: readonly string[] };
}

export interface StoreHistory {
  /** Every op the store wrote, in the order the server would have accepted them. */
  readonly ops: readonly SignedOperation[];
  readonly tickets: number;
  readonly sales: number;
  readonly writer: RepairHarness;
  /** How long each command and query took on the first and on the last day, by name. */
  readonly timings: { readonly first: Timings; readonly last: Timings };
}

/** Total milliseconds and calls, by `module.command` name. */
export type Timings = Map<string, { ms: number; calls: number }>;

const TIMED = [
  'run',
  'sales',
  'money',
  'moneyQuery',
  'runInventory',
  'purchasing',
  'query',
] as const;

/** Times every command and query `h` runs into whichever map `into()` names at the time. */
function timeCalls(h: RepairHarness, into: () => Timings | null): void {
  const calls = h as unknown as Record<
    string,
    (name: string, ...rest: unknown[]) => Promise<unknown>
  >;
  for (const method of TIMED) {
    const call = calls[method]!.bind(h);
    calls[method] = async (name, ...rest) => {
      const started = performance.now();
      try {
        return await call(name, ...rest);
      } finally {
        const timings = into();
        if (timings !== null) {
          const entry = timings.get(name) ?? { ms: 0, calls: 0 };
          entry.ms += performance.now() - started;
          entry.calls += 1;
          timings.set(name, entry);
        }
      }
    };
  }
}

const pick = <T>(prng: Prng, items: readonly T[]): T => items[Math.floor(prng() * items.length)]!;

/** Syllables for clan and given names beyond the common lists, so the name vocabulary keeps growing. */
const SYLLABLES = [
  'ya',
  'ko',
  'bu',
  'we',
  'nda',
  'ru',
  'mi',
  'ta',
  'se',
  'lo',
  'ma',
  'ni',
  'ka',
  'pa',
];

/** About half the customers have a third, less common name, as a real store's book does. */
function customerName(prng: Prng): string {
  const name = `${pick(prng, FIRST_NAMES)} ${pick(prng, LAST_NAMES)}`;
  if (prng() < 0.5) return name;
  const length = 2 + Math.floor(prng() * 2);
  const rare = Array.from({ length }, () => pick(prng, SYLLABLES)).join('');
  return `${name} ${rare[0]!.toUpperCase()}${rare.slice(1)}`;
}

const digits = (prng: Prng, count: number): string =>
  Array.from({ length: count }, () => Math.floor(prng() * 10)).join('');

/** A random IMEI with a valid check digit, as the intake form requires. */
function imei(prng: Prng): string {
  const body = digits(prng, 14);
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    let d = Number(body[13 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

/** Write `days × ticketsPerDay` ticket journeys and return the resulting signed op stream. */
export async function writeStoreHistory(options: StoreHistoryOptions): Promise<StoreHistory> {
  const prng = mulberry32(options.seed);
  const writer = await openRepairHarness(options.seed, options.shared);
  const timings = { first: new Map(), last: new Map() } as const;
  let today: Timings | null = null;
  timeCalls(writer, () => today);
  const customers: string[] = [];
  let tickets = 0;
  let sales = 0;
  const salesPerDay = options.salesPerDay ?? 0;
  const shop = salesPerDay > 0 ? await openShop(writer, prng, options.catalogItems ?? 5_000) : null;

  for (let day = 0; day < options.days; day += 1) {
    const dayStart = writer.now();
    today = day === 0 ? timings.first : day === options.days - 1 ? timings.last : null;
    // Repairs and sales interleave through the day, as they do at one counter.
    const work = [
      ...Array.from({ length: options.ticketsPerDay }, () => 'ticket' as const),
      ...Array.from({ length: salesPerDay }, () => 'sale' as const),
    ];
    for (let i = work.length - 1; i > 0; i -= 1) {
      const j = Math.floor(prng() * (i + 1));
      [work[i], work[j]] = [work[j]!, work[i]!];
    }
    for (const [i, kind] of work.entries()) {
      if (kind === 'ticket') {
        await writeTicketJourney(writer, prng, customers);
        tickets += 1;
      } else {
        await writeSale(writer, prng, shop!);
        sales += 1;
      }
      if (shop !== null && i % Math.ceil(work.length / 3) === 0) await writeCost(writer, prng);
    }
    if (shop !== null) {
      await closeKasDay(writer, shop);
      if (day % 7 === 6) await restock(writer, shop);
    }
    // The next day starts a day after this one did.
    writer.advance(Math.max(0, dayStart + DAY_MS - writer.now()));
    options.onDay?.(day + 1);
  }
  for (let i = 0; i < (options.openTickets ?? 0); i += 1) {
    await writeOpenTicket(writer, prng, customers);
    tickets += 1;
  }

  today = null;
  return { ops: await readWireOps(writer.db), tickets, sales, writer, timings };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Accessories a phone shop sells over the counter, with their Umum price. */
const GOODS = [
  ['Softcase', 35_000],
  ['Hardcase', 50_000],
  ['Tempered glass', 25_000],
  ['Anti spy glass', 45_000],
  ['Charger 25W', 120_000],
  ['Kabel data USB-C', 35_000],
  ['Kabel data Lightning', 45_000],
  ['Headset', 40_000],
  ['TWS', 150_000],
  ['Powerbank 10000mAh', 175_000],
  ['Kartu memori 32GB', 75_000],
  ['Holder motor', 60_000],
] as const;
/** Catalog rows: goods kinds for the phone models a shop stocks for, in a few grades. */
const MODELS = [
  'Galaxy A14',
  'Galaxy A05s',
  'Galaxy A15',
  'Galaxy A25',
  'Oppo A17',
  'Oppo A18',
  'Oppo Reno 8',
  'Vivo Y17s',
  'Vivo Y03',
  'Redmi Note 12',
  'Redmi 13C',
  'Redmi A3',
  'Realme C55',
  'Realme C51',
  'Infinix Hot 40',
  'Infinix Smart 8',
  'iPhone 11',
  'iPhone 13',
  'iPhone XR',
  'Tecno Spark 20',
] as const;
const GRADES = ['', 'Premium', 'Original', 'Grade A', 'Murah'] as const;
const SHELF_STOCK = 12;
/** Lines on one supplier order of the weekly delivery. */
const ORDER_LINES = 400;

interface Shop {
  readonly items: readonly { readonly itemId: string; readonly price: number }[];
  /** Pieces on the shelf, per item, as the counter's sales left them. */
  readonly onHand: number[];
  readonly supplierId: string;
  readonly qris: string;
  readonly bank: string;
}

/** The store's catalog, its first count, a supplier, a QRIS account, a bank account and a float. */
async function openShop(h: RepairHarness, prng: Prng, size: number): Promise<Shop> {
  const items: { itemId: string; price: number }[] = [];
  for (let i = 0; i < size; i += 1) {
    const [goods, basePrice] = GOODS[i % GOODS.length]!;
    const model = MODELS[Math.floor(i / GOODS.length) % MODELS.length]!;
    const grade = GRADES[Math.floor(i / (GOODS.length * MODELS.length)) % GRADES.length]!;
    const round = Math.floor(i / (GOODS.length * MODELS.length * GRADES.length));
    const name = [goods, model, grade, round > 0 ? `V${round}` : ''].filter(Boolean).join(' ');
    const price = basePrice + Math.floor(prng() * 6) * 5_000;
    const { itemId } = (await h.runInventory(
      'addItem',
      { name, code: digits(prng, 13), fits: [] },
      h.storeOwnerId,
    )) as { itemId: string };
    await h.sales('setPrices', { itemId, prices: [{ categoryId: h.tenantId, price }] }, h.ownerId);
    items.push({ itemId, price });
  }
  for (let i = 0; i < items.length; i += 500) {
    await h.runInventory(
      'countStock',
      {
        counts: items.slice(i, i + 500).map(({ itemId }) => ({ itemId, counted: SHELF_STOCK })),
      },
      h.storeOwnerId,
    );
  }
  const { supplierId } = (await h.purchasing(
    'addSupplier',
    { name: 'Grosir Aksesoris Jayapura', phone: '081234567890', note: null },
    h.storeOwnerId,
  )) as { supplierId: string };
  const account = async (kind: 'qris' | 'transfer', name: string) =>
    `account:${((await h.money('saveAccount', { kind, name }, h.storeOwnerId)) as { accountId: string }).accountId}`;
  const qris = await account('qris', 'QRIS toko');
  const bank = await account('transfer', 'BRI toko');
  await h.money(
    'moveCash',
    { kind: 'float', amount: 500_000, reason: 'Modal kembalian' },
    h.cashierId,
  );
  return { items, onHand: items.map(() => SHELF_STOCK), supplierId, qris, bank };
}

/** One to three items, mostly one piece each, paid in cash or by QRIS. */
async function writeSale(h: RepairHarness, prng: Prng, shop: Shop): Promise<void> {
  const lines: { itemId: string; qty: number }[] = [];
  let total = 0;
  const count = 1 + Math.floor(prng() * prng() * 3);
  for (let i = 0; i < count; i += 1) {
    const index = Math.floor(prng() * shop.items.length);
    const item = shop.items[index]!;
    if (shop.onHand[index]! < 1 || lines.some((line) => line.itemId === item.itemId)) continue;
    const qty = shop.onHand[index]! > 1 && prng() < 0.15 ? 2 : 1;
    shop.onHand[index]! -= qty;
    lines.push({ itemId: item.itemId, qty });
    total += item.price * qty;
  }
  if (lines.length === 0) return;
  const byQris = prng() < 0.3;
  await h.sales(
    'recordSale',
    {
      customerId: null,
      lines,
      payments: [
        byQris
          ? { account: shop.qris, amount: total }
          : { account: 'cash', amount: total, tendered: Math.ceil(total / 50_000) * 50_000 },
      ],
    },
    h.cashierId,
  );
}

const COSTS = [
  ['utilities', 'Token listrik', 50_000],
  ['meals', 'Makan siang', 45_000],
  ['transport', 'Ojek ambil part', 20_000],
  ['supplies', 'Plastik dan lakban', 15_000],
] as const;

/** A small store cost out of the drawer, with its receipt photo, most days a few times. */
async function writeCost(h: RepairHarness, prng: Prng): Promise<void> {
  if (prng() < 0.4) return;
  const [category, reason, amount] = pick(prng, COSTS);
  await h.money(
    'moveCash',
    { kind: 'expense', amount, reason, category, receipt: h.photo(3) },
    h.cashierId,
  );
}

/** The evening: the day's takings go to the bank, the float stays, and the drawer is counted. */
async function closeKasDay(h: RepairHarness, shop: Shop): Promise<void> {
  const drawer = async () =>
    (
      (await h.moneyQuery('cashDrawer', { drawer: 'cash' }, h.storeOwnerId)).rows[0] as {
        expected: number;
      }
    ).expected;
  const takings = (await drawer()) - 500_000;
  if (takings > 0) {
    await h.money(
      'moveCash',
      { kind: 'deposit', amount: takings, reason: 'Setor harian', account: shop.bank },
      h.storeOwnerId,
    );
  }
  await h.money('countCash', { counted: await drawer() }, h.cashierId);
}

/** The weekly delivery from the supplier fills every item back up to its shelf stock. */
async function restock(h: RepairHarness, shop: Shop): Promise<void> {
  const lines = shop.items
    .map(({ itemId }, index) => ({ itemId, qty: SHELF_STOCK - shop.onHand[index]! }))
    .filter((line) => line.qty > 0);
  const price = new Map(shop.items.map((item) => [item.itemId, item.price]));
  for (let i = 0; i < lines.length; i += ORDER_LINES) {
    const order = lines.slice(i, i + ORDER_LINES);
    const { orderId } = (await h.purchasing(
      'draftOrder',
      { supplierId: shop.supplierId, note: null, lines: order, place: true },
      h.storeOwnerId,
    )) as { orderId: string };
    await h.purchasing(
      'receiveOrder',
      {
        orderId,
        lines: order.map(({ itemId, qty }) => ({
          itemId,
          qty,
          unitCost: Math.round(price.get(itemId)! * 0.55),
        })),
      },
      h.storeOwnerId,
    );
  }
  shop.onHand.fill(SHELF_STOCK);
}

/** Work photos are the technician's own captures, so the server binds them to the technician. */
const techPhoto = (h: RepairHarness, n: number) => ({ ...h.photo(n), userId: h.technicianId });

async function openStoreTicket(h: RepairHarness, prng: Prng, customers: string[]) {
  const returning = customers.length > 0 && prng() < 0.35;
  const [brand, model] = pick(prng, DEVICES);
  const [part, price] = pick(prng, PARTS);
  const opened = (await h.run(
    'openTicket',
    intake(h, {
      customer: returning
        ? { customerId: pick(prng, customers) }
        : {
            name: customerName(prng),
            phone: `08${digits(prng, 10)}`,
          },
      device: { brand, model, color: pick(prng, COLORS), imei: imei(prng) },
      complaint: pick(prng, COMPLAINTS),
      quoteLines: [
        { kind: 'part', description: part, amount: price },
        { kind: 'labour', description: 'Jasa pasang', amount: 50_000 },
      ],
    }),
    h.cashierId,
  )) as { ticketId: string; customerId: string };
  if (!returning) customers.push(opened.customerId);
  return { ...opened, returning };
}

/** A ticket still in the shop: waiting, with a technician, waiting for parts or for pickup. */
async function writeOpenTicket(h: RepairHarness, prng: Prng, customers: string[]): Promise<void> {
  const { ticketId } = await openStoreTicket(h, prng, customers);
  const stage = prng();
  if (stage < 0.3) return;
  await h.run('assignTechnician', { ticketId, technicianId: h.technicianId }, h.cashierId);
  if (stage < 0.45) return;
  await h.run('startWork', { ticketId, beforePhotos: [techPhoto(h, 9)] }, h.technicianId);
  if (prng() < 0.3) {
    await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: 'Baterai', amount: 250_000, reason: 'Ikut rusak' },
      h.technicianId,
    );
  }
  if (stage < 0.7) return;
  if (stage < 0.8) {
    await h.run(
      'markWaitingForParts',
      { ticketId, note: 'Tunggu part dari Jayapura' },
      h.technicianId,
    );
    return;
  }
  await h.run(
    'markRepaired',
    { ticketId, note: 'Sudah dites', afterPhotos: [techPhoto(h, 10)] },
    h.technicianId,
  );
}

async function writeTicketJourney(
  h: RepairHarness,
  prng: Prng,
  customers: string[],
): Promise<void> {
  const opened = await openStoreTicket(h, prng, customers);
  const { ticketId } = opened;

  // A typo in a new customer's details is corrected while the phone is still in the shop.
  if (!opened.returning && prng() < 0.03) {
    await h.run(
      'correctCustomerDetails',
      {
        customerId: opened.customerId,
        name: customerName(prng),
        phone: `08${digits(prng, 10)}`,
      },
      h.cashierId,
    );
  }

  if (prng() < 0.25) {
    await h.run('assignTechnician', { ticketId, technicianId: h.technicianId }, h.cashierId);
  }
  await h.run('startWork', { ticketId, beforePhotos: [techPhoto(h, 9)] }, h.technicianId);
  if (prng() < 0.2) {
    await h.run(
      'markWaitingForParts',
      { ticketId, note: 'Tunggu part dari Jayapura' },
      h.technicianId,
    );
    await h.run('startWork', { ticketId }, h.technicianId);
  }
  if (prng() < 0.3) {
    const [extra, extraPrice] = pick(prng, PARTS);
    const { lineId } = (await h.run(
      'proposeQuoteChange',
      { ticketId, kind: 'part', description: extra, amount: extraPrice, reason: 'Ikut rusak' },
      h.technicianId,
    )) as { lineId: string };
    if (prng() < 0.75) {
      await h.run('applyProposal', { ticketId, lineId, customerAgreed: true }, h.cashierId);
    } else {
      await h.run('declineProposal', { ticketId, lineId, note: 'Pelanggan tolak' }, h.cashierId);
    }
  }
  if (prng() < 0.08) {
    await h.run('cancelTicket', { ticketId, reason: 'Pelanggan batal' }, h.storeOwnerId);
  } else {
    await h.run(
      'markRepaired',
      { ticketId, note: 'Sudah dites', afterPhotos: [techPhoto(h, 10)] },
      h.technicianId,
    );
  }
  await h.run('returnDevice', await paidHandover(h, ticketId), h.cashierId);
}
