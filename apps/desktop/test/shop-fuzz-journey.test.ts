// @vitest-environment node
// A random shop day across the modules, over the real offline core and a real server: a counter
// PC (owner and Kasir) and a technician's phone that drop off the network at random, running a
// seeded random walk of the commands the screens run (sales in cash, by transfer, on bon and from
// a deposit; returns, swaps for other goods and cancels with their money back; servisan from intake
// to handover or cancel, paid in cash or from a deposit; two records of one customer joined and taken
// apart; restock with and without a nota; supplier returns; a supplier's Titip jual counted in,
// sold, lost, taken back, repriced and paid; store costs, owner's draws and their
// voids; bank deposits found or missing on the statement; blind drawer counts that come out short
// or over; phones repaired by someone outside; bank money moved to the drawer; loans and equipment;
// kasbon, pay), and a Gudang on its own PC that sends the store parts at harga kirim, has
// them counted in, short or whole, settles what never came, and is paid. Whatever the walk, the
// books must hold together:
//
// - every Kas record's lines balance, and the drawer, the bank and each part's stock are what the
//   walk put there, on the server and on both devices;
// - nothing the walk sent is refused;
// - Neraca moves by exactly Laba rugi plus what the owner put in and took out (and the stock the
//   owner counted onto the shelves at the start), so no rupiah appears or vanishes between them,
//   for the business as one and for the store and the Gudang each on its own;
// - Arus kas ends at the money Neraca holds;
// - what the store owes its Titip jual supplier is each piece gone at the harga setor of its day,
//   less what was paid, and Neraca owes exactly that beside the bills.
//
// `SHOP_FUZZ_SEED` replays one walk; `SHOP_FUZZ_STEPS` makes it longer.
import { appendFileSync } from 'node:fs';
import { HARNESS_XENDIT_KEY } from '@bolusi/harness';
import { initI18n, t, type TranslationKey } from '@bolusi/i18n';
import { abilitiesOf, permissionsFor } from '@bolusi/modules';
import { costedItems } from '@bolusi/modules/inventory';
import type { JournalBook } from '@bolusi/modules/screen-kit';
import { storeDayBounds } from '@bolusi/schemas';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  approve,
  JourneyRig,
  OWNER_APPROVAL,
  photo,
  read,
  settle,
  signature,
  signIn,
  switchTo,
  until,
  uuidv7,
  waitForPeople,
  type Device,
  type Row,
} from './journey-kit.js';

// A shop's day runs here in two minutes, so its two devices sync far more often than any real
// phone; production's per-device caps would put them in a minute's backoff. The books are what
// this checks, not the caps (those have their own tests).
const rig = new JourneyRig({
  qris: true,
  deviceRateLimits: {
    perRoutePerMinute: 6_000,
    realtimePerMinute: 600,
    aggregatePerMinute: 30_000,
  },
});

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const SEED = Number(process.env['SHOP_FUZZ_SEED'] ?? 20261212);
const STEPS = Number(process.env['SHOP_FUZZ_STEPS'] ?? 40);

const CASHIER_PIN = '135790';
const TECH_PIN = '246813';
const FLOAT = 1_000_000;

/** A small seeded generator (mulberry32), so a failing walk replays exactly. */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}

/** Today in the store's calendar (WIT, UTC+9). */
function witDay(at = Date.now()): string {
  return new Date(at + 9 * 3_600_000).toISOString().slice(0, 10);
}

interface ReportTable {
  readonly id: string;
  readonly columns: readonly { readonly id: string }[];
  readonly rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly cells: readonly { value: number }[];
  }[];
  readonly total: { readonly cells: readonly { value: number }[] } | null;
}

/** The Neraca saldo rows the jurnal keeps as one account. */
const JOURNAL_NET: Readonly<Record<string, TranslationKey>> = {
  receivable: 'auth.reports.row.acct.customerNet',
  deposits: 'auth.reports.row.acct.customerNet',
  suppliers: 'auth.reports.row.acct.supplierNet',
  unbilled: 'auth.reports.row.acct.supplierNet',
  supplierCredit: 'auth.reports.row.acct.supplierNet',
  awaited: 'auth.reports.row.acct.supplierNet',
  gudang: 'auth.reports.row.acct.gudangNet',
  gudangOwed: 'auth.reports.row.acct.gudangNet',
  stock: 'auth.reports.row.acct.shelf',
  rusak: 'auth.reports.row.acct.shelf',
};

interface Item {
  readonly id: string;
  readonly name: string;
  /** The Umum price now: the owner may raise it while a penawaran holds the old one. */
  price: number;
  readonly cost: number;
  /** Sold at the counter, or taken into a servisan. */
  readonly use: 'sale' | 'part';
  /** A supplier's Titip jual: no cost of the store's, owed at its harga setor once gone. */
  readonly titip?: true;
}

interface Sale {
  readonly id: string;
  readonly number: string;
  readonly account: string;
  readonly lines: { itemId: string; qty: number }[];
  /** Pieces brought back so far, per part. */
  readonly back: Map<string, number>;
  cancelled: boolean;
  /** The drawer was counted since: the sale is closed with the day and goes back by a return. */
  counted: boolean;
  readonly customerId: string | null;
  bon: number;
  /** Bon payments taken later, newest last. */
  readonly paidBack: string[];
}

interface Ticket {
  readonly id: string;
  readonly number: string;
  readonly price: number;
  readonly dp: number;
  /** Whose Titipan may pay it; null for a customer who left none. */
  readonly customerId: string | null;
  /** How the DP was paid: cash, or the customer's Titipan, where a cancel gives it back. */
  readonly dpFrom: 'cash' | 'customer_deposits';
  stage: 'received' | 'repaired' | 'cancelled' | 'done';
  /** Repaired elsewhere first, which started the work. */
  started: boolean;
  /** How it ended before it went home: what a handover taken back returns it to. */
  outcome: 'repaired' | 'cancelled';
  /** A handover taken back once: the next one charges nothing more. */
  undone: boolean;
}

