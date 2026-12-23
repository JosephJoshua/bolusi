// The business the Tanya AI eval asks about (docs/ai.md, "Measuring the answers"): three stores and
// sixty days of servisan, sales, payments, costs, stock and supplier bills, the same on every run,
// written straight into the server's tables. The expected answers are counted from what it returns.
import { catalogKeys } from '@bolusi/modules/repair';
import type { Insertable } from 'kysely';

import type { DB } from '@bolusi/db-server';

import { uuidv7 } from '../src/uuidv7.js';
import {
  provision,
  seedDevice,
  seedUser,
  type IdentityHarness,
} from '../test/helpers/identity-app.js';

import { seedAppRecords } from './app-records.js';
import { seedChanges } from './changes.js';
import { seedChats } from './chats.js';
import { seedWhatsApp } from './whatsapp.js';

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The same numbers on every run (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** One business to ask about: its stores, people and goods, and the numbers its days are drawn from. */
export interface Shop {
  /** The moment every question is asked. */
  readonly now: number;
  readonly seed: number;
  readonly stores: readonly [string, string, string];
  /** Two at each store; the first does about two thirds of the work. */
  readonly technicians: readonly (readonly [string, string])[];
  readonly phones: readonly (readonly [brand: string, model: string])[];
  readonly repairs: readonly (readonly [complaint: string, repair: string, price: number])[];
  readonly customers: readonly string[];
  /** The part a repair takes is the first whose first word the repair's name holds. */
  readonly parts: readonly string[];
  /** The first is sold most. */
  readonly goods: readonly (readonly [name: string, price: number])[];
  readonly costs: readonly (readonly [category: string, reason: string, amount: number])[];
  /** The store that took in and sold far less this last week. */
  readonly slowStore: number;
  /** The servisan price list: repair type, part grade, phone (an index of `phones`), price. */
  readonly prices?: readonly (readonly [
    type: string,
    grade: string | null,
    phone: number,
    price: number,
  ])[];
  readonly suppliers: readonly string[];
  /** What each part was last bought for, a piece. */
  readonly boughtFor?: Readonly<Record<string, number>>;
  readonly bills: readonly {
    readonly supplier: number;
    readonly part: string;
    readonly qty: number;
    readonly price: number;
    readonly dueInDays: number;
  }[];
}

/** The shop the assistant was tuned against. */
export const SHOP: Shop = {
  now: Date.UTC(2026, 11, 17, 5),
  seed: 20_261_217,
  stores: ['Sorong Kota', 'Sentani', 'Manokwari'],
  technicians: [
    ['Andi', 'Beni'],
    ['Citra', 'Dedi'],
    ['Edo', 'Fitri'],
  ],
  phones: [
    ['Samsung', 'Galaxy A15'],
    ['Samsung', 'Galaxy A55'],
    ['Xiaomi', 'Redmi Note 13'],
    ['OPPO', 'A58'],
    ['Vivo', 'Y21'],
    ['Apple', 'iPhone 11'],
  ],
  repairs: [
    ['LCD pecah', 'Ganti LCD', 650_000],
    ['Baterai cepat habis', 'Ganti baterai', 250_000],
    ['Tidak bisa dicas', 'Ganti konektor cas', 150_000],
    ['Mati total', 'Perbaikan IC power', 450_000],
  ],
  customers: [
    'Yakobus Wanggai',
    'Maria Kambu',
    'Siti Rahma',
    'Yosef Mambor',
    'Rina Sari',
    'Paulus Rumbiak',
    'Dewi Lestari',
    'Agus Salim',
  ],
  parts: [
    'LCD Samsung A15',
    'LCD Samsung A55',
    'LCD iPhone 11',
    'Baterai iPhone 11',
    'Baterai Redmi Note 13',
    'Konektor cas Vivo Y21',
  ],
  goods: [
    ['Tempered glass A15', 25_000],
    ['Casing iPhone 11 bening', 75_000],
    ['Charger Vivan 20W', 95_000],
    ['Kabel Type-C Robot', 35_000],
    ['Earphone JBL C50', 120_000],
  ],
  costs: [
    ['electricity', 'Token listrik', 200_000],
    ['transport', 'Bensin motor', 50_000],
    ['meals', 'Makan siang karyawan', 90_000],
  ],
  slowStore: 1,
  prices: [
    ['screen', 'original', 0, 650_000],
    ['screen', 'kw', 0, 350_000],
    ['screen', 'original', 1, 1_100_000],
    ['battery', null, 0, 200_000],
    ['battery', null, 2, 180_000],
    ['battery', null, 5, 450_000],
  ],
  suppliers: ['Sumber Jaya', 'Papua Cellular'],
  boughtFor: {
    'LCD Samsung A15': 300_000,
    'LCD Samsung A55': 520_000,
    'LCD iPhone 11': 420_000,
    'Baterai iPhone 11': 95_000,
    'Baterai Redmi Note 13': 80_000,
    'Konektor cas Vivo Y21': 35_000,
  },
  bills: [
    { supplier: 0, part: 'LCD iPhone 11', qty: 10, price: 420_000, dueInDays: -4 },
    { supplier: 1, part: 'Baterai iPhone 11', qty: 20, price: 95_000, dueInDays: 12 },
  ],
};

/** Another business on another day, for the questions the assistant was never tuned against. */
export const FRESH_SHOP: Shop = {
  // Monday 9 November 2026, 18.00 WIT.
  now: Date.UTC(2026, 10, 9, 9),
  seed: 7_311,
  stores: ['Nabire', 'Fakfak', 'Timika Indah'],
  technicians: [
    ['Hendrik', 'Lukas'],
    ['Yuliana', 'Markus'],
    ['Oktovianus', 'Ferdi'],
  ],
  phones: [
    ['Infinix', 'Hot 40'],
    ['Samsung', 'Galaxy A06'],
    ['Xiaomi', 'Redmi 12C'],
    ['Realme', 'C67'],
    ['Apple', 'iPhone XR'],
  ],
  repairs: [
    ['Layar bergaris', 'Ganti LCD', 550_000],
    ['Baterai kembung', 'Ganti baterai', 225_000],
    ['Suara kecil', 'Ganti speaker', 175_000],
    ['Bootloop', 'Flash software', 120_000],
  ],
  customers: [
    'Fransiska Tebai',
    'Hasan Basri',
    'Yohana Gobai',
    'Nurul Hidayah',
    'Melkias Pigai',
    'Sri Wahyuni',
    'Barnabas Kogoya',
  ],
  parts: [
    'LCD Infinix Hot 40',
    'LCD iPhone XR',
    'Baterai Redmi 12C',
    'Baterai iPhone XR',
    'Speaker Realme C67',
  ],
  goods: [
    ['Kabel data Baseus 1m', 45_000],
    ['Softcase Redmi 12C', 30_000],
    ['Powerbank Robot 10000', 185_000],
    ['Charger Oraimo 18W', 85_000],
    ['Anti gores iPhone XR', 40_000],
    ['Memory card 64GB', 90_000],
  ],
  costs: [
    ['supplies', 'Plastik dan tisu', 65_000],
    ['transport', 'Ongkos ojek', 40_000],
    ['electricity', 'Pulsa listrik', 300_000],
  ],
  slowStore: 2,
  suppliers: ['Mitra Part Makassar', 'Surabaya Gadget'],
  bills: [
    { supplier: 0, part: 'LCD iPhone XR', qty: 8, price: 510_000, dueInDays: 9 },
    { supplier: 1, part: 'Baterai Redmi 12C', qty: 30, price: 70_000, dueInDays: -6 },
  ],
};

export interface World {
  readonly shop: Shop;
  readonly h: IdentityHarness;
  readonly tenantId: string;
  readonly owner: string;
  readonly manager: string;
  readonly token: string;
  readonly storeIds: readonly string[];
  readonly customers: readonly Insertable<DB['repairCustomers']>[];
  readonly tickets: readonly Insertable<DB['repairTickets']>[];
  readonly entries: readonly Insertable<DB['moneyEntries']>[];
  readonly sales: readonly Insertable<DB['salesSales']>[];
  readonly saleLines: readonly {
    readonly soldAt: number;
    readonly line: Insertable<DB['salesSaleLines']>;
  }[];
  readonly movements: readonly Insertable<DB['inventoryMovements']>[];
  /** The parts and goods, by name. */
  readonly items: ReadonlyMap<string, string>;
  readonly users: ReadonlyMap<string, string>;
}

export async function seedWorld(h: IdentityHarness, shop: Shop): Promise<World> {
  const { now: NOW, parts, goods } = shop;
  // Morning of the day asked, 09.00 WIT, however late in it the question comes.
  const today = Math.floor((NOW + 9 * HOUR) / DAY) * DAY;
  h.clock.set(NOW - 60 * DAY);
  const random = seeded(shop.seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  let n = 0;
  const id = (at: number): string => uuidv7(at + (n += 1) / 1_000_000);
  const { db } = h.idb;
  const p = await provision(h, {
    tenantName: 'Bolusi',
    storeNames: [...shop.stores],
    ownerName: 'Joseph',
    ownerLogin: 'owner',
  });
  const { tenantId, ownerUserId: owner } = p;
  const storeIds = p.storeIds;
  const users = new Map<string, string>();
  const technicians: string[][] = [];
  for (const [at, names] of shop.technicians.entries()) {
    const ids: string[] = [];
    for (const name of names) {
      const user = await seedUser(h, {
        tenantId,
        name,
        storeIds: [storeIds[at]!],
        roleKeys: ['technician'],
      });
      users.set(user, name);
      ids.push(user);
    }
    technicians.push(ids);
  }
  const manager = await seedUser(h, {
    tenantId,
    name: 'Marten',
    storeIds: [storeIds[0]!],
    roleKeys: ['manager'],
  });
  const device = await seedDevice(h, { tenantId, storeId: storeIds[0]! });

  const customers: Insertable<DB['repairCustomers']>[] = [];
  const tickets: Insertable<DB['repairTickets']>[] = [];
  const entries: Insertable<DB['moneyEntries']>[] = [];
  const lines: Insertable<DB['moneyLines']>[] = [];
  const movements: Insertable<DB['inventoryMovements']>[] = [];
  const sales: Insertable<DB['salesSales']>[] = [];
  const saleLines: World['saleLines'][number][] = [];

  const record = (
    storeId: string,
    at: number,
    entry: Partial<Insertable<DB['moneyEntries']>> & { kind: string; amount: string },
    book: readonly [debit: string, credit: string],
  ): void => {
    const entryId = id(at);
    entries.push({
      id: entryId,
      tenantId,
      storeId,
      createdAt: String(at),
      createdBy: owner,
      ...entry,
    });
    for (const [side, account] of [
      ['debit', book[0]],
      ['credit', book[1]],
    ] as const) {
      lines.push({
        id: `${entryId}:${side}`,
        tenantId,
        storeId,
        entryId,
        account,
        documentKind: entry.documentKind ?? null,
        documentId: entry.documentId ?? null,
        debit: side === 'debit' ? entry.amount : '0',
        credit: side === 'credit' ? entry.amount : '0',
        at: String(at),
      });
    }
  };

  const items = new Map<string, string>();
  const partCategory = id(NOW - 60 * DAY);
  const goodsCategory = id(NOW - 60 * DAY);
  for (const [categoryId, name, isPart] of [
    [partCategory, 'Sparepart', 1],
    [goodsCategory, 'Aksesoris', 0],
  ] as const) {
    await db
      .insertInto('inventoryCategories')
      .values({
        id: categoryId,
        tenantId,
        name,
        isPart,
        fields: '[]',
        nameFormat: '[]',
        archived: 0,
        createdBy: owner,
        createdAt: String(NOW - 60 * DAY),
        updatedBy: owner,
        updatedAt: String(NOW - 60 * DAY),
      })
      .execute();
  }
  for (const name of [...parts, ...goods.map(([good]) => good)]) {
    const itemId = id(NOW - 60 * DAY);
    items.set(name, itemId);
    await db
      .insertInto('inventoryItems')
      .values({
        id: itemId,
        tenantId,
        name,
        nameAuto: 0,
        categoryId: parts.includes(name) ? partCategory : goodsCategory,
        archived: 0,
        fieldValues: '{}',
        createdAt: String(NOW - 60 * DAY),
        createdBy: owner,
        updatedAt: String(NOW - 60 * DAY),
        updatedBy: owner,
      })
      .execute();
  }
  const pricedAt = String(NOW - 60 * DAY);
  await db
    .insertInto('salesPrices')
    .values(
      goods.map(([name, price]) => ({
        tenantId,
        itemId: items.get(name)!,
        categoryId: tenantId,
        price: String(price),
        setBy: owner,
        setAt: pricedAt,
      })),
    )
    .execute();
  for (const [repairType, grade, phone, amount] of shop.prices ?? []) {
    const [brand, model] = shop.phones[phone]!;
    const priceId = id(NOW - 60 * DAY);
    await db
      .insertInto('repairPrices')
      .values({
        id: priceId,
        tenantId,
        repairType,
        grade,
        amount: String(amount),
        modelsJson: JSON.stringify([{ brand, model }]),
        removed: 0,
        createdAt: pricedAt,
        updatedBy: owner,
        updatedAt: pricedAt,
      })
      .execute();
    await db
      .insertInto('repairPriceModels')
      .values(catalogKeys(brand, model).map((modelKey) => ({ priceId, modelKey, tenantId })))
      .execute();
  }
  // What the parts were last bought for: what a supplier's price list is held against (files.ts).
  const costs: Insertable<DB['inventoryCosts']>[] = [];
  const nameOf = new Map([...items].map(([name, itemId]) => [itemId, name]));
  const move = (
    storeId: string,
    itemId: string,
    kind: string,
    qty: number,
    at: number,
    use: Partial<Insertable<DB['inventoryMovements']>> = {},
  ): void => {
    movements.push({
      id: id(at),
      tenantId,
      storeId,
      itemId,
      kind,
      qty,
      at: String(at),
      userId: owner,
      place: 'stock',
      ...use,
    });
    const cost = kind === 'received' ? shop.boughtFor?.[nameOf.get(itemId) ?? ''] : undefined;
    if (cost !== undefined) {
      costs.push({
        tenantId,
        storeId,
        itemId,
        movementId: String(movements.at(-1)!.id),
        unitCost: String(cost),
        userId: owner,
        at: String(at),
      });
    }
  };

  for (const [storeAt, storeId] of storeIds.entries()) {
    for (const [name, itemId] of items) {
      const part = parts.includes(name);
      move(storeId, itemId, 'received', part ? 90 : 190, NOW - 60 * DAY + storeAt * HOUR);
    }
    const storeCustomers = shop.customers.map((name, at) => {
      const customerId = id(NOW - 60 * DAY);
      customers.push({
        id: customerId,
        tenantId,
        storeId,
        name,
        phone: `0812${String(storeAt)}${String(1_000_000 + at * 1_111)}`,
        createdBy: owner,
        createdAt: String(NOW - 60 * DAY),
        updatedBy: owner,
        updatedAt: String(NOW - 60 * DAY),
      });
      return customerId;
    });
    let number = 0;
    let sale = 0;
    for (let day = 59; day >= 0; day -= 1) {
      const morning = today - day * DAY;
      // One store takes in far fewer the last week: what "kenapa turun" has to find.
      const slow = storeAt === shop.slowStore && day < 7;
      const intakes = slow ? 1 : 3 + Math.floor(random() * 3) - storeAt;
      for (let i = 0; i < intakes; i += 1) {
        number += 1;
        const at = morning + Math.floor(random() * 4 * HOUR);
        const [brand, model] = pick(shop.phones);
        const [complaint, repair, price] = pick(shop.repairs);
        const technician = technicians[storeAt]![random() < 0.65 ? 0 : 1]!;
        const ticketId = id(at);
        const ticketNumber = `${['S', 'T', 'M'][storeAt]!}1A-${String(number).padStart(4, '0')}`;
        const doneAt = at + DAY + Math.floor(random() * 2 * DAY);
        const cancelled = random() < 0.05;
        // A few old ones never finished are the late list.
        const stuck = day > 6 && day < 12 && i === 0;
        const back = !stuck && doneAt < NOW ? doneAt : null;
        const customerId = pick(storeCustomers);
        tickets.push({
          id: ticketId,
          tenantId,
          storeId,
          ticketNumber,
          customerId,
          deviceBrand: brand,
          deviceModel: model,
          deviceColor: 'Hitam',
          complaint,
          intakeNotes: '',
          checklistJson: '[]',
          peripheralsJson: '[]',
          repairTypesJson: JSON.stringify([
            { item: repair, label: repair, warrantyDays: 30, needsVideo: false },
          ]),
          location: back === null ? 'in_store' : 'returned',
          outcome:
            back !== null
              ? cancelled
                ? 'cancelled'
                : 'repaired'
              : stuck
                ? 'in_repair'
                : 'received',
          quoteTotal: String(price),
          createdAt: String(at),
          createdBy: owner,
          updatedAt: String(back ?? at),
          technicianId: technician,
          returnedAt: back === null ? null : String(back),
          returnedBy: back === null ? null : owner,
          cancelledAt: back !== null && cancelled ? String(back) : null,
        });
        if (back === null || cancelled) continue;
        const document = {
          documentKind: 'repair.ticket',
          documentId: ticketId,
          documentLabel: ticketNumber,
        };
        const partName = parts.find((one) =>
          repair.toLowerCase().includes(one.split(' ')[0]!.toLowerCase()),
        );
        if (partName !== undefined) {
          move(storeId, items.get(partName)!, 'taken', -1, back - HOUR, {
            useKind: 'repair_ticket',
            useId: ticketId,
            useLabel: ticketNumber,
          });
        }
        record(storeId, back, { kind: 'charge', amount: String(price), ...document }, [
          'receivable',
          'service_revenue',
        ]);
        // Every fifteenth customer has not paid yet.
        if (number % 15 !== 0) {
          record(
            storeId,
            back,
            { kind: 'payment_received', amount: String(price), account: 'cash', ...document },
            ['cash', 'receivable'],
          );
        }
      }
      for (let i = 0; i < (slow ? 1 : 4); i += 1) {
        sale += 1;
        const at = morning + Math.floor(random() * 4 * HOUR);
        const saleId = id(at);
        const [name, price] = random() < 0.4 ? goods[0]! : pick(goods);
        const qty = 1 + Math.floor(random() * 2);
        const total = String(price * qty);
        const saleNumber = `J${['S', 'T', 'M'][storeAt]!}-${String(sale).padStart(4, '0')}`;
        sales.push({
          id: saleId,
          tenantId,
          storeId,
          saleNumber,
          customerId: null,
          categoryId: tenantId,
          total,
          pieces: qty,
          soldBy: owner,
          soldAt: String(at),
          settledBy: owner,
          settledAt: String(at),
        });
        saleLines.push({
          soldAt: at,
          line: {
            saleId,
            tenantId,
            storeId,
            position: 0,
            itemId: items.get(name)!,
            name,
            qty,
            unitPrice: String(price),
          },
        });
        move(storeId, items.get(name)!, 'sold', -qty, at, {
          useKind: 'sales.sale',
          useId: saleId,
          useLabel: saleNumber,
        });
        const document = {
          documentKind: 'sales.sale',
          documentId: saleId,
          documentLabel: saleNumber,
        };
        record(storeId, at, { kind: 'charge', amount: total, ...document }, [
          'receivable',
          'sales_revenue',
        ]);
        record(
          storeId,
          at,
          { kind: 'payment_received', amount: total, account: 'cash', ...document },
          ['cash', 'receivable'],
        );
      }
      if (day % 3 === storeAt) {
        const cost = pick(shop.costs);
        record(
          storeId,
          morning + HOUR,
          {
            kind: 'cash_moved',
            subKind: 'expense',
            amount: String(cost[2]),
            category: cost[0],
            reason: cost[1],
          },
          ['expense', 'cash'],
        );
      }
    }
  }

  const suppliers = shop.suppliers.map((name) => ({
    id: id(NOW - 60 * DAY),
    name,
  }));
  await db
    .insertInto('purchasingSuppliers')
    .values(
      suppliers.map((one) => ({
        id: one.id,
        tenantId,
        name: one.name,
        archived: 0,
        createdBy: owner,
        createdAt: String(NOW - 60 * DAY),
        updatedBy: owner,
        updatedAt: String(NOW - 60 * DAY),
      })),
    )
    .execute();
  for (const [at, { supplier, part, qty, price, dueInDays }] of shop.bills.entries()) {
    const billId = id(NOW - 20 * DAY);
    await db
      .insertInto('purchasingBills')
      .values({
        id: billId,
        tenantId,
        storeId: storeIds[0]!,
        billNumber: `TG-${String(at + 1)}`,
        supplierId: suppliers[supplier]!.id,
        billedOn: String(NOW - 20 * DAY),
        dueOn: String(NOW + dueInDays * DAY),
        charges: '0',
        status: 'open',
        createdBy: owner,
        createdAt: String(NOW - 20 * DAY),
        updatedBy: owner,
        updatedAt: String(NOW - 20 * DAY),
      })
      .execute();
    await db
      .insertInto('purchasingBillLines')
      .values({
        billId,
        position: 0,
        tenantId,
        itemId: items.get(part)!,
        itemName: part,
        qty,
        unitPrice: String(price),
      })
      .execute();
  }

  const inBatches = async <T>(rows: readonly T[], write: (some: T[]) => Promise<unknown>) => {
    for (let at = 0; at < rows.length; at += 500) await write([...rows.slice(at, at + 500)]);
  };
  await inBatches(customers, (some) => db.insertInto('repairCustomers').values(some).execute());
  await inBatches(tickets, (some) => db.insertInto('repairTickets').values(some).execute());
  await inBatches(entries, (some) => db.insertInto('moneyEntries').values(some).execute());
  await inBatches(lines, (some) => db.insertInto('moneyLines').values(some).execute());
  await inBatches(movements, (some) => db.insertInto('inventoryMovements').values(some).execute());
  await inBatches(costs, (some) => db.insertInto('inventoryCosts').values(some).execute());
  await inBatches(sales, (some) => db.insertInto('salesSales').values(some).execute());
  await inBatches(
    saleLines.map((sold) => sold.line),
    (some) => db.insertInto('salesSaleLines').values(some).execute(),
  );
  movements.push(
    ...(await seedAppRecords(db, tenantId, {
      stores: [storeIds[0]!, storeIds[1]!],
      owner,
      asker: manager,
      staff: [technicians[0]![0]!, technicians[0]![1]!],
      item: { id: items.get(parts[0]!)!, name: parts[0]! },
      supplier: suppliers[0]!.id,
      now: NOW,
    })),
  );
  await seedChanges(db, {
    tenantId,
    storeId: storeIds[0]!,
    deviceId: device.deviceId,
    owner,
    manager,
    technician: technicians[0]![0]!,
    ticket: {
      id: tickets[0]!.id,
      customerId: tickets[0]!.customerId,
      customer: customers.find((one) => one.id === tickets[0]!.customerId)!.name,
    },
    itemId: items.get(parts[0]!)!,
    now: NOW,
  });
  h.clock.set(NOW);
  await seedChats((work) => h.idb.forTenant(tenantId, work), {
    tenantId,
    owner,
    manager,
    andi: technicians[0]![0]!,
    beni: technicians[0]![1]!,
    citra: technicians[1]![0]!,
    stores: [storeIds[0]!, storeIds[1]!],
    now: NOW,
  });
  await h.idb.forTenant(tenantId, (work) =>
    seedWhatsApp(work, { tenantId, owner, storeId: storeIds[0]!, now: NOW }),
  );
  return {
    shop,
    h,
    tenantId,
    owner,
    manager,
    token: device.token,
    storeIds,
    customers,
    tickets,
    entries,
    sales,
    saleLines,
    movements,
    items,
    users,
  };
}