test(`a random shop day keeps its books together (seed ${SEED})`, async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;
  const rnd = random(SEED);
  const startedDay = witDay();
  const log: string[] = [];
  // SHOP_FUZZ_LOG names a file the walk is written to as it goes, for a seed that hangs.
  const trace = process.env['SHOP_FUZZ_LOG'];
  const note = (line: string) => {
    if (trace !== undefined) appendFileSync(trace, `${line}\n`);
    return log.push(line);
  };

  // ── Setting up ──────────────────────────────────────────────────────────────────────────────
  const counter = await rig.openDevice('PC Kasir');
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  const staff = await counter.call<{
    roles: { id: string; key: string; permissionIds: readonly string[] }[];
  }>('staff.list', owner);
  const roleId = (key: string) => staff.roles.find((role) => role.key === key)!.id;
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [roleId('cashier')],
  });
  const { userId: technician } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Yosep Rumbiak',
    roleIds: [roleId('technician')],
  });
  await counter.call('session.resetPin', owner, cashier, CASHIER_PIN);
  await counter.call('session.resetPin', owner, technician, TECH_PIN);
  await settle(counter);
  expect(await approve(counter)).toBe('opened');
  const ownerAt = (module: string) => act(counter, module);

  // The Gudang marks LCDs up when it sends them; every other part goes at its average.
  const { categoryId: lcdCategory } = (await ownerAt('inventory')('addCategory', {
    name: 'LCD',
    nameFormat: 'LCD',
    fields: [],
    isPart: true,
  })) as { categoryId: string };
  // What the counter sells carries a warranty: a faulty piece is swapped for a new one.
  const { categoryId: soldCategory } = (await ownerAt('inventory')('addCategory', {
    name: 'Aksesori',
    nameFormat: 'Aksesori',
    fields: [],
    isPart: false,
  })) as { categoryId: string };
  await ownerAt('sales')('setWarranties', {
    warranties: [{ categoryId: soldCategory, days: 7 }],
  });
  const ITEMS: { name: string; price: number; cost: number; use: Item['use']; on: number }[] = [
    { name: 'Tempered glass A15', price: 25_000, cost: 5_000, use: 'sale', on: 30 },
    { name: 'Softcase A15', price: 40_000, cost: 15_000, use: 'sale', on: 12 },
    { name: 'Charger 20W', price: 85_000, cost: 52_500, use: 'sale', on: 6 },
    { name: 'LCD Samsung A14', price: 0, cost: 400_000, use: 'part', on: 3 },
    { name: 'Baterai Oppo A58', price: 0, cost: 135_000, use: 'part', on: 4 },
  ];
  const items: Item[] = [];
  const stock = new Map<string, number>();
  for (const spec of ITEMS) {
    const { itemId } = (await ownerAt('inventory')('addItem', {
      name: spec.name,
      code: null,
      categoryId:
        spec.use === 'sale' ? soldCategory : spec.name.startsWith('LCD') ? lcdCategory : null,
      fits: [],
    })) as { itemId: string };
    await ownerAt('inventory')('countStock', {
      counts: [{ itemId, counted: spec.on }],
      note: null,
    });
    items.push({ id: itemId, name: spec.name, price: spec.price, cost: spec.cost, use: spec.use });
    stock.set(itemId, spec.on);
  }
  await until(
    () =>
      read(counter, 'inventory', 'itemCost', { itemId: items[0]!.id }).then(
        () => 'readable',
        (error: unknown) => String(error),
      ),
    (outcome) => outcome === 'readable',
    "the owner's buy prices to open on the counter PC",
    10_000,
  );
  for (const item of items) {
    await ownerAt('inventory')('setOpeningCost', { itemId: item.id, unitCost: item.cost });
  }
  /** What the owner put on the shelves at the start: equity with no money behind it. */
  const openingStock = ITEMS.reduce((sum, spec) => sum + spec.on * spec.cost, 0);
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  for (const item of items.filter((one) => one.use === 'sale')) {
    await ownerAt('sales')('setPrices', {
      itemId: item.id,
      prices: [{ categoryId: umum['id'], price: item.price }],
    });
  }
  const { accountId: bankId } = (await ownerAt('money')('saveAccount', {
    kind: 'transfer',
    name: 'BRI Wamena',
  })) as { accountId: string };
  const bank = `account:${bankId}`;
  // QRIS through Xendit: the customer pays the QR, and the money lands in this account.
  const { accountId: qrisId } = (await ownerAt('money')('saveAccount', {
    kind: 'qris',
    name: 'QRIS Toko',
  })) as { accountId: string };
  const qrisAccount = `account:${qrisId}`;
  await settle(counter);
  await counter.call('money.qris.connect', owner, qrisId, HARNESS_XENDIT_KEY);
  const customers: string[] = [];
  for (const [name, phone] of [
    ['Yakobus Mandowen', '0813-4455-6677'],
    ['Ruth Wanma', '0812-9988-7766'],
  ] as const) {
    const { customerId } = (await ownerAt('sales')('addSaleCustomer', { name, phone })) as {
      customerId: string;
    };
    await ownerAt('sales')('setCustomerBonLimit', { customerId, bonLimit: 2_000_000 });
    customers.push(customerId);
  }
  // A konter that orders from its own page, by the link the owner turned on for it.
  const { customerId: reseller } = (await ownerAt('sales')('addSaleCustomer', {
    name: 'Konter Maju Jaya',
    phone: '0811-2233-4455',
  })) as { customerId: string };
  const { code: orderCode } = (await ownerAt('sales')('setOrderLink', {
    customerId: reseller,
    on: true,
  })) as { code: string };
  const { supplierId } = (await ownerAt('purchasing')('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  })) as { supplierId: string };
  // Titip jual: another supplier leaves goods the store pays for only once they are gone.
  const { supplierId: titipSupplierId } = (await ownerAt('purchasing')('addSupplier', {
    name: 'Cahaya Cell',
    phone: null,
    note: null,
  })) as { supplierId: string };
  /** The harga setor of each Titip jual item now. */
  const payout = new Map<string, number>();
  for (const spec of [
    { name: 'Kabel data Type-C', price: 30_000, payout: 18_000, on: 12 },
    { name: 'Earphone Robot RE10', price: 60_000, payout: 40_000, on: 8 },
  ]) {
    const { itemId } = (await ownerAt('inventory')('addItem', {
      name: spec.name,
      code: null,
      categoryId: soldCategory,
      fits: [],
    })) as { itemId: string };
    await ownerAt('inventory')('setConsignment', {
      itemId,
      terms: { supplierId: titipSupplierId, payout: spec.payout },
    });
    await ownerAt('sales')('setPrices', {
      itemId,
      prices: [{ categoryId: umum['id'], price: spec.price }],
    });
    await ownerAt('purchasing')('receiveConsignment', {
      supplierId: titipSupplierId,
      note: null,
      lines: [{ itemId, qty: spec.on }],
    });
    items.push({
      id: itemId,
      name: spec.name,
      price: spec.price,
      cost: 0,
      use: 'sale',
      titip: true,
    });
    stock.set(itemId, spec.on);
    payout.set(itemId, spec.payout);
  }
  await ownerAt('pay')('setTerms', {
    userId: technician,
    salary: 1_500_000,
    commissionPercent: 10,
  });
  await settle(counter);

  // ── A Gudang with its own PC and stock, at other costs than the store's ──────────────────────
  const { storeId: gudangId } = await counter.call<{ storeId: string }>(
    'staff.addStore',
    owner,
    'Gudang Jayapura',
    'warehouse_only',
  );
  await settle(counter);
  const depot = await rig.openDevice('PC Gudang', gudangId);
  await signIn(depot, owner, lane.pin);
  await settle(depot);
  const atGudang = (module: string) => act(depot, module);
  const GUDANG: { name: string; on: number; cost: number }[] = [
    { name: 'Tempered glass A15', on: 40, cost: 4_000 },
    { name: 'LCD Samsung A14', on: 6, cost: 380_000 },
    { name: 'Baterai Oppo A58', on: 8, cost: 121_500 },
  ];
  const gudangStock = new Map<string, number>();
  for (const spec of GUDANG) {
    const item = items.find((one) => one.name === spec.name)!;
    await until(
      async () => (await read(depot, 'inventory', 'getItem', { itemId: item.id })).length,
      (found) => found === 1,
      'the parts list to reach the Gudang',
    );
    await atGudang('inventory')('countStock', {
      counts: [{ itemId: item.id, counted: spec.on }],
      note: null,
    });
    gudangStock.set(item.id, spec.on);
  }
  expect(await approve(depot)).toBe('opened');
  await until(
    () =>
      read(depot, 'inventory', 'itemCost', { itemId: items[0]!.id }).then(
        () => 'readable',
        (error: unknown) => String(error),
      ),
    (outcome) => outcome === 'readable',
    "the owner's buy prices to open on the Gudang's PC",
    10_000,
  );
  for (const spec of GUDANG) {
    const item = items.find((one) => one.name === spec.name)!;
    await atGudang('inventory')('setOpeningCost', { itemId: item.id, unitCost: spec.cost });
  }
  await atGudang('inventory')('setMarkup', { categoryId: lcdCategory, percent: 15 });
  await settle(depot);
  const gudangOpening = GUDANG.reduce((sum, spec) => sum + spec.on * spec.cost, 0);

  const bench = await rig.openDevice('HP Teknisi');
  await until(
    async () => (await bench.state()).session?.users ?? [],
    (users) => users.some((user) => user.id === technician),
    'the technician to reach the bench phone',
  );
  await settle(bench);
  await signIn(bench, technician, TECH_PIN);

  // ── The walk's own account of what should be where ─────────────────────────────────────────
  let cash = 0;
  let inBank = 0;
  let inQris = 0;
  const deposits = new Map<string, number>();
  /** Whether the two customers are joined as one, the second into the first. */
  let joined = false;
  /** What a customer may spend: a joined one has one Titipan over both records. */
  const titipanOf = (customerId: string): number =>
    joined && customers.includes(customerId)
      ? customers.reduce((sum, id) => sum + (deposits.get(id) ?? 0), 0)
      : (deposits.get(customerId) ?? 0);
  const sales: Sale[] = [];
  const tickets: Ticket[] = [];
  const bills: { id: string; owed: number }[] = [];
  /** Deliveries counted in whose bill has not come yet. */
  const unbilled: {
    orderId: string;
    receiptId: string;
    itemId: string;
    qty: number;
    unit: number;
  }[] = [];
  /** Parts on a nota that came before them, still to be counted in. */
  const awaited: { orderId: string; itemId: string; left: number }[] = [];
  /** Damaged pieces set aside, per part, and parts out with the supplier on a return. */
  const rusak = new Map<string, number>();
  const returns: { id: string; itemId: string; open: number; shipping: string | null }[] = [];
  /** Every Titip jual piece gone so far at the harga setor of its day, and what was paid of it. */
  let titipTotal = 0;
  let titipPaid = 0;
  /** The harga setor each sale's Titip jual pieces were owed at: what comes back comes off at it. */
  const owedAt = new Map<string, number>();
  /**
   * `pieces` of an item left the business (or came back, below zero): owed if it is Titip jual.
   * A sale's pieces are owed at that day's harga setor, and come back at it.
   */
  const gone = (itemId: string, pieces: number, saleId?: string) => {
    const key = `${saleId ?? ''}:${itemId}`;
    const at = saleId !== undefined && pieces < 0 ? owedAt.get(key) : payout.get(itemId);
    if (saleId !== undefined && pieces > 0) owedAt.set(key, payout.get(itemId) ?? 0);
    titipTotal += pieces * (at ?? 0);
  };
  /** Titip jual pieces counts found missing and no count found again, latest last. */
  const missing = new Map<string, { payout: number; pieces: number }[]>();
  /**
   * A count that finds fewer owes the missing pieces at today's harga setor; one that finds more
   * only takes off what earlier counts put on, latest first, and never goes below nothing.
   */
  const countedGone = (itemId: string, pieces: number) => {
    const lots = missing.get(itemId) ?? [];
    missing.set(itemId, lots);
    if (pieces > 0) {
      lots.push({ payout: payout.get(itemId) ?? 0, pieces });
      titipTotal += pieces * (payout.get(itemId) ?? 0);
      return;
    }
    let found = -pieces;
    while (found > 0 && lots.length > 0) {
      const lot = lots.at(-1)!;
      const taken = Math.min(found, lot.pieces);
      titipTotal -= taken * lot.payout;
      lot.pieces -= taken;
      found -= taken;
      if (lot.pieces === 0) lots.pop();
    }
  };
  let kasbon = 0;
  /** Kiriman from the Gudang, and the pieces on each not counted in, back or written off yet. */
  const kirimans: { id: string; itemId: string; sent: number; open: number }[] = [];
  /** Cash moves an owner may void, and bank deposits still to be found on the statement. */
  const moves: { id: string; kind: 'expense' | 'income' | 'withdrawal'; amount: number }[] = [];
  const banked: { id: string; amount: number }[] = [];
  /** Bank money put in the drawer, which the owner may take back, and loans with what is still owed. */
  const bankMoves: { id: string; amount: number; fee: number }[] = [];
  const loans: { id: string; left: number }[] = [];
  let costsToday = 0;
  let receipts = 0;
  /** Who is signed in at the counter; nobody once the owner changed the Kasir's role there. */
  let counterAs: 'owner' | 'cashier' | 'nobody' = 'owner';
  let counterOnline = true;
  let benchOnline = true;
  const surprises: string[] = [];

  async function asOwner(): Promise<void> {
    if (!counterOnline) {
      await counter.setOnline(true);
      counterOnline = true;
    }
    await settle(counter);
    if (counterAs !== 'owner') await switchTo(counter, owner, lane.pin);
    counterAs = 'owner';
    await openApproval(counter);
    // The owner's own reads (bills, kasbon) come down after they sign in, as their screens wait for.
    const lastBill = bills.at(-1)?.id;
    await until(
      async () => {
        const supplier =
          lastBill === undefined
            ? true
            : await read(counter, 'purchasing', 'getBill', { billId: lastBill }).then(
                (rows) => rows.length === 1,
                () => false,
              );
        const pay = await read(counter, 'pay', 'kasbon', { userId: technician }).then(
          (rows) => rows[0]?.['balance'],
          () => undefined,
        );
        return { supplier, pay };
      },
      (seen) => seen.supplier && (seen.pay ?? 0) === kasbon,
      "the owner's bills and kasbon to reach the counter PC",
    );
  }
  /** The owner at the Gudang's PC, with every record of the store's PC already there. */
  async function atGudangAsOwner(): Promise<void> {
    if (!counterOnline) {
      await counter.setOnline(true);
      counterOnline = true;
    }
    await settle(counter);
    await settle(depot);
    await openApproval(depot);
  }
  /** The owner's approval PIN, opened on a device for their decisions there. */
  async function openApproval(device: Device): Promise<void> {
    // The walk runs a day's work in minutes, past the server's requests-per-minute cap for one
    // device; the cap's answer reads as 'locked', and a moment later the approval opens.
    await until(
      async () => {
        const opened = await approve(device);
        if (opened === 'locked') await new Promise((resolve) => setTimeout(resolve, 1_000));
        return opened;
      },
      (opened) => opened === 'opened',
      `the owner's approval on ${device.name}`,
      60_000,
    );
  }
  /**
   * The owner, from their phone, moves `person` (working offline on `device`) from `roleKey` to
   * `otherKey`, or takes `abilities` from their role itself; the device comes back online, its
   * work waits for the owner, who takes it in or turns it down; then the owner puts it back.
   */
  async function changeRoleWhileOffline(
    device: Device,
    person: string,
    roleKey: string,
    otherKey: string,
    abilities: readonly string[],
    online: () => void,
  ): Promise<{ how: 'person' | 'role'; decision: 'accept' | 'decline' }> {
    const role = staff.roles.find((one) => one.key === roleKey)!;
    const how = rnd.pick(['person', 'role'] as const);
    await settle(ownerPhone);
    await openApproval(ownerPhone);
    if (how === 'person') {
      await ownerPhone.call('staff.update', owner, person, { roleIds: [roleId(otherKey)] });
    } else {
      const on = new Set(abilitiesOf(role.permissionIds));
      for (const ability of abilities) on.delete(ability);
      await ownerPhone.call('staff.updateRole', owner, role.id, {
        permissionIds: permissionsFor(on),
      });
    }
    await settle(ownerPhone);
    await device.setOnline(true);
    online();
    await settle(device);
    const held = (await device.state()).sync!.rejected.map((row) => row.opId);
    await settle(ownerPhone);
    const groups = await ownerPhone.call<{ userId: string }[]>('heldWork.list', owner);
    if (groups.length !== 1 || groups[0]!.userId !== person || held.length === 0) {
      surprises.push(
        `${roleKey} changed by ${how}: ${String(groups.length)} held groups, ${String(held.length)} held changes`,
      );
    }
    const decision = rnd.chance(0.6) ? 'accept' : 'decline';
    await openApproval(ownerPhone);
    for (const group of groups) {
      await ownerPhone.call('heldWork.decide', owner, group, decision);
    }
    await settle(ownerPhone);
    await settle(device);
    await settle(ownerPhone);
    for (const id of held) {
      heldForOwner.add(id);
      if (decision === 'decline') declined.add(id);
    }
    // The owner puts things back as they were.
    if (how === 'person') {
      await ownerPhone.call('staff.update', owner, person, { roleIds: [role.id] });
    } else {
      await ownerPhone.call('staff.updateRole', owner, role.id, {
        permissionIds: permissionsFor(abilitiesOf(role.permissionIds)),
      });
    }
    await settle(ownerPhone);
    await settle(device);
    return { how, decision };
  }
  async function asCashier(): Promise<void> {
    if (counterAs !== 'cashier') await switchTo(counter, cashier, CASHIER_PIN);
    counterAs = 'cashier';
  }
  const kasir = (module: string) => act(counter, module);
  const tech = (module: string) => act(bench, module);
  const ref = (sale: Sale) => ({ kind: 'sales.sale', id: sale.id, label: sale.number });
  const moneyOf = async (document: { kind: string; id: string }) =>
    (await read(counter, 'money', 'documentMoney', document))[0]!;
  const credit = (account: string, amount: number) => {
    if (account === 'cash') cash += amount;
    else if (account === qrisAccount) inQris += amount;
    else inBank += amount;
  };
  const photos = async (device: Device) => {
    const out = [];
    for (const slot of ['front', 'back', 'left', 'right', 'top', 'bottom']) {
      out.push({ slot, label: null, ref: await photo(device) });
    }
    return out;
  };
  /** Money the store owes back on a sale after a return or cancel: given back where it came from. */
  async function giveBack(sale: Sale): Promise<void> {
    const money = await moneyOf({ kind: 'sales.sale', id: sale.id });
    const balance = Number(money['balance']);
    if (balance >= 0) return;
    await ownerAt('money')('refund', {
      document: ref(sale),
      account: sale.account,
      amount: -balance,
      reason: 'Retur barang',
      reference: sale.account === 'cash' ? null : '0099',
    });
    if (sale.account === 'customer_deposits') {
      deposits.set(sale.customerId!, (deposits.get(sale.customerId!) ?? 0) - balance);
    } else credit(sale.account, balance);
    note(`  gave back ${-balance} by ${sale.account}`);
  }

  // ── Mulai pakai Bolusi: what was owed and left from before, copied from the paper books ─────
  /** What those openings put on Neraca with no Laba rugi behind them. */
  let openingBooks = 0;
  const oldBons: { id: string; customerId: string }[] = [];
  if (rnd.chance(0.7)) {
    const amount = rnd.int(2, 12) * 25_000;
    const { bonId } = (await ownerAt('sales')('recordOpeningBon', {
      customerId: customers[0]!,
      amount,
      dueOn: Date.now() + 10 * 86_400_000,
      note: 'Buku bon',
    })) as { bonId: string };
    oldBons.push({ id: bonId, customerId: customers[0]! });
    openingBooks += amount;
    note(`opening bon ${String(amount)}`);
  }
  if (rnd.chance(0.7)) {
    const amount = rnd.int(2, 12) * 25_000;
    await ownerAt('money')('openDeposit', { customerId: customers[1]!, amount, note: null });
    deposits.set(customers[1]!, amount);
    openingBooks -= amount;
    note(`opening deposit ${String(amount)}`);
  }
  if (rnd.chance(0.7)) {
    const amount = rnd.int(1, 8) * 100_000;
    const { billId } = (await ownerAt('purchasing')('recordOpeningBill', {
      supplierId,
      supplierRef: 'Nota lama',
      billedOn: storeDayBounds(Date.now()).start,
      dueOn: null,
      amount,
      note: null,
    })) as { billId: string };
    bills.push({ id: billId, owed: amount });
    openingBooks -= amount;
    note(`opening bill ${String(amount)}`);
  }
  if (rnd.chance(0.7)) {
    const amount = rnd.int(1, 4) * 50_000;
    await ownerAt('pay')('giveAdvance', {
      userId: technician,
      amount,
      account: 'opening_balance',
      reason: 'Kasbon sebelum Bolusi',
      installment: 50_000,
    });
    kasbon += amount;
    openingBooks += amount;
    note(`opening kasbon ${String(amount)}`);
  }
  await settle(counter);

  // ── The owner's phone, where they change roles while the counter PC is offline ──────────────
  const ownerPhone = await rig.openDevice('HP Pemilik');
  await waitForPeople(ownerPhone);
  await settle(ownerPhone);
  await signIn(ownerPhone, owner, lane.pin);
  await settle(ownerPhone);
  /** Changes the owner turned down after a role change: refused by design, nothing of them counts. */
  const declined = new Set<string>();
  /** Every change held for the owner: its first refusal stays on the server's record. */
  const heldForOwner = new Set<string>();
  /** Requests for parts the store sent the Gudang, still waiting. */
  const requests: { id: string; itemId: string; qty: number }[] = [];

  // ── Opening: the cashier puts the float in the drawer ──────────────────────────────────────
  await asCashier();
  await kasir('money')('moveCash', {
    kind: 'float',
    amount: FLOAT,
    reason: 'Modal',
    account: null,
  });
  cash += FLOAT;

  /** The nota comes: the owner records the bill of a delivery counted in before. */
  async function recordBill(index: number): Promise<void> {
    await billOrder(unbilled[index]!);
    unbilled.splice(index, 1);
  }

  /** The owner records the nota of one order's part, whether or not it has come. */
  async function billOrder(delivery: {
    readonly orderId: string;
    readonly itemId: string;
    readonly qty: number;
    readonly unit: number;
  }): Promise<void> {
    const value = delivery.qty * delivery.unit;
    const charges = rnd.chance(0.3) ? rnd.pick([5_000, 12_500, 15_000]) : 0;
    const discount = rnd.chance(0.4) ? rnd.int(1, Math.max(1, Math.floor(value / 10))) : 0;
    await asOwner();
    const { billId } = (await ownerAt('purchasing')('recordBill', {
      supplierId,
      orderId: delivery.orderId,
      supplierRef: `SJ-${String(bills.length + 1)}`,
      billedOn: storeDayBounds(Date.now()).start,
      dueOn: null,
      // Some notas add ongkir, some take a discount off the whole nota: both spread over the parts.
      charges,
      discount,
      lines: [{ itemId: delivery.itemId, qty: delivery.qty, unitPrice: delivery.unit }],
    })) as { billId: string };
    const total = delivery.qty * delivery.unit + charges - discount;
    bills.push({ id: billId, owed: total });
    note(`  bill ${String(total)} (ongkir ${String(charges)}, discount ${String(discount)})`);
  }

  type Step = { readonly name: string; readonly weight: number; run(): Promise<boolean> };
  const saleItems = items.filter((item) => item.use === 'sale');
  const partItems = items.filter((item) => item.use === 'part');
  /** The store's own goods, which it orders and is billed for; and a supplier's Titip jual. */
  const ownItems = items.filter((item) => item.titip !== true);
  const titipItems = items.filter((item) => item.titip === true);

  const steps: Step[] = [
    {
      name: 'sell',
      weight: 8,
      async run() {
        const lines = new Map<string, number>();
        for (let n = rnd.int(1, 2); n > 0; n -= 1) {
          const item = rnd.pick(saleItems);
          if ((stock.get(item.id) ?? 0) - (lines.get(item.id) ?? 0) < 1) continue;
          lines.set(item.id, (lines.get(item.id) ?? 0) + 1);
        }
        if (lines.size === 0) return false;
        const total = [...lines].reduce(
          (sum, [id, qty]) => sum + qty * items.find((item) => item.id === id)!.price,
          0,
        );
        const customerId = rnd.chance(0.5) ? rnd.pick(customers) : null;
        const how = rnd.pick(
          customerId === null
            ? (['cash', 'cash', 'bank'] as const)
            : (['cash', 'bank', 'bon', 'deposit'] as const),
        );
        if (how === 'deposit' && titipanOf(customerId!) < total) return false;
        await asCashier();
        const bon = how === 'bon' ? total - Math.floor(total / 2) : 0;
        const paid = total - bon;
        const account =
          how === 'bank' ? bank : how === 'deposit' ? 'customer_deposits' : ('cash' as string);
        const payments =
          paid === 0
            ? []
            : how === 'deposit'
              ? [{ account, amount: paid, depositOf: customerId }]
              : account === 'cash'
                ? [{ account, amount: paid, tendered: paid }]
                : [{ account, amount: paid, reference: '0045' }];
        const sold = (await kasir('sales')('recordSale', {
          customerId,
          lines: [...lines].map(([itemId, qty]) => ({ itemId, qty })),
          payments,
          ...(bon > 0 ? { bon } : {}),
        })) as { saleId: string; saleNumber: string; total: number };
        if (sold.total !== total) surprises.push(`sale total ${sold.total} != ${total}`);
        for (const [id, qty] of lines) {
          stock.set(id, stock.get(id)! - qty);
          gone(id, qty, sold.saleId);
        }
        if (how === 'deposit') {
          deposits.set(customerId!, (deposits.get(customerId!) ?? 0) - paid);
        } else credit(account, paid);
        sales.push({
          id: sold.saleId,
          number: sold.saleNumber,
          account,
          lines: [...lines].map(([itemId, qty]) => ({ itemId, qty })),
          back: new Map(),
          cancelled: false,
          counted: false,
          customerId,
          bon,
          paidBack: [],
        });
        note(`  ${sold.saleNumber} ${total} ${how} ${JSON.stringify([...lines.values()])}`);
        return true;
      },
    },
    {
      name: 'pay bon',
      weight: 3,
      async run() {
        const sale = sales.find((one) => one.bon > 0 && !one.cancelled);
        if (sale === undefined) return false;
        await asCashier();
        const money = await moneyOf({ kind: 'sales.sale', id: sale.id });
        const owed = Number(money['balance']);
        if (owed <= 0) return false;
        const amount = rnd.chance(0.5) ? owed : Math.max(1, Math.floor(owed / 2));
        await kasir('money')('receivePayments', {
          document: ref(sale),
          payments: [{ account: 'cash', amount, tendered: amount }],
        });
        cash += amount;
        sale.bon = owed - amount;
        const after = await moneyOf({ kind: 'sales.sale', id: sale.id });
        const entries = after['entries'] as { id: string; kind: string; voidedAt: number | null }[];
        const known = new Set(sale.paidBack);
        const newest = entries.filter(
          (one) => one.kind === 'payment_received' && one.voidedAt === null && !known.has(one.id),
        );
        sale.paidBack.push(...newest.map((one) => one.id).slice(-1));
        note(`  ${sale.number} bon paid ${amount}`);
        return true;
      },
    },
    {
      name: 'leave a deposit',
      weight: 3,
      async run() {
        const customerId = rnd.pick(customers);
        const amount = rnd.int(1, 8) * 25_000;
        await asCashier();
        await kasir('money')('receivePayments', {
          document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
          payments: [{ account: 'cash', amount, tendered: amount }],
        });
        cash += amount;
        deposits.set(customerId, (deposits.get(customerId) ?? 0) + amount);
        note(`  deposit ${amount}`);
        return true;
      },
    },
    {
      // Penawaran: the owner quotes a customer, maybe with a discount; the price list may move
      // after; the customer buys at the quote, or it is withdrawn.
      name: 'sell from a penawaran',
      weight: 3,
      async run() {
        const lines = new Map<string, number>();
        for (let n = rnd.int(1, 2); n > 0; n -= 1) {
          const item = rnd.pick(saleItems);
          if ((stock.get(item.id) ?? 0) - (lines.get(item.id) ?? 0) < 1) continue;
          lines.set(item.id, (lines.get(item.id) ?? 0) + 1);
        }
        if (lines.size === 0) return false;
        const customerId = rnd.pick(customers);
        const gross = [...lines].reduce(
          (sum, [id, qty]) => sum + qty * items.find((item) => item.id === id)!.price,
          0,
        );
        const discount = rnd.chance(0.5)
          ? { amount: rnd.int(1, Math.floor(gross / 10)), reason: 'Pelanggan grosir' }
          : null;
        const quoteLines = [...lines].map(([itemId, qty]) => ({ itemId, qty }));
        await asOwner();
        const quoteId = uuidv7();
        const quote = (await ownerAt('sales')('writeQuote', {
          quoteId,
          customerId,
          lines: quoteLines,
          discount,
          pakets: [],
          validUntil: Date.now() + 7 * 86_400_000,
          note: null,
        })) as { quoteId: string; quoteNumber: string; total: number };
        const quoted = gross - (discount?.amount ?? 0);
        if (quote.total !== quoted) surprises.push(`quote total ${quote.total} != ${quoted}`);
        note(
          `  ${quote.quoteNumber} ${String(quote.total)}${discount ? ' less ' + String(discount.amount) : ''}`,
        );
        // The list moves after the quote: the quote keeps its price.
        if (rnd.chance(0.4)) {
          const item = items.find((one) => one.id === quoteLines[0]!.itemId)!;
          item.price += 5_000;
          await ownerAt('sales')('setPrices', {
            itemId: item.id,
            prices: [{ categoryId: umum['id'], price: item.price }],
          });
          note(`  ${item.name} now ${String(item.price)}`);
        }
        if (rnd.chance(0.25)) {
          await ownerAt('sales')('cancelQuote', { quoteId, reason: 'Pelanggan batal' });
          note('  withdrawn');
          return true;
        }
        await settle(counter);
        await asCashier();
        const sold = (await kasir('sales')('recordSale', {
          customerId,
          lines: quoteLines,
          quoteId,
          discount,
          payments: [{ account: 'cash', amount: quote.total, tendered: quote.total }],
        })) as { saleId: string; saleNumber: string; total: number };
        if (sold.total !== quote.total) {
          surprises.push(`sale from ${quote.quoteNumber} ${sold.total} != ${quote.total}`);
        }
        for (const [id, qty] of lines) {
          stock.set(id, stock.get(id)! - qty);
          gone(id, qty, sold.saleId);
        }
        credit('cash', quote.total);
        sales.push({
          id: sold.saleId,
          number: sold.saleNumber,
          account: 'cash',
          lines: quoteLines,
          back: new Map(),
          cancelled: false,
          counted: false,
          customerId,
          bon: 0,
          paidBack: [],
        });
        note(`  ${sold.saleNumber} at the quote, cash`);
        return true;
      },
    },
    {
      name: 'return part of a sale',
      weight: 4,
      async run() {
        const open = sales.filter(
          (sale) =>
            !sale.cancelled && sale.lines.some((l) => l.qty > (sale.back.get(l.itemId) ?? 0)),
        );
        if (open.length === 0) return false;
        const sale = rnd.pick(open);
        const line = rnd.pick(sale.lines.filter((l) => l.qty > (sale.back.get(l.itemId) ?? 0)));
        const damaged = rnd.chance(0.3);
        await asOwner();
        await ownerAt('sales')('returnSale', {
          saleId: sale.id,
          reason: 'Tidak cocok',
          lines: [{ itemId: line.itemId, qty: 1, damaged, cause: damaged ? 'store' : null }],
        });
        sale.back.set(line.itemId, (sale.back.get(line.itemId) ?? 0) + 1);
        if (!damaged) stock.set(line.itemId, stock.get(line.itemId)! + 1);
        else rusak.set(line.itemId, (rusak.get(line.itemId) ?? 0) + 1);
        gone(line.itemId, -1, sale.id);
        note(`  ${sale.number} 1 back${damaged ? ' damaged' : ''}`);
        await giveBack(sale);
        return true;
      },
    },
    {
      // Tukar barang: a piece comes back and pays for another; the Kasir does it when the new goods
      // cost the same or more, the owner when money is left to give back.
      name: 'swap goods',
      weight: 4,
      async run() {
        const open = sales.flatMap((sale) =>
          sale.cancelled
            ? []
            : sale.lines
                .filter((line) => line.qty > (sale.back.get(line.itemId) ?? 0))
                .map((line) => ({ sale, itemId: line.itemId })),
        );
        const taken = rnd.pick(saleItems);
        const qty = rnd.int(1, 2);
        if (open.length === 0 || (stock.get(taken.id) ?? 0) < qty) return false;
        const { sale, itemId } = rnd.pick(open);
        const damaged = rnd.chance(0.3);
        const total = taken.price * qty;
        await asCashier();
        const row = (await read(counter, 'sales', 'sale', { saleId: sale.id }))[0]!;
        const lines = row['lines'] as { itemId: string; qty: number; unitPrice: number }[];
        const value = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
        const unit = lines.find((line) => line.itemId === itemId)!.unitPrice;
        // A discount is shared over the pieces, and the last piece back takes what is left of it.
        const back = new Map(sale.back).set(itemId, (sale.back.get(itemId) ?? 0) + 1);
        const backValue = lines.reduce(
          (sum, line) => sum + (back.get(line.itemId) ?? 0) * line.unitPrice,
          0,
        );
        // Part of a sale gives back to the store's cash step; all of it, exactly what it cost.
        const step = Number((await read(counter, 'sales', 'cashRounding', {}))[0]!['step']);
        const exact = Math.round((backValue * Number(row['total'])) / value);
        const rounded =
          step > 0 && backValue < value
            ? Math.min(Number(row['total']), Math.round(exact / step) * step || exact)
            : exact;
        const worth = Math.max(0, rounded - Number(row['returnedAmount']));
        const owed = Math.max(
          0,
          Number((await moneyOf({ kind: 'sales.sale', id: sale.id }))['balance']),
        );
        const pays = Math.min(Math.max(0, worth - owed), total);
        const left = Math.max(0, worth - owed) - pays;
        const byOwner = left > 0 || rnd.chance(0.2);
        await (byOwner ? asOwner() : asCashier());
        const swapped = (await act(counter, 'sales')('exchangeSale', {
          back: {
            saleId: sale.id,
            reason: 'Salah tipe HP',
            lines: [{ itemId, qty: 1, damaged, cause: damaged ? 'store' : null }],
          },
          sale: {
            customerId: sale.customerId,
            lines: [{ itemId: taken.id, qty }],
            payments:
              total > pays
                ? [{ account: 'cash', amount: total - pays, tendered: total - pays }]
                : [],
          },
        })) as { saleId: string; saleNumber: string; total: number; left: number };
        if (swapped.total !== total || swapped.left !== left) {
          surprises.push(
            `swap ${String(swapped.total)} left ${String(swapped.left)} != ${String(total)} left ${String(left)}`,
          );
        }
        sale.back.set(itemId, (sale.back.get(itemId) ?? 0) + 1);
        if (damaged) rusak.set(itemId, (rusak.get(itemId) ?? 0) + 1);
        else stock.set(itemId, stock.get(itemId)! + 1);
        gone(itemId, -1, sale.id);
        stock.set(taken.id, stock.get(taken.id)! - qty);
        gone(taken.id, qty, swapped.saleId);
        cash += total - pays;
        sales.push({
          id: swapped.saleId,
          number: swapped.saleNumber,
          account: 'cash',
          lines: [{ itemId: taken.id, qty }],
          back: new Map(),
          cancelled: false,
          counted: false,
          customerId: sale.customerId,
          bon: 0,
          paidBack: [],
        });
        note(
          `  ${sale.number} ${String(unit)} for ${swapped.saleNumber} ${String(total)}, goods paid ${String(pays)}, left ${String(left)}`,
        );
        if (left > 0) await giveBack(sale);
        return true;
      },
    },
    {
      // The same person recorded twice: one Titipan and one bon over both, until taken apart.
      name: 'join or part customers',
      weight: 2,
      async run() {
        await asOwner();
        if (!joined) {
          await ownerAt('repair')('joinCustomers', {
            customerId: customers[1]!,
            into: customers[0]!,
          });
          joined = true;
          note('  joined');
          return true;
        }
        // Titipan of the two spent together keeps them together.
        const own = customers.map((id) => deposits.get(id) ?? 0);
        const together = own.some((left) => left < 0) && own.some((left) => left > 0);
        const parted = await ownerAt('repair')('separateCustomer', {
          customerId: customers[1]!,
        }).then(
          () => true,
          (error: unknown) => {
            if (String(error).includes('depositSpentTogether')) return false;
            throw error;
          },
        );
        if (parted === together) surprises.push(`parted ${String(parted)} at ${own.join()}`);
        joined = !parted;
        note(`  ${parted ? 'parted' : 'kept together'}`);
        return true;
      },
    },
    {
      // A konter orders from its page; the store sells it what it asked, at the price it saw.
      name: 'reseller order',
      weight: 3,
      async run() {
        const lines = new Map<string, number>();
        for (let n = rnd.int(1, 2); n > 0; n -= 1) {
          const item = rnd.pick(saleItems);
          const qty = rnd.int(1, 2);
          if ((stock.get(item.id) ?? 0) - (lines.get(item.id) ?? 0) < qty) continue;
          lines.set(item.id, (lines.get(item.id) ?? 0) + qty);
        }
        if (lines.size === 0) return false;
        // The page reads the server's books: everything sold so far is there.
        await asOwner();
        if (!benchOnline) await bench.setOnline(true);
        benchOnline = true;
        await settle(bench);
        const total = [...lines].reduce(
          (sum, [id, qty]) => sum + qty * items.find((item) => item.id === id)!.price,
          0,
        );
        const cart = [...lines].map(([itemId, qty]) => ({ itemId, qty }));
        const order = {
          lines: cart,
          delivery: rnd.pick(['pickup', 'delivery']),
          note: null,
          total,
          key: uuidv7(),
        };
        const send = async () => {
          const answer = await fetch(`${running.url}/v1/public/order/${orderCode}/orders`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(order),
          });
          return { status: answer.status, body: (await answer.json()) as Row };
        };
        const sent = await send();
        // One link may only order so often a minute, and a walk runs hours in that time.
        if (sent.status === 429) return false;
        if (sent.status !== 200) {
          surprises.push(`order ${String(sent.status)} ${JSON.stringify(sent.body).slice(0, 300)}`);
          return true;
        }
        const number = String(sent.body['number']);
        // Its answer lost on the way, the page sends it again: still one order.
        if (rnd.chance(0.4)) {
          const again = await send();
          if (again.status === 200 && again.body['number'] !== number) {
            surprises.push(`order ${number} sent again became ${String(again.body['number'])}`);
          }
        }
        const { quotes } = sent.body['page'] as { quotes: { id: string; number: string }[] };
        const quoteId = quotes.find((one) => one.number === number)!.id;
        await until(
          async () => {
            await settle(counter);
            return (await read(counter, 'sales', 'quote', { quoteId, now: Date.now() })).length;
          },
          (found) => found === 1,
          'the order to reach the counter',
        );
        // The list may move after the order: the order keeps its price.
        if (rnd.chance(0.3)) {
          const item = items.find((one) => one.id === cart[0]!.itemId)!;
          item.price += 5_000;
          await ownerAt('sales')('setPrices', {
            itemId: item.id,
            prices: [{ categoryId: umum['id'], price: item.price }],
          });
          note(`  ${item.name} now ${String(item.price)}`);
        }
        if (rnd.chance(0.2)) {
          await ownerAt('sales')('cancelQuote', { quoteId, reason: 'Barang untuk toko' });
          note(`  ${number} turned down`);
          return true;
        }
        await settle(counter);
        await asCashier();
        const sold = (await kasir('sales')('recordSale', {
          customerId: reseller,
          lines: cart,
          quoteId,
          payments: [{ account: 'cash', amount: total, tendered: total }],
        })) as { saleId: string; saleNumber: string; total: number };
        if (sold.total !== total) {
          surprises.push(`sale from ${number} ${String(sold.total)} != ${String(total)}`);
        }
        for (const [id, qty] of lines) {
          stock.set(id, stock.get(id)! - qty);
          gone(id, qty, sold.saleId);
        }
        credit('cash', total);
        sales.push({
          id: sold.saleId,
          number: sold.saleNumber,
          account: 'cash',
          lines: cart,
          back: new Map(),
          cancelled: false,
          counted: false,
          customerId: reseller,
          bon: 0,
          paidBack: [],
        });
        note(`  ${number} sold as ${sold.saleNumber} ${String(total)}`);
        return true;
      },
    },
    {
      // Klaim garansi: a faulty piece comes back and a new one goes out; no money moves.
      name: 'warranty swap',
      weight: 3,
      async run() {
        const open = sales.flatMap((sale) =>
          sale.cancelled
            ? []
            : sale.lines
                .filter(
                  (line) =>
                    line.qty > (sale.back.get(line.itemId) ?? 0) &&
                    (stock.get(line.itemId) ?? 0) > 0,
                )
                .map((line) => ({ sale, itemId: line.itemId })),
        );
        if (open.length === 0) return false;
        const { sale, itemId } = rnd.pick(open);
        const cause = rnd.pick(['supplier', 'store'] as const);
        await asOwner();
        await ownerAt('sales')('claimWarranty', {
          saleId: sale.id,
          itemId,
          qty: 1,
          reason: 'Mati sendiri',
          cause,
        });
        stock.set(itemId, stock.get(itemId)! - 1);
        rusak.set(itemId, (rusak.get(itemId) ?? 0) + 1);
        note(`  ${sale.number} 1 ${items.find((one) => one.id === itemId)!.name} (${cause})`);
        return true;
      },
    },
    {
      // Ongkir of a return, paid from the drawer against its resi.
      name: 'pay a return shipping',
      weight: 2,
      async run() {
        const open = returns.filter((one) => one.shipping === null);
        const amount = rnd.int(2, 9) * 5_000;
        if (open.length === 0 || cash < amount) return false;
        const back = rnd.pick(open);
        await asOwner();
        const { entryId } = (await ownerAt('purchasing')('noteReturnShipping', {
          returnId: back.id,
          courier: 'JNE',
          resi: `JP${String((receipts += 1))}`,
          photo: await photo(counter, receipts),
          track: back.open > 0,
          paid: { amount, reason: 'Ongkir retur' },
        })) as { entryId: string };
        back.shipping = entryId;
        moves.push({ id: entryId, kind: 'expense', amount });
        cash -= amount;
        note(`  shipping ${String(amount)}`);
        return true;
      },
    },
    {
      name: 'cancel a sale',
      weight: 2,
      async run() {
        const open = sales.filter(
          (sale) => !sale.cancelled && !sale.counted && sale.back.size === 0,
        );
        if (open.length === 0) return false;
        const sale = rnd.pick(open);
        await asOwner();
        await ownerAt('sales')('cancelSale', { saleId: sale.id, reason: 'Salah input' });
        sale.cancelled = true;
        for (const line of sale.lines) {
          stock.set(line.itemId, stock.get(line.itemId)! + line.qty);
          gone(line.itemId, -line.qty, sale.id);
        }
        note(`  ${sale.number} cancelled`);
        await giveBack(sale);
        return true;
      },
    },
    {
      name: 'take in a phone',
      weight: 3,
      async run() {
        const price = rnd.int(3, 12) * 50_000;
        const dp = rnd.chance(0.6) ? rnd.int(1, 3) * 50_000 : 0;
        // Often whoever left the most money, so it pays for the servisan.
        const customerId = rnd.chance(0.7)
          ? customers.reduce((most, one) => (titipanOf(one) > titipanOf(most) ? one : most))
          : null;
        const fromTitipan =
          dp > 0 && customerId !== null && titipanOf(customerId) >= dp && rnd.chance(0.7);
        const dpFrom = fromTitipan ? 'customer_deposits' : 'cash';
        await asCashier();
        const { ticketId } = (await kasir('repair')('openTicket', {
          customer:
            customerId === null
              ? { name: 'Ester Mandowen', phone: '0812-3456-7890' }
              : { customerId },
          device: { brand: 'Oppo', model: 'A58', color: 'Hitam', imei: '' },
          complaint: 'Mati total',
          checklist: [],
          peripherals: [],
          quoteLines: [{ kind: 'part', description: 'Ganti part', amount: price }],
          repairTypes: [],
          photos: await photos(counter),
          downPayment: dp,
          downPaymentAccount: dpFrom,
        })) as { ticketId: string };
        if (fromTitipan) deposits.set(customerId!, (deposits.get(customerId!) ?? 0) - dp);
        else cash += dp;
        const { ticketNumber } = (await read(counter, 'repair', 'getTicket', { ticketId }))[0] as {
          ticketNumber: string;
        };
        tickets.push({
          id: ticketId,
          number: ticketNumber,
          price,
          dp,
          customerId,
          dpFrom,
          stage: 'received',
          started: false,
          outcome: 'repaired',
          undone: false,
        });
        note(`  ${ticketNumber} price ${price} dp ${dp} ${dpFrom}`);
        return true;
      },
    },
    {
      name: 'repair a phone',
      weight: 3,
      async run() {
        const waiting = tickets.filter((one) => one.stage === 'received');
        if (waiting.length === 0) return false;
        const ticket = rnd.pick(waiting);
        // The bench needs the servisan before it can work on it.
        if (!benchOnline) {
          await bench.setOnline(true);
          benchOnline = true;
        }
        if (!counterOnline) {
          await counter.setOnline(true);
          counterOnline = true;
        }
        await settle(counter);
        await settle(bench);
        if (rnd.chance(0.5)) {
          await bench.setOnline(false);
          benchOnline = false;
        }
        await tech('repair')('claimTicket', { ticketId: ticket.id });
        const wasStarted = ticket.started;
        if (!wasStarted) {
          await tech('repair')('startWork', {
            ticketId: ticket.id,
            beforePhotos: [await photo(bench)],
          });
        }
        const part = rnd.pick(partItems);
        await tech('inventory')('takePart', {
          itemId: part.id,
          qty: 1,
          use: { kind: 'repair_ticket', id: ticket.id, label: ticket.number },
        });
        await tech('repair')('markRepaired', {
          ticketId: ticket.id,
          afterPhotos: [await photo(bench)],
        });
        const where = benchOnline ? '' : ' offline';
        if (!benchOnline && rnd.chance(0.4)) {
          // Meanwhile the owner moves the technician to the counter, or takes the bench work
          // from the technician role: the repair waits for the owner.
          const { how, decision } = await changeRoleWhileOffline(
            bench,
            technician,
            'technician',
            'cashier',
            ['repairWork', 'stockUse'],
            () => {
              benchOnline = true;
            },
          );
          await bench.call('session.lock');
          await signIn(bench, technician, TECH_PIN);
          note(`  ${ticket.number} repaired${where}, role changed by ${how}, ${decision}`);
          if (decision === 'decline') {
            // The counter may take parts for a servisan in work, so the part stands on its own there.
            if (wasStarted && how === 'person') stock.set(part.id, stock.get(part.id)! - 1);
            return true;
          }
        } else note(`  ${ticket.number} repaired with ${part.name}${where}`);
        stock.set(part.id, stock.get(part.id)! - 1);
        ticket.stage = 'repaired';
        return true;
      },
    },
    {
      // Servis di luar: someone else repairs it, for a price said when it comes back or later, paid
      // from the drawer in one go, in part or not yet.
      name: 'send a phone out',
      weight: 1.5,
      async run() {
        const here = tickets.filter((one) => one.stage === 'received');
        if (here.length === 0) return false;
        const ticket = rnd.pick(here);
        await asCashier();
        const repair = kasir('repair');
        await repair('sendDeviceOut', {
          ticketId: ticket.id,
          to: 'Pak Budi',
          note: 'IC power',
          photo: await photo(counter),
        });
        ticket.started = true;
        const price = rnd.int(1, 6) * 10_000;
        const said = rnd.chance(0.5);
        await repair('takeDeviceBack', { ticketId: ticket.id, price: said ? price : null });
        const jobs = async () =>
          (await read(counter, 'repair', 'outsideJobs', { ticketId: ticket.id })) as unknown as {
            id: string;
            price: number | null;
            paid: number;
          }[];
        const job = (await jobs()).at(-1)!;
        if (!said) {
          await repair('priceOutsideJob', { ticketId: ticket.id, jobId: job.id, price });
        }
        const paid = rnd.pick([0, price / 2, price]);
        if (paid > 0 && costsToday + paid <= 300_000 && cash >= paid) {
          const { entryId } = (await kasir('money')('moveCash', {
            kind: 'expense',
            amount: paid,
            reason: 'Servis luar Pak Budi',
            account: null,
            receipt: await photo(counter, (receipts += 1)),
            outsideJob: job.id,
          })) as { entryId: string };
          moves.push({ id: entryId, kind: 'expense', amount: paid });
          costsToday += paid;
          cash -= paid;
          const after = (await jobs()).find((one) => one.id === job.id)!;
          if (after.price !== price || after.paid !== paid) {
            surprises.push(`outside job ${JSON.stringify(after)}, not ${price} with ${paid} paid`);
          }
        }
        note(`  ${ticket.number} out and back for ${String(price)}, paid ${String(paid)}`);
        return true;
      },
    },
    {
      name: 'cancel a servisan',
      weight: 1,
      async run() {
        const open = tickets.filter((one) => one.stage === 'received');
        if (open.length === 0) return false;
        const ticket = rnd.pick(open);
        await asOwner();
        await ownerAt('repair')('cancelTicket', {
          ticketId: ticket.id,
          reason: 'Pelanggan batal servis',
          fee: 0,
        });
        ticket.stage = 'cancelled';
        ticket.outcome = 'cancelled';
        note(`  ${ticket.number} cancelled`);
        return true;
      },
    },
    {
      name: 'hand a phone back',
      weight: 3,
      async run() {
        const ready = tickets.filter(
          (one) => one.stage === 'repaired' || one.stage === 'cancelled',
        );
        if (ready.length === 0) return false;
        const ticket = rnd.pick(ready);
        if (!benchOnline) {
          await bench.setOnline(true);
          benchOnline = true;
        }
        await settle(bench);
        if (!counterOnline) {
          await counter.setOnline(true);
          counterOnline = true;
        }
        await asCashier();
        await settle(counter);
        const rest = ticket.stage === 'repaired' && !ticket.undone ? ticket.price - ticket.dp : 0;
        const { customerId } = ticket;
        // The Titipan pays what it can, cash the rest.
        const byTitipan =
          customerId !== null && rnd.chance(0.7)
            ? Math.max(0, Math.min(titipanOf(customerId), rest))
            : 0;
        const inCash = rest - byTitipan;
        await kasir('repair')('returnDevice', {
          ticketId: ticket.id,
          handoverPhoto: await photo(counter),
          signature: await signature(counter),
          payments: [
            ...(byTitipan > 0
              ? [{ account: 'customer_deposits', amount: byTitipan, depositOf: customerId }]
              : []),
            ...(inCash > 0 ? [{ account: 'cash', amount: inCash, tendered: inCash }] : []),
          ],
          checklist:
            ticket.stage === 'repaired'
              ? [
                  { kind: 'check', item: 'customerTried', label: null, done: true },
                  { kind: 'check', item: 'repairWorks', label: null, done: true },
                ]
              : [],
        });
        // A cancelled servisan's DP goes back at the handover to where it came from.
        const back = ticket.stage === 'cancelled' && !ticket.undone ? ticket.dp : 0;
        const toTitipan = ticket.dpFrom === 'customer_deposits' ? back : 0;
        cash += inCash - (back - toTitipan);
        if (customerId !== null) {
          deposits.set(customerId, (deposits.get(customerId) ?? 0) + toTitipan - byTitipan);
        }
        note(
          `  ${ticket.number} handed over (${ticket.stage})${byTitipan > 0 ? `, ${byTitipan} from Titipan` : ''}`,
        );
        ticket.stage = 'done';
        return true;
      },
    },
    {
      name: 'restock',
      weight: 2,
      async run() {
        const item = rnd.pick(ownItems);
        const qty = rnd.int(2, 6);
        const unit = item.cost + rnd.int(-2, 3) * 1_000;
        await asOwner();
        const { orderId } = (await ownerAt('purchasing')('draftOrder', {
          supplierId,
          note: null,
          lines: [{ itemId: item.id, qty }],
          place: true,
        })) as { orderId: string };
        await settle(counter);
        // The owner counts it in with the nota's price, or the Kasir without one.
        const priced = rnd.chance(0.5);
        if (!priced) await asCashier();
        const { receiptId } = (await act(counter, 'purchasing')('receiveOrder', {
          orderId,
          lines: [{ itemId: item.id, qty, unitCost: priced ? unit : null }],
          note: null,
        })) as { receiptId: string };
        stock.set(item.id, stock.get(item.id)! + qty);
        unbilled.push({ orderId, receiptId, itemId: item.id, qty, unit });
        if (rnd.chance(0.7)) await recordBill(unbilled.length - 1);
        note(`  ${item.name} +${qty} at ${unit}${priced ? '' : ' (no price yet)'}`);
        return true;
      },
    },
    {
      // Paid ahead or sent ahead: the nota is recorded first, and the parts come later or never.
      name: 'a nota before its parts',
      weight: 2,
      async run() {
        const item = rnd.pick(ownItems);
        const qty = rnd.int(2, 6);
        await asOwner();
        const { orderId } = (await ownerAt('purchasing')('draftOrder', {
          supplierId,
          note: null,
          lines: [{ itemId: item.id, qty }],
          place: true,
        })) as { orderId: string };
        await settle(counter);
        const unit = item.cost + rnd.int(-2, 3) * 1_000;
        await billOrder({ orderId, itemId: item.id, qty, unit });
        awaited.push({ orderId, itemId: item.id, left: qty });
        note(`  ${item.name} ${String(qty)} billed, none here yet`);
        return true;
      },
    },
    {
      name: 'parts of a nota come',
      weight: 3,
      async run() {
        const open = awaited.filter((one) => one.left > 0);
        if (open.length === 0) return false;
        const one = rnd.pick(open);
        const qty = rnd.int(1, one.left);
        // The Kasir's device holds no bills: the server prices what they count in.
        const byOwner = rnd.chance(0.5);
        await (byOwner ? asOwner() : asCashier());
        await act(counter, 'purchasing')('receiveOrder', {
          orderId: one.orderId,
          lines: [{ itemId: one.itemId, qty, unitCost: null }],
          note: null,
        });
        one.left -= qty;
        stock.set(one.itemId, stock.get(one.itemId)! + qty);
        note(`  +${String(qty)}, ${String(one.left)} still to come`);
        return true;
      },
    },
    {
      // Money the owner paid ahead or a credit note left: part of it comes back.
      name: 'pay ahead, or get it back',
      weight: 2,
      async run() {
        await asOwner();
        const book = (await read(counter, 'purchasing', 'supplierCredit', { supplierId }))[0]!;
        const left = Number(book['credit']);
        const account = rnd.chance(0.5) ? 'cash' : bank;
        if (left <= 0) {
          // Past what the notas come to, so some of it is left with the supplier.
          const ahead = Number(book['owed']) + rnd.int(1, 20) * 10_000;
          await ownerAt('purchasing')('paySupplier', {
            supplierId,
            billId: null,
            amount: ahead,
            source: bank,
          });
          credit(bank, -ahead);
          note(`  paid ${String(ahead)} ahead`);
          return true;
        }
        const amount = rnd.chance(0.5) ? left : rnd.int(1, left);
        await ownerAt('purchasing')('receiveSupplierRefund', { supplierId, amount, account });
        credit(account, amount);
        note(`  ${String(amount)} back to ${account === 'cash' ? 'cash' : 'bank'}`);
        return true;
      },
    },
    {
      name: 'void a delivery',
      weight: 1,
      async run() {
        // Counted in by mistake and not billed: its pieces leave the shelf, whatever the average is
        // by then.
        const at = unbilled.findIndex((one) => stock.get(one.itemId)! >= one.qty);
        if (at === -1) return false;
        const [{ orderId, receiptId, itemId, qty }] = unbilled.splice(at, 1) as [
          (typeof unbilled)[number],
        ];
        await asOwner();
        await ownerAt('purchasing')('voidReceipt', { orderId, receiptId, reason: 'Salah hitung' });
        stock.set(itemId, stock.get(itemId)! - qty);
        note(`  ${items.find((one) => one.id === itemId)!.name} -${String(qty)}`);
        return true;
      },
    },
    {
      name: 'pay a supplier',
      weight: 2,
      async run() {
        if (bills.length === 0) return false;
        await asOwner();
        // What is still owed, as the bill reads it: money paid ahead and credit notes pay it too.
        for (const one of bills) {
          const row = (await read(counter, 'purchasing', 'getBill', { billId: one.id }))[0]!;
          one.owed = Number(row['balance']);
        }
        const bill = bills.find((one) => one.owed > 0);
        if (bill === undefined) return false;
        const amount = rnd.chance(0.6) ? bill.owed : Math.ceil(bill.owed / 2);
        const source = rnd.chance(0.5) && cash >= amount ? 'cash' : bank;
        await ownerAt('purchasing')('paySupplier', {
          supplierId,
          billId: bill.id,
          amount,
          source,
        });
        bill.owed -= amount;
        credit(source, -amount);
        note(`  paid ${amount} from ${source === 'cash' ? 'cash' : 'bank'}`);
        return true;
      },
    },
    {
      name: 'receive Titip jual',
      weight: 2,
      async run() {
        const item = rnd.pick(titipItems);
        const qty = rnd.int(1, 5);
        // Whoever counts deliveries in: the owner or the Kasir.
        if (rnd.chance(0.5)) await asOwner();
        else await asCashier();
        await act(counter, 'purchasing')('receiveConsignment', {
          supplierId: titipSupplierId,
          note: null,
          lines: [{ itemId: item.id, qty }],
        });
        stock.set(item.id, stock.get(item.id)! + qty);
        note(`  ${item.name} +${String(qty)} titip jual`);
        return true;
      },
    },
    {
      name: 'Titip jual taken back',
      weight: 1,
      async run() {
        const held = titipItems.filter((item) => stock.get(item.id)! > 0);
        if (held.length === 0) return false;
        const item = rnd.pick(held);
        const qty = rnd.int(1, Math.min(2, stock.get(item.id)!));
        await asOwner();
        await ownerAt('purchasing')('takeBackConsignment', {
          supplierId: titipSupplierId,
          note: 'Tidak laku',
          lines: [{ itemId: item.id, qty, place: 'stock' }],
        });
        stock.set(item.id, stock.get(item.id)! - qty);
        note(`  ${item.name} -${String(qty)} taken back`);
        return true;
      },
    },
    {
      name: 'new harga setor',
      weight: 1,
      async run() {
        const item = rnd.pick(titipItems);
        const next = payout.get(item.id)! + rnd.pick([-2_000, 1_000, 3_000]);
        await asOwner();
        await ownerAt('inventory')('setConsignment', {
          itemId: item.id,
          terms: { supplierId: titipSupplierId, payout: next },
        });
        payout.set(item.id, next);
        note(`  ${item.name} harga setor ${String(next)}`);
        return true;
      },
    },
    {
      name: 'pay Titip jual',
      weight: 2,
      async run() {
        const owed = titipTotal - titipPaid;
        if (owed <= 0) return false;
        await asOwner();
        const amount = rnd.chance(0.6) ? owed : Math.ceil(owed / 2);
        const source = rnd.chance(0.5) && cash >= amount ? 'cash' : bank;
        await ownerAt('purchasing')('paySupplier', {
          supplierId: titipSupplierId,
          billId: null,
          amount,
          source,
          consignment: true,
        });
        titipPaid += amount;
        credit(source, -amount);
        note(`  titip jual paid ${String(amount)} from ${source === 'cash' ? 'cash' : 'bank'}`);
        return true;
      },
    },
    {
      name: 'store cost',
      weight: 2,
      async run() {
        const amount = rnd.int(1, 8) * 5_000;
        if (costsToday + amount > 300_000 || cash < amount) return false;
        await asCashier();
        // Some pay for months ahead: a cost of each, and until then the store's own.
        const months =
          rnd.int(0, 2) === 0 ? { from: witDay().slice(0, 7), count: rnd.pick([3, 6, 12]) } : null;
        const { entryId } = (await kasir('money')('moveCash', {
          kind: 'expense',
          amount,
          reason: 'Beli lakban dan tisu',
          account: null,
          months,
          receipt: await photo(counter, (receipts += 1)),
        })) as { entryId: string };
        moves.push({ id: entryId, kind: 'expense', amount });
        costsToday += amount;
        cash -= amount;
        note(`  cost ${amount}${months === null ? '' : ` for ${String(months.count)} months`}`);
        return true;
      },
    },
    {
      name: 'other income',
      weight: 1,
      async run() {
        const amount = rnd.int(1, 4) * 10_000;
        await asOwner();
        const { entryId } = (await ownerAt('money')('moveCash', {
          kind: 'income',
          amount,
          reason: 'Jual kardus bekas',
          account: null,
        })) as { entryId: string };
        moves.push({ id: entryId, kind: 'income', amount });
        cash += amount;
        note(`  income ${amount}`);
        return true;
      },
    },
    {
      name: 'owner takes cash',
      weight: 1,
      async run() {
        const amount = rnd.int(1, 4) * 100_000;
        if (cash < amount) return false;
        await asOwner();
        const { entryId } = (await ownerAt('money')('moveCash', {
          kind: 'withdrawal',
          amount,
          reason: 'Ambil untuk belanja rumah',
          account: null,
        })) as { entryId: string };
        moves.push({ id: entryId, kind: 'withdrawal', amount });
        cash -= amount;
        note(`  owner took ${amount}`);
        return true;
      },
    },
    {
      name: 'kasbon',
      weight: 1,
      async run() {
        const amount = rnd.int(1, 4) * 50_000;
        if (cash < amount) return false;
        await asOwner();
        await ownerAt('pay')('giveAdvance', {
          userId: technician,
          amount,
          account: 'cash',
          reason: 'Biaya sekolah anak',
          installment: 50_000,
        });
        kasbon += amount;
        cash -= amount;
        note(`  kasbon ${amount}`);
        return true;
      },
    },
    {
      name: 'kasbon paid back',
      weight: 1,
      async run() {
        if (kasbon === 0) return false;
        const amount = Math.min(kasbon, 50_000);
        await asOwner();
        await ownerAt('pay')('repayAdvance', {
          userId: technician,
          amount,
          account: 'cash',
          note: null,
        });
        kasbon -= amount;
        cash += amount;
        note(`  kasbon back ${amount}`);
        return true;
      },
    },
    {
      name: 'record a bill',
      weight: 1,
      async run() {
        if (unbilled.length === 0) return false;
        await recordBill(rnd.int(0, unbilled.length - 1));
        return true;
      },
    },
    {
      name: 'pay a supplier ahead',
      weight: 1,
      async run() {
        const amount = rnd.int(1, 6) * 50_000;
        await asOwner();
        await ownerAt('purchasing')('paySupplier', {
          supplierId,
          billId: null,
          amount,
          source: bank,
        });
        inBank -= amount;
        note(`  paid ${String(amount)} ahead`);
        return true;
      },
    },
    {
      name: 'void a bon payment',
      weight: 1,
      async run() {
        // Once money went back on a return, the payments it came from stand.
        const sale = sales.find(
          (one) => !one.cancelled && one.back.size === 0 && one.paidBack.length > 0,
        );
        if (sale === undefined) return false;
        const entryId = sale.paidBack.pop()!;
        await asOwner();
        const money = await moneyOf({ kind: 'sales.sale', id: sale.id });
        const entry = (money['entries'] as { id: string; amount: number }[]).find(
          (one) => one.id === entryId,
        )!;
        await ownerAt('money')('voidPayment', { entryId, reason: 'Salah catat' });
        cash -= entry.amount;
        sale.bon += entry.amount;
        note(`  ${sale.number} bon payment ${String(entry.amount)} voided`);
        return true;
      },
    },
    {
      name: 'count stock',
      weight: 1,
      async run() {
        const item = rnd.pick(items);
        // Everything is in before the count, so the shelf and the book can be compared.
        for (const [device, online] of [
          [counter, counterOnline],
          [bench, benchOnline],
        ] as const) {
          if (!online) await device.setOnline(true);
        }
        counterOnline = benchOnline = true;
        await settle(bench);
        const counted = Math.max(0, stock.get(item.id)! + rnd.int(-2, 1));
        await asOwner();
        await ownerAt('inventory')('countStock', {
          counts: [{ itemId: item.id, counted }],
          note: counted < stock.get(item.id)! ? 'Hilang di rak' : null,
        });
        note(`  ${item.name} counted ${String(counted)} (book ${String(stock.get(item.id))})`);
        countedGone(item.id, stock.get(item.id)! - counted);
        stock.set(item.id, counted);
        return true;
      },
    },
    {
      name: 'send Rusak back',
      weight: 1,
      async run() {
        const held = [...rusak].filter(([, qty]) => qty > 0);
        if (held.length === 0) return false;
        const [itemId] = rnd.pick(held);
        await asOwner();
        // A Titip jual piece goes back to its own supplier, with nothing owed either way.
        if (payout.has(itemId)) {
          await ownerAt('purchasing')('takeBackConsignment', {
            supplierId: titipSupplierId,
            note: 'Rusak',
            lines: [{ itemId, qty: 1, place: 'rusak' }],
          });
          rusak.set(itemId, rusak.get(itemId)! - 1);
          note(`  1 damaged ${items.find((one) => one.id === itemId)!.name} taken back`);
          return true;
        }
        const { returnId } = (await ownerAt('purchasing')('sendReturn', {
          supplierId,
          orderId: null,
          reason: 'Rusak dari pabrik',
          lines: [{ itemId, qty: 1, place: 'rusak' }],
        })) as { returnId: string };
        rusak.set(itemId, rusak.get(itemId)! - 1);
        returns.push({ id: returnId, itemId, open: 1, shipping: null });
        note(`  1 ${items.find((one) => one.id === itemId)!.name} sent back`);
        return true;
      },
    },
    {
      name: 'settle a return',
      weight: 1,
      async run() {
        const open = returns.filter((one) => one.open > 0);
        if (open.length === 0) return false;
        const back = rnd.pick(open);
        const outcome = rnd.pick(['credited', 'replaced', 'refused'] as const);
        const item = items.find((one) => one.id === back.itemId)!;
        const open_bill = bills.find((one) => one.owed > 0);
        const amount = Math.round(item.cost * (0.5 + rnd.next() / 2));
        const toBill = outcome === 'credited' && open_bill !== undefined && rnd.chance(0.5);
        await asOwner();
        await ownerAt('purchasing')('settleReturn', {
          returnId: back.id,
          outcome,
          lines: [{ itemId: back.itemId, qty: 1 }],
          note: null,
          credit:
            outcome === 'credited'
              ? { amount, billId: toBill ? open_bill.id : null, reference: null }
              : null,
        });
        back.open = 0;
        if (outcome === 'replaced') stock.set(item.id, stock.get(item.id)! + 1);
        if (outcome === 'refused') rusak.set(item.id, (rusak.get(item.id) ?? 0) + 1);
        if (toBill) open_bill.owed -= Math.min(open_bill.owed, amount);
        note(
          `  ${outcome}${outcome === 'credited' ? ` ${String(amount)}${toBill ? ' on a bill' : ''}` : ''}`,
        );
        return true;
      },
    },
    {
      name: 'give a phone back again',
      weight: 1,
      async run() {
        const done = tickets.filter((one) => one.stage === 'done' && !one.undone);
        if (done.length === 0) return false;
        const ticket = rnd.pick(done);
        await asOwner();
        await ownerAt('repair')('undoHandover', {
          ticketId: ticket.id,
          reason: 'Salah servisan',
        });
        ticket.undone = true;
        ticket.stage = ticket.outcome;
        note(`  ${ticket.number} handover taken back`);
        return true;
      },
    },
    {
      name: 'Buka lagi',
      weight: 1,
      async run() {
        const cancelled = tickets.filter(
          (one) => one.stage === 'cancelled' && one.dp === 0 && !one.undone,
        );
        if (cancelled.length === 0) return false;
        const ticket = rnd.pick(cancelled);
        await asOwner();
        await ownerAt('repair')('reopenCancelled', { ticketId: ticket.id, reason: 'Jadi servis' });
        ticket.stage = 'received';
        ticket.outcome = 'repaired';
        note(`  ${ticket.number} reopened`);
        return true;
      },
    },
    {
      name: 'Setor ke bank',
      weight: 1,
      async run() {
        const amount = rnd.int(1, 6) * 50_000;
        if (cash < amount) return false;
        await asCashier();
        const { entryId } = (await kasir('money')('moveCash', {
          kind: 'deposit',
          amount,
          reason: 'Setor harian',
          account: bank,
        })) as { entryId: string };
        banked.push({ id: entryId, amount });
        cash -= amount;
        inBank += amount;
        note(`  banked ${String(amount)}`);
        return true;
      },
    },
    {
      name: 'deposit missing from the statement',
      weight: 0.3,
      async run() {
        const deposit = banked.shift();
        if (deposit === undefined || inBank < deposit.amount) return false;
        await asOwner();
        await ownerAt('money')('checkPayment', { entryId: deposit.id, outcome: 'missing' });
        await ownerAt('money')('writeOffDeposit', {
          depositId: deposit.id,
          amount: deposit.amount,
          account: bank,
          reason: 'Tidak ada di mutasi',
        });
        inBank -= deposit.amount;
        note(`  deposit ${String(deposit.amount)} written off`);
        return true;
      },
    },
    {
      name: 'deposit found on the statement',
      weight: 0.5,
      async run() {
        const deposit = banked.shift();
        if (deposit === undefined) return false;
        await asOwner();
        await ownerAt('money')('checkPayment', { entryId: deposit.id, outcome: 'matched' });
        note(`  deposit ${String(deposit.amount)} matched`);
        return true;
      },
    },
    {
      // The owner's money in the bank: into the drawer, or taken back out of it, with the bank's fee.
      name: 'move bank money',
      weight: 1,
      async run() {
        const last = bankMoves.pop();
        await asOwner();
        if (last !== undefined && cash >= last.amount && rnd.chance(0.4)) {
          await ownerAt('money')('voidBankMove', { entryId: last.id, reason: 'Salah catat' });
          cash -= last.amount;
          inBank += last.amount + last.fee;
          note(`  bank move ${String(last.amount)} voided`);
          return true;
        }
        const amount = rnd.int(1, 5) * 100_000;
        const fee = rnd.pick([0, 2_500, 6_500]);
        const { id } = (await ownerAt('money')('moveBankMoney', {
          from: bank,
          to: 'cash',
          amount,
          fee,
        })) as { id: string };
        bankMoves.push({ id, amount, fee });
        cash += amount;
        inBank -= amount + fee;
        note(`  ${String(amount)} from bank to drawer, fee ${String(fee)}`);
        return true;
      },
    },
    {
      // Pinjaman and peralatan, entered in the owners' book and never on a store device.
      name: 'loan or equipment',
      weight: 0.7,
      async run() {
        await asOwner();
        const record = async (entry: object) =>
          (await ownerAt('money')('recordBookEntry', { entry })) as { id: string };
        const loan = loans.find((one) => one.left > 0);
        if (loan !== undefined && rnd.chance(0.7)) {
          const amount = Math.min(loan.left, rnd.int(1, 4) * 250_000);
          const interest = rnd.int(0, 3) * 10_000;
          const own = rnd.chance(0.3);
          await record({
            kind: 'loan_paid',
            loanId: loan.id,
            amount,
            interest,
            source: own ? 'owner' : bank,
          });
          loan.left -= amount;
          if (!own) inBank -= amount + interest;
          note(
            `  loan paid ${String(amount)} and ${String(interest)}${own ? ' by the owner' : ''}`,
          );
          return true;
        }
        if (rnd.chance(0.5)) {
          const amount = rnd.int(2, 8) * 500_000;
          const { id } = await record({
            kind: 'loan_received',
            name: 'KUR BRI',
            amount,
            source: bank,
          });
          loans.push({ id, left: amount });
          inBank += amount;
          note(`  borrowed ${String(amount)}`);
          return true;
        }
        const amount = rnd.int(2, 9) * 100_000;
        await record({
          kind: 'equipment_bought',
          name: 'Solder',
          amount,
          source: bank,
          lifeMonths: 12,
        });
        inBank -= amount;
        note(`  equipment ${String(amount)}`);
        return true;
      },
    },
    {
      name: 'void a cash move',
      weight: 1,
      async run() {
        if (moves.length === 0) return false;
        const index = rnd.int(0, moves.length - 1);
        const move = moves[index]!;
        // Taking back income takes its cash out of the drawer again.
        if (move.kind === 'income' && cash < move.amount) return false;
        await asOwner();
        await ownerAt('money')('voidCashMove', { entryId: move.id, reason: 'Salah catat' });
        moves.splice(index, 1);
        // Its shipping cancelled in Kas, a return may be paid for again.
        const shipped = returns.find((one) => one.shipping === move.id);
        if (shipped !== undefined) shipped.shipping = null;
        cash += move.kind === 'income' ? -move.amount : move.amount;
        note(`  ${move.kind} ${String(move.amount)} voided`);
        return true;
      },
    },
    {
      name: 'count the drawer',
      weight: 1,
      async run() {
        // Everything the drawer saw is in before it is counted.
        if (!benchOnline) await bench.setOnline(true);
        benchOnline = true;
        await settle(bench);
        await asCashier();
        if (!counterOnline) await counter.setOnline(true);
        counterOnline = true;
        await settle(counter);
        const off = rnd.pick([0, 0, -5_000, -20_000, 3_000]);
        if (cash + off < 0) return false;
        const counted = cash + off;
        const first = (await kasir('money')('countCash', { counted, note: '' })) as {
          entryId: string;
        };
        let countId = first.entryId;
        if (off !== 0) {
          // Counting blind, the cashier is told it is off and counts again, saying why.
          const again = (await kasir('money')('countCash', {
            counted,
            note: 'Uang kecil kurang',
            firstCounted: counted,
            checkedCount: first.entryId,
          })) as { entryId: string };
          countId = again.entryId;
          await asOwner();
          await ownerAt('money')('adjustCash', { amount: off, countId, reason: 'Selisih hitung' });
          cash += off;
        }
        // A void of a move from before the count would change what the count found: the walk
        // voids only moves the drawer has not been counted since.
        moves.length = 0;
        bankMoves.length = 0;
        for (const sale of sales) sale.counted = true;
        note(`  counted ${String(counted)} (${String(off)})`);
        return true;
      },
    },
    {
      name: 'send a Kiriman',
      weight: 2,
      async run() {
        const held = [...gudangStock].filter(([, qty]) => qty > 0);
        if (held.length === 0) return false;
        // What the store asked for, when the Gudang holds some of it; else what it chooses.
        const asked = requests.find((one) => (gudangStock.get(one.itemId) ?? 0) > 0);
        if (asked !== undefined) {
          // The ask reaches the Gudang once the store's PC is online.
          if (!counterOnline) {
            await counter.setOnline(true);
            counterOnline = true;
          }
          await settle(counter);
          await settle(depot);
        }
        const [itemId, onHand] =
          asked === undefined
            ? rnd.pick(held)
            : ([asked.itemId, gudangStock.get(asked.itemId)!] as const);
        const qty =
          asked === undefined
            ? rnd.int(1, Math.min(3, onHand))
            : rnd.int(1, Math.min(asked.qty, onHand));
        const { transferId } = (await atGudang('inventory')('sendTransfer', {
          toStoreId: lane.storeId,
          note: null,
          lines: [{ itemId, qty }],
          ...(asked === undefined ? {} : { requestId: asked.id }),
        })) as { transferId: string };
        if (asked !== undefined) requests.splice(requests.indexOf(asked), 1);
        await settle(depot);
        gudangStock.set(itemId, onHand - qty);
        kirimans.push({ id: transferId, itemId, sent: qty, open: qty });
        note(`  ${items.find((one) => one.id === itemId)!.name} ${String(qty)} sent`);
        return true;
      },
    },
    {
      name: 'restock the Gudang',
      weight: 1,
      async run() {
        // At a new price, so what is on its way was sent at another average.
        const [itemId, onHand] = rnd.pick([...gudangStock]);
        const qty = rnd.int(1, 4);
        const cost = GUDANG.find(
          (spec) => spec.name === items.find((one) => one.id === itemId)!.name,
        )!.cost;
        await atGudangAsOwner();
        const { orderId } = (await atGudang('purchasing')('draftOrder', {
          supplierId,
          note: null,
          lines: [{ itemId, qty }],
          place: true,
        })) as { orderId: string };
        await settle(depot);
        await atGudang('purchasing')('receiveOrder', {
          orderId,
          lines: [{ itemId, qty, unitCost: cost + rnd.int(1, 9) * 3_500 }],
          note: null,
        });
        await settle(depot);
        gudangStock.set(itemId, onHand + qty);
        note(`  Gudang ${items.find((one) => one.id === itemId)!.name} +${String(qty)}`);
        return true;
      },
    },
    {
      name: 'cancel a Kiriman',
      weight: 1,
      async run() {
        const at = kirimans.findIndex((one) => one.open === one.sent);
        if (at === -1) return false;
        const kiriman = kirimans[at]!;
        await atGudangAsOwner();
        await atGudang('inventory')('cancelTransfer', { transferId: kiriman.id, reason: null });
        await settle(depot);
        kirimans.splice(at, 1);
        gudangStock.set(kiriman.itemId, gudangStock.get(kiriman.itemId)! + kiriman.sent);
        note(`  ${String(kiriman.sent)} taken back`);
        return true;
      },
    },
    {
      name: 'count a Kiriman in',
      weight: 2,
      async run() {
        const open = kirimans.filter((one) => one.open > 0);
        if (open.length === 0) return false;
        const kiriman = rnd.pick(open);
        // The box comes whole, or a piece short.
        const came = rnd.chance(0.75) ? kiriman.open : kiriman.open - 1;
        if (came === 0) return false;
        if (rnd.chance(0.6)) await asCashier();
        else await asOwner();
        // An offline counter counts in only what it already holds.
        const here = await read(counter, 'inventory', 'getTransfer', {
          transferId: kiriman.id,
        }).then(
          (rows) => rows.length === 1,
          () => false,
        );
        if (!here) return false;
        await act(counter, 'inventory')('receiveTransfer', {
          transferId: kiriman.id,
          lines: [{ itemId: kiriman.itemId, qty: came }],
          note: null,
        });
        kiriman.open -= came;
        stock.set(kiriman.itemId, stock.get(kiriman.itemId)! + came);
        note(`  ${String(came)} counted in${counterOnline ? '' : ' offline'}`);
        return true;
      },
    },
    {
      name: 'settle a Kiriman',
      weight: 1,
      async run() {
        const open = kirimans.filter((one) => one.open > 0);
        if (open.length === 0) return false;
        const kiriman = rnd.pick(open);
        await atGudangAsOwner();
        await until(
          async () =>
            (await read(depot, 'inventory', 'getTransfer', { transferId: kiriman.id }))[0]?.[
              'missingQty'
            ],
          (missing) => missing === kiriman.open,
          "the store's count to reach the Gudang",
        );
        const qty = rnd.int(1, kiriman.open);
        const outcome = rnd.pick(['back', 'lost'] as const);
        await atGudang('inventory')('settleTransfer', {
          transferId: kiriman.id,
          reason: outcome === 'lost' ? 'Hilang di jalan' : null,
          lines: [{ itemId: kiriman.itemId, outcome, qty }],
        });
        await settle(depot);
        kiriman.open -= qty;
        if (outcome === 'back') {
          gudangStock.set(kiriman.itemId, gudangStock.get(kiriman.itemId)! + qty);
        }
        note(`  ${String(qty)} ${outcome}`);
        return true;
      },
    },
    {
      name: 'pay the Gudang',
      weight: 1,
      async run() {
        if (kirimans.length === 0) return false;
        await asOwner();
        // The server prices each arrival at harga kirim; the store owes it once it is priced.
        const account = (await until(
          async () =>
            (await read(counter, 'purchasing', 'gudangAccounts', { gudangIds: [gudangId] }))[0],
          (row) => row !== undefined && row['unpriced'] === 0,
          'the server to price the arrivals at harga kirim',
          20_000,
        ))!;
        const owed = Number(account['owed']);
        if (owed <= 0) return false;
        const amount = rnd.chance(0.6) ? owed : Math.ceil(owed / 2);
        const source = rnd.chance(0.5) && cash >= amount ? 'cash' : bank;
        await ownerAt('purchasing')('payGudang', {
          gudangId,
          amount,
          source,
          reference: source === 'cash' ? null : '0077',
          note: null,
        });
        credit(source, -amount);
        note(
          `  paid the Gudang ${String(amount)} of ${String(owed)} from ${source === 'cash' ? 'cash' : 'bank'}`,
        );
        return true;
      },
    },
    {
      name: 'pay an old bon',
      weight: 1,
      async run() {
        const old = oldBons.length === 0 ? undefined : rnd.pick(oldBons);
        if (old === undefined) return false;
        const document = { kind: 'sales.opening_bon', id: old.id, label: 'Bon sebelum Bolusi' };
        await asCashier();
        const owed = Number((await moneyOf({ kind: document.kind, id: old.id }))['balance']);
        if (owed <= 0) return false;
        const amount = rnd.chance(0.5) ? owed : Math.max(1, Math.floor(owed / 2));
        await kasir('money')('receivePayments', {
          document,
          payments: [{ account: 'cash', amount, tendered: amount }],
        });
        cash += amount;
        note(`  old bon paid ${String(amount)} of ${String(owed)}`);
        return true;
      },
    },
    {
      name: 'ask the Gudang',
      weight: 1,
      async run() {
        const item = rnd.pick(items.filter((one) => GUDANG.some((g) => g.name === one.name)));
        if (requests.some((one) => one.itemId === item.id)) return false;
        await asOwner();
        const qty = rnd.int(1, 4);
        const { requestId } = (await ownerAt('inventory')('requestStock', {
          fromStoreId: gudangId,
          note: null,
          lines: [{ itemId: item.id, qty }],
        })) as { requestId: string };
        requests.push({ id: requestId, itemId: item.id, qty });
        note(`  asked ${item.name} ${String(qty)}`);
        return true;
      },
    },
    {
      name: 'role change while offline',
      weight: 1,
      async run() {
        // The counter's earlier work reaches the server first: only this episode's waits.
        await asCashier();
        if (!counterOnline) {
          await counter.setOnline(true);
          counterOnline = true;
        }
        await settle(counter);
        await counter.setOnline(false);
        counterOnline = false;
        const made: { itemId: string; qty: number; price: number; sale: Sale }[] = [];
        for (let n = rnd.int(1, 2); n > 0; n -= 1) {
          const item = rnd.pick(saleItems);
          const taken = made.filter((one) => one.itemId === item.id).length;
          if ((stock.get(item.id) ?? 0) - taken < 1) continue;
          const sold = (await kasir('sales')('recordSale', {
            customerId: null,
            lines: [{ itemId: item.id, qty: 1 }],
            payments: [{ account: 'cash', amount: item.price, tendered: item.price }],
          })) as { saleId: string; saleNumber: string };
          made.push({
            itemId: item.id,
            qty: 1,
            price: item.price,
            sale: {
              id: sold.saleId,
              number: sold.saleNumber,
              account: 'cash',
              lines: [{ itemId: item.id, qty: 1 }],
              back: new Map(),
              cancelled: false,
              counted: false,
              customerId: null,
              bon: 0,
              paidBack: [],
            },
          });
        }
        if (made.length === 0) {
          await counter.setOnline(true);
          counterOnline = true;
          return false;
        }
        // Meanwhile, from their phone, the owner moves the Kasir to the bench, or takes selling
        // from the Kasir role itself.
        const { how, decision } = await changeRoleWhileOffline(
          counter,
          cashier,
          'cashier',
          'technician',
          ['salesSell', 'salesDiscount'],
          () => {
            counterOnline = true;
          },
        );
        if (decision === 'accept') {
          for (const one of made) {
            stock.set(one.itemId, stock.get(one.itemId)! - one.qty);
            gone(one.itemId, one.qty, one.sale.id);
            cash += one.price;
            sales.push(one.sale);
          }
        }
        await counter.call('session.lock');
        counterAs = 'nobody';
        note(`  ${String(made.length)} sold offline, role changed by ${how}, ${decision}`);
        return true;
      },
    },
    {
      name: 'sell by QRIS',
      weight: 3,
      async run() {
        const lines = new Map<string, number>();
        for (let n = rnd.int(1, 3); n > 0; n -= 1) {
          const item = rnd.pick(saleItems);
          if ((stock.get(item.id) ?? 0) - (lines.get(item.id) ?? 0) < 1) continue;
          lines.set(item.id, (lines.get(item.id) ?? 0) + 1);
        }
        if (lines.size === 0) return false;
        const cart = [...lines].map(([itemId, qty]) => ({ itemId, qty }));
        await asCashier();
        // A QR is made by the server: the counter is online for it.
        if (!counterOnline) {
          await counter.setOnline(true);
          counterOnline = true;
        }
        await settle(counter);
        const checkoutId = uuidv7();
        const opened = (await kasir('sales')('openCheckout', {
          checkoutId,
          customerId: null,
          lines: cart,
          discount: null,
          pakets: [],
        })) as { saleNumber: string; total: number };
        await settle(counter);
        const charge = await counter.call<{ id: string; status: string }>(
          'money.qris.createCharge',
          cashier,
          {
            id: uuidv7(),
            accountId: qrisId,
            document: { kind: 'sales.sale', id: checkoutId, label: opened.saleNumber },
            amount: opened.total,
          },
        );
        // The customer pays the QR (Xendit's test mode, which only an owner may ask for: from
        // their phone); the counter sees it paid and its payment syncs in.
        await openApproval(ownerPhone);
        await ownerPhone.call('money.qris.simulate', owner, charge.id);
        await until(
          async () =>
            (await counter.call<{ status: string }>('money.qris.charge', cashier, charge.id))
              .status,
          (status) => status === 'paid',
          'the QR to be paid',
        );
        await until(
          async () => {
            await settle(counter);
            return Number((await moneyOf({ kind: 'sales.sale', id: checkoutId }))?.['paid'] ?? 0);
          },
          (paid) => paid === opened.total,
          "the QR's payment to reach the counter",
        );
        const sold = (await kasir('sales')('recordSale', {
          customerId: null,
          lines: cart,
          checkoutId,
          payments: [],
        })) as { saleId: string; saleNumber: string; total: number };
        if (sold.total !== opened.total) {
          surprises.push(`QRIS sale total ${String(sold.total)} != ${String(opened.total)}`);
        }
        for (const [id, qty] of lines) {
          stock.set(id, stock.get(id)! - qty);
          gone(id, qty, sold.saleId);
        }
        inQris += opened.total;
        sales.push({
          id: sold.saleId,
          number: sold.saleNumber,
          account: qrisAccount,
          lines: cart,
          back: new Map(),
          cancelled: false,
          counted: false,
          customerId: null,
          bon: 0,
          paidBack: [],
        });
        note(`  ${sold.saleNumber} ${String(opened.total)} by QRIS`);
        return true;
      },
    },
    {
      name: 'busy hour',
      weight: 1,
      async run() {
        // A rush at the counter: many small cash sales back to back, online or not.
        await asCashier();
        let rung = 0;
        for (let n = rnd.int(10, 30); n > 0; n -= 1) {
          const item = rnd.pick(saleItems);
          if ((stock.get(item.id) ?? 0) < 1) continue;
          const sold = (await kasir('sales')('recordSale', {
            customerId: null,
            lines: [{ itemId: item.id, qty: 1 }],
            payments: [{ account: 'cash', amount: item.price, tendered: item.price }],
          })) as { saleId: string; saleNumber: string };
          stock.set(item.id, stock.get(item.id)! - 1);
          gone(item.id, 1, sold.saleId);
          cash += item.price;
          sales.push({
            id: sold.saleId,
            number: sold.saleNumber,
            account: 'cash',
            lines: [{ itemId: item.id, qty: 1 }],
            back: new Map(),
            cancelled: false,
            counted: false,
            customerId: null,
            bon: 0,
            paidBack: [],
          });
          rung += 1;
        }
        if (rung === 0) return false;
        note(`  ${String(rung)} quick sales${counterOnline ? '' : ' offline'}`);
        return true;
      },
    },
    {
      name: 'network',
      weight: 2,
      async run() {
        if (rnd.chance(0.5)) {
          benchOnline = !benchOnline;
          await bench.setOnline(benchOnline);
          note(`  bench ${benchOnline ? 'online' : 'offline'}`);
        } else if (counterAs === 'cashier') {
          counterOnline = !counterOnline;
          await counter.setOnline(counterOnline);
          note(`  counter ${counterOnline ? 'online' : 'offline'}`);
        } else return false;
        return true;
      },
    },
  ];

  /** A device left alone past the store's idle time locks; its person signs in again, as at a shop. */
  async function signBackIn(): Promise<void> {
    const people: [Device, string, string][] = [
      [depot, owner, lane.pin],
      [ownerPhone, owner, lane.pin],
      [bench, technician, TECH_PIN],
    ];
    if (counterAs === 'owner') people.push([counter, owner, lane.pin]);
    if (counterAs === 'cashier') people.push([counter, cashier, CASHIER_PIN]);
    for (const [device, userId, pin] of people) {
      if ((await device.state()).session?.active === undefined) await signIn(device, userId, pin);
    }
  }

  const total = steps.reduce((sum, step) => sum + step.weight, 0);
  for (let n = 0; n < STEPS; n += 1) {
    let roll = rnd.next() * total;
    const step = steps.find((one) => (roll -= one.weight) < 0) ?? steps[0]!;
    note(`${String(n)}. ${step.name}`);
    try {
      await signBackIn();
      if (!(await step.run())) log.pop();
    } catch (error) {
      surprises.push(`step ${String(n)} ${step.name}: ${String(error)}`);
      note(`  FAILED ${String(error)}`);
    }
  }

  // ── Closing: everything reaches the server, the owner pays the month ────────────────────────
  for (const [device, online] of [
    [counter, counterOnline],
    [bench, benchOnline],
  ] as const) {
    if (!online) await device.setOnline(true);
  }
  counterOnline = benchOnline = true;
  await settle(bench);
  await settle(counter);
  await settle(bench);
  await asOwner();
  const at = Date.now();
  if (rnd.chance(0.7)) {
    const statement = (await until(
      () =>
        read(counter, 'pay', 'payPerson', { userId: technician, at }).then(
          (rows) => rows[0],
          () => undefined,
        ),
      (row) => row !== undefined,
      "the owner's pay reads",
      10_000,
    ))!;
    // From the drawer only when it holds the month's pay; a bank account may run below zero.
    const source = rnd.chance(0.5) && cash >= 2_500_000 ? 'cash' : bank;
    const payout = (await ownerAt('pay')('payMonth', {
      userId: technician,
      month: new Date(at + 9 * 3_600_000).toISOString().slice(0, 7),
      salary: 1_500_000,
      deduction: kasbon > 0 ? Math.min(kasbon, 50_000) : 0,
      account: source,
      note: null,
      at,
    })) as { paid: number; deduction?: number };
    credit(source, -payout.paid);
    kasbon -= kasbon > 0 ? Math.min(kasbon, 50_000) : 0;
    note(
      `month paid ${String(payout.paid)} from ${source} ${JSON.stringify(statement['commission'])}`,
    );
  }
  await settle(counter);
  await settle(bench);
  await settle(depot);

  const why = `seed ${String(SEED)}\n${log.join('\n')}`;
  expect(surprises, why).toEqual([]);

  // ── Nothing was refused or set aside, but what the owner turned down after a role change ────
  for (const device of [counter, bench, depot, ownerPhone]) {
    const sync = (await device.state()).sync!;
    expect(
      {
        device: device.name,
        rejected: sync.rejected.filter((row) => !declined.has(row.opId)),
        quarantined: sync.quarantined,
      },
      why,
    ).toEqual({ device: device.name, rejected: [], quarantined: [] });
  }
  const db = running.server.db;
  const refused = await sql<{ id: string; op: string; code: string }>`
    SELECT id, type AS op, code, reason FROM refused_operations WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(
    refused.rows.filter((row) => !heldForOwner.has(row.id)),
    why,
  ).toEqual([]);
  // Every held change was decided: taken in, or turned down, as the owner chose.
  const undecided = await sql<{ id: string; status: string }>`
    SELECT id, status FROM held_operations
    WHERE tenant_id = ${lane.tenantId} AND status NOT IN ('accepted', 'declined')
  `.execute(db);
  expect(undecided.rows, why).toEqual([]);

  // ── The server's books: every record balances; the drawer, bank and stock are the walk's ────
  // Kas's lines and the owners' book's (payouts from a bank or the owner's own money).
  const lines = sql`(SELECT entry_id, account, debit, credit, tenant_id FROM money_lines
    UNION ALL SELECT entry_id, account, debit, credit, tenant_id FROM money_owner_lines)`;
  const unbalanced = await sql<{ entry: string; net: string }>`
    SELECT entry_id AS entry, sum(debit - credit)::text AS net FROM ${lines} l
    WHERE tenant_id = ${lane.tenantId} GROUP BY entry_id HAVING sum(debit - credit) <> 0
  `.execute(db);
  expect(unbalanced.rows, why).toEqual([]);
  const held = await sql<{ cash: string | null; bank: string | null; qris: string | null }>`
    SELECT sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash,
           sum(debit - credit) FILTER (WHERE account = ${bank})::text AS bank,
           sum(debit - credit) FILTER (WHERE account = ${qrisAccount})::text AS qris
    FROM ${lines} l WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(
    {
      cash: Number(held.rows[0]!.cash ?? 0),
      bank: Number(held.rows[0]!.bank ?? 0),
      qris: Number(held.rows[0]!.qris ?? 0),
    },
    why,
  ).toEqual({ cash, bank: inBank, qris: inQris });
  // As the stock reads it: the latest count of each store's shelf, then every movement after it.
  const shelfOf = async (storeId: string) =>
    Object.fromEntries(
      (
        await sql<{ itemId: string; qty: number }>`
    WITH m AS (SELECT * FROM inventory_movements
               WHERE tenant_id = ${lane.tenantId} AND store_id = ${storeId}),
    l AS (SELECT DISTINCT ON (item_id) item_id, counted, at, id FROM m
          WHERE kind = 'counted' AND place = 'stock' ORDER BY item_id, at DESC, id DESC)
    SELECT m.item_id, (coalesce(max(l.counted), 0) + coalesce(sum(CASE
      WHEN m.kind <> 'counted' AND (l.at IS NULL OR m.at > l.at OR (m.at = l.at AND m.id > l.id))
      THEN (CASE WHEN m.place = 'stock' THEN m.qty ELSE 0 END)
        - (CASE WHEN m.from_place = 'stock' THEN m.qty ELSE 0 END)
      ELSE 0 END), 0))::int AS qty
    FROM m LEFT JOIN l ON l.item_id = m.item_id GROUP BY m.item_id
  `.execute(db)
      ).rows.map((row) => [row.itemId, row.qty]),
    );
  expect(await shelfOf(lane.storeId), why).toEqual(Object.fromEntries(stock));
  expect(await shelfOf(gudangId), why).toEqual(Object.fromEntries(gudangStock));
  const inRusak = await sql<{ itemId: string; qty: number }>`
    SELECT item_id, sum(CASE WHEN place = 'rusak' THEN qty ELSE 0 END
      - CASE WHEN from_place = 'rusak' THEN qty ELSE 0 END)::int AS qty
    FROM inventory_movements WHERE tenant_id = ${lane.tenantId} GROUP BY item_id
  `.execute(db);
  expect(
    Object.fromEntries(
      inRusak.rows.filter((row) => row.qty !== 0).map((row) => [row.itemId, row.qty]),
    ),
    why,
  ).toEqual(Object.fromEntries([...rusak].filter(([, qty]) => qty !== 0)));

  // ── Both devices hold the same ──────────────────────────────────────────────────────────────
  await switchTo(bench, owner, lane.pin);
  await settle(bench);
  for (const device of [counter, bench]) {
    expect(
      {
        device: device.name,
        drawer: (await read(device, 'money', 'cashDrawer', {}))[0]?.['expected'],
      },
      why,
    ).toEqual({ device: device.name, drawer: cash });
    for (const item of items) {
      const row = (await read(device, 'inventory', 'getItem', { itemId: item.id }))[0] as Row;
      expect({ device: device.name, item: item.name, onHand: row['onHand'] }, why).toEqual({
        device: device.name,
        item: item.name,
        onHand: stock.get(item.id),
      });
    }
  }
  for (const [itemId, onHand] of gudangStock) {
    const row = (await read(depot, 'inventory', 'getItem', { itemId }))[0] as Row;
    expect({ device: depot.name, itemId, onHand: row['onHand'] }, why).toEqual({
      device: depot.name,
      itemId,
      onHand,
    });
  }
  for (const customerId of customers) {
    const terms = (await read(counter, 'sales', 'customerTerms', { customerIds: [customerId] }))[0];
    expect(terms?.['deposit'], why).toBe(titipanOf(customerId));
  }

  // ── Laporan: Neraca moves by exactly Laba rugi and what the owner put in and took out ───────
  const range = { from: startedDay, to: witDay() };
  // Read again when the device's requests-per-minute cap answered instead of the report.
  // Every store the owner reads, as one business, unless one store is named.
  const overview = async (id: string, storeId: string | null, open: 'journal' | null) =>
    (
      await until(
        async () => {
          const answer = await counter.call<{
            overview?: { tables: ReportTable[]; journal: JournalBook | null };
          }>('assistant.report', owner, id, range, storeId, open);
          if (answer.overview === undefined) await new Promise((done) => setTimeout(done, 2_000));
          return answer;
        },
        (answer) => answer.overview !== undefined,
        `the ${id} report`,
        90_000,
      )
    ).overview!;
  const report = async (id: string, storeId: string | null = null) =>
    (await overview(id, storeId, null)).tables;
  const rowsOf = (table: ReportTable | undefined) =>
    Object.fromEntries((table?.rows ?? []).map((row) => [row.key, row.cells[0]?.value ?? 0]));
  const profitTables = await report('profit');
  const profit = profitTables.find((table) => table.id === 'profit')!;
  const netProfit = profit.total?.cells[0]?.value ?? 0;
  expect(
    profitTables.find((table) => table.id === 'unpriced'),
    why,
  ).toBeUndefined();
  const balance = await report('balance');
  const equity = balance.find((table) => table.id === 'equity')!.total!.cells[0]!.value;
  const assets = rowsOf(balance.find((table) => table.id === 'assets'));
  const debts = rowsOf(balance.find((table) => table.id === 'debts'));
  const flowTable = (await report('cashflow'))[0]!;
  const flows = rowsOf(flowTable);
  const ownerFlows =
    (flows['flow.ownerIn'] ?? 0) + (flows['flow.ownerOut'] ?? 0) + (flows['flow.gudang'] ?? 0);
  // No Gudang keeps a drawer: what the store paid it went to the owner, as a draw. The business as
  // one counts it under the owner, so the amount is read from the store's own report.
  const toGudang = rowsOf((await report('cashflow', lane.storeId))[0])['flow.gudang'] ?? 0;
  const breakdown = JSON.stringify({ profit: rowsOf(profit), assets, debts, flows }, null, 1);
  // Neraca moves by exactly Laba rugi and the owner's money: for the business as one, and for the
  // store and the Gudang each on its own. All three are read before any is judged, so a gap shows
  // where it sits.
  const books: { who: string; equity: number; fromProfit: number; breakdown: string }[] = [
    {
      who: 'all',
      equity,
      fromProfit:
        netProfit +
        ownerFlows +
        (flows['flow.started'] ?? 0) +
        openingStock +
        gudangOpening +
        openingBooks,
      breakdown,
    },
  ];
  initI18n({ locale: 'id' });
  // Untuk akuntan meets on its own, with nothing left to explain.
  for (const storeId of [null, lane.storeId, gudangId]) {
    const { tables, journal } = await overview('accountant', storeId, 'journal');
    const trial = rowsOf(tables[0]);
    expect(trial['unexplained'], `${why} ${JSON.stringify(trial, null, 1)}`).toBeUndefined();
    expect(trial['transfers'], `${why} ${JSON.stringify(trial, null, 1)}`).toBeUndefined();
    // Its jurnal comes to the same, account by account.
    const closing = journal!.accounts.map((account) => account.opening);
    for (const entry of journal!.entries) {
      for (const [at, amount] of entry.lines) closing[at]! += amount;
    }
    const sums = (rows: readonly (readonly [string, number])[]) => {
      const all = new Map<string, number>();
      for (const [name, amount] of rows) all.set(name, (all.get(name) ?? 0) + amount);
      return Object.fromEntries([...all].filter(([, amount]) => amount !== 0).sort());
    };
    expect(sums(journal!.accounts.map(({ name }, at) => [name, closing[at]!])), why).toEqual(
      sums(
        tables[0]!.rows.map(({ key, label, cells }) => [
          JOURNAL_NET[key] === undefined ? label : t(JOURNAL_NET[key]),
          (cells[0]?.value ?? 0) - (cells[1]?.value ?? 0),
        ]),
      ),
    );
  }
  // Each on its own: the store's Neraca moves by its own Laba rugi and owner's money; the Gudang's
  // by its harga kirim margins and losses, less what it was paid (the owner's).
  for (const [who, storeId, opening, fromOwner] of [
    ['store', lane.storeId, openingStock + openingBooks, null],
    ['gudang', gudangId, gudangOpening, toGudang],
  ] as const) {
    const own = await report('balance', storeId);
    const ownEquity = own.find((table) => table.id === 'equity')!.total!.cells[0]!.value;
    const ownProfitTable = (await report('profit', storeId)).find((table) => table.id === 'profit');
    const ownProfit = ownProfitTable?.total?.cells[0]?.value ?? 0;
    const ownFlows = rowsOf((await report('cashflow', storeId))[0]);
    const moved =
      fromOwner ??
      (ownFlows['flow.ownerIn'] ?? 0) +
        (ownFlows['flow.ownerOut'] ?? 0) +
        (ownFlows['flow.started'] ?? 0);
    books.push({
      who,
      equity: ownEquity,
      fromProfit: ownProfit + moved + opening,
      breakdown: JSON.stringify(
        {
          assets: rowsOf(own.find((table) => table.id === 'assets')),
          debts: rowsOf(own.find((table) => table.id === 'debts')),
          profit: rowsOf(ownProfitTable),
          ownFlows,
        },
        null,
        1,
      ),
    });
  }
  if (trace !== undefined) {
    // Each book's breakdown and every part's cost fold, to diff two lengths of one walk.
    appendFileSync(
      trace,
      `${books.map((b) => `${b.who} ${b.equity} ${b.fromProfit}: ${b.breakdown}`).join('\n')}\n`,
    );
    const names = await sql<{ id: string; name: string }>`
      SELECT id, name FROM inventory_items WHERE tenant_id = ${lane.tenantId}`.execute(db);
    const itemIds = names.rows.map((row) => row.id);
    for (const storeId of [lane.storeId, gudangId]) {
      const folds = await costedItems(db as never, { tenantId: lane.tenantId, storeId }, itemIds);
      for (const [itemId, { rows, fold }] of folds) {
        const name = names.rows.find((row) => row.id === itemId)?.name;
        const lines = [...rows]
          .sort((x, y) => x.at - y.at || (x.id < y.id ? -1 : 1))
          .map(
            (m) =>
              `   ${m.kind} ${m.qty} ${m.place} ${m.useKind} cost=${m.unitCost} moved=${fold.moved.get(m.id)} repriced=${fold.repriced.get(m.id) ?? 0} worth=${fold.worth.get(m.id)}`,
          );
        appendFileSync(
          trace,
          `ITEM ${storeId === gudangId ? 'Gudang' : 'Toko'} ${name} worth=${fold.value} average=${fold.average}\n${lines.join('\n')}\n`,
        );
      }
    }
  }
  const off = books.filter((book) => book.equity !== book.fromProfit);
  expect(
    off.map(({ who, equity: at, fromProfit }) => ({ who, equity: at, fromProfit })),
    `${why}\n${books.map((book) => `${book.who}: ${book.breakdown}`).join('\n')}`,
  ).toEqual([]);
  // As one business, the store and its Gudang owe each other nothing.
  expect({ owed: assets['asset.gudang'] ?? 0, owes: debts['debt.gudang'] ?? 0 }, breakdown).toEqual(
    {
      owed: 0,
      owes: 0,
    },
  );
  // Arus kas ends at the money Neraca holds, and that is the drawer and the bank.
  expect(flowTable.total?.cells[0]?.value, breakdown).toBe(assets['asset.money']);
  expect(assets['asset.money'], breakdown).toBe(cash + inBank + inQris);
  // What customers still owe on bon, and what they left with the store.
  let bonLeft = 0;
  for (const sale of sales) {
    bonLeft += Math.max(0, Number((await moneyOf({ kind: 'sales.sale', id: sale.id }))['balance']));
  }
  for (const old of oldBons) {
    const money = await moneyOf({ kind: 'sales.opening_bon', id: old.id });
    bonLeft += Math.max(0, Number(money['balance']));
  }
  expect(assets['asset.receivable'] ?? 0, breakdown).toBe(bonLeft);
  const supplierBook = (await read(counter, 'purchasing', 'supplierCredit', { supplierId }))[0]!;
  // Titip jual: every piece gone at the harga setor of its day, less what was paid; never an
  // asset of the store's, and owed in Neraca beside the bills (paid ahead, it is the supplier's
  // to give back).
  const titip = (
    await read(counter, 'purchasing', 'supplierConsignment', {
      supplierId: titipSupplierId,
      since: 'start',
    })
  )[0] as unknown as {
    items: { itemId: string; onHand: number; rusak: number }[];
    money: { total: number; paid: number; owed: number; ahead: number };
  };
  expect({ total: titip.money.total, paid: titip.money.paid }, why).toEqual({
    total: titipTotal,
    paid: titipPaid,
  });
  expect(Object.fromEntries(titip.items.map((one) => [one.itemId, one.onHand])), why).toEqual(
    Object.fromEntries(titipItems.map((item) => [item.id, stock.get(item.id)])),
  );
  // Titip jual stands beside the bills: paid ahead, it waits for the next pieces to go.
  expect({ owed: titip.money.owed, ahead: titip.money.ahead }, why).toEqual({
    owed: Math.max(0, titipTotal - titipPaid),
    ahead: Math.max(0, titipPaid - titipTotal),
  });
  expect(debts['debt.suppliers'] ?? 0, breakdown).toBe(
    Number(supplierBook['owed']) + titip.money.owed,
  );
  expect(assets['asset.advances'] ?? 0, breakdown).toBe(kasbon);
  expect(debts['debt.loans'] ?? 0, breakdown).toBe(loans.reduce((sum, one) => sum + one.left, 0));
}, 900_000);
