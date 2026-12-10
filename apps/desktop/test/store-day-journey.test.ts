// @vitest-environment node
// One whole store day across the modules, as the shop runs it: the counter PC (Kasir) and the
// technician's phone are the real offline core over a real server, and every step is a module
// command the screens run. The drawer opens with a float; a phone comes in with a DP; the
// technician repairs it offline and takes the last LCD; the owner orders more, the counter receives
// them without a price, the owner records the bill and pays the supplier from the drawer; the
// customer pays the rest and takes the phone; a store cost goes out with its receipt; the counter
// counts the drawer blind; at month end the owner pays the technician's commission. Then Kas,
// Servisan, Stok, Pembelian and Gaji must tell the same story on both devices and on the server.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  approve,
  expectNothingRefused,
  JourneyRig,
  OWNER_APPROVAL,
  photo,
  read,
  settle,
  signature,
  signIn,
  switchTo,
  until,
  type Row,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const CASHIER_PIN = '135790';
const TECH_PIN = '246813';

const FLOAT = 1_000_000;
const PRICE = 750_000;
const DP = 200_000;
/** What the last LCD on the shelf cost (Modal awal). */
const OLD_LCD_COST = 400_000;
/** What the supplier's nota says each new LCD cost. */
const NEW_LCD_COST = 450_000;
const SUPPLIER_BILL = 2 * NEW_LCD_COST;
const STORE_COST = 50_000;
const COMMISSION_PERCENT = 10;
/** The store's rule: a percentage of what the customer paid less what the parts cost. */
const COMMISSION = Math.floor(((PRICE - OLD_LCD_COST) * COMMISSION_PERCENT) / 100);
/** What should be in the drawer at closing, before the month's pay. */
const AT_CLOSING = FLOAT + DP + (PRICE - DP) - SUPPLIER_BILL - STORE_COST;

/** The month as payMonth names it, `2026-12`. */
function monthOf(at: number): string {
  return new Date(at).toISOString().slice(0, 7);
}

test('a whole store day: every module agrees on both devices and the server', async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;

  // ── Setting up: the owner registers the counter PC, adds a cashier and a technician ────────
  const counter = await rig.openDevice('PC Kasir');
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  const staff = await counter.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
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

  // The owner sets the store's commission, and puts the one LCD on the shelf at its cost.
  expect(await approve(counter)).toBe('opened');
  const ownerAt = (module: string) => act(counter, module);
  await ownerAt('pay')('setStoreCommission', { commissionPercent: COMMISSION_PERCENT });
  const { itemId: lcd } = (await ownerAt('inventory')('addItem', {
    name: 'LCD Samsung A14',
    code: null,
    fits: [],
  })) as { itemId: string };
  await ownerAt('inventory')('countStock', { counts: [{ itemId: lcd, counted: 1 }], note: null });
  // The owner is still signed in on the PC, which now holds only what its staff may read: the
  // owner's own reads beyond that (buy prices, pay, bills) come down for them on the session their
  // online staff calls opened, without signing in again.
  await until(
    () =>
      read(counter, 'inventory', 'itemCost', { itemId: lcd }).then(
        () => 'readable',
        (error: unknown) => String(error),
      ),
    (outcome) => outcome === 'readable',
    "the owner's buy prices to open on the counter PC once it has staff",
    10_000,
  );
  await ownerAt('inventory')('setOpeningCost', { itemId: lcd, unitCost: OLD_LCD_COST });
  await settle(counter);

  const bench = await rig.openDevice('HP Teknisi');
  await until(
    async () => (await bench.state()).session?.users ?? [],
    (users) => users.some((user) => user.id === technician),
    'the technician to reach the bench phone',
  );
  await settle(bench);
  await signIn(bench, technician, TECH_PIN);

  // ── 1. Opening: the cashier puts the float in the drawer ─────────────────────────────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  const kasir = (module: string) => act(counter, module);
  await kasir('money')('moveCash', {
    kind: 'float',
    amount: FLOAT,
    reason: 'Modal',
    account: null,
  });

  // ── 2. A phone comes in at the counter with a cash DP ────────────────────────────────────────
  const photos = [];
  for (const slot of ['front', 'back', 'left', 'right', 'top', 'bottom']) {
    photos.push({ slot, label: null, ref: await photo(counter) });
  }
  const { ticketId } = (await kasir('repair')('openTicket', {
    customer: { name: 'Yakobus Mandowen', phone: '0813-4455-6677' },
    device: { brand: 'Samsung', model: 'Galaxy A14', color: 'Hitam', imei: '' },
    complaint: 'Layar pecah',
    checklist: [],
    peripherals: [],
    quoteLines: [
      { kind: 'part', description: 'LCD A14', amount: 650_000 },
      { kind: 'labour', description: 'Pasang LCD', amount: 100_000 },
    ],
    repairTypes: ['screen'],
    grades: { screen: 'original' },
    photos,
    downPayment: DP,
  })) as { ticketId: string };
  await settle(counter);

  // ── 3. The technician repairs it with no signal and takes the last LCD ───────────────────────
  await settle(bench);
  const tech = (module: string) => act(bench, module);
  const { ticketNumber } = (await read(bench, 'repair', 'getTicket', { ticketId }))[0] as {
    ticketNumber: string;
  };
  await bench.setOnline(false);
  await tech('repair')('claimTicket', { ticketId });
  await tech('repair')('startWork', { ticketId, beforePhotos: [await photo(bench)] });
  await tech('inventory')('takePart', {
    itemId: lcd,
    qty: 1,
    use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber },
  });
  expect((await read(bench, 'inventory', 'getItem', { itemId: lcd }))[0]).toMatchObject({
    onHand: 0,
  });
  await tech('repair')('markRepaired', { ticketId, afterPhotos: [await photo(bench)] });

  // ── 4. Meanwhile the LCDs ran out: the owner orders two, the cashier receives them ───────────
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  const { supplierId } = (await ownerAt('purchasing')('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  })) as { supplierId: string };
  const { orderId } = (await ownerAt('purchasing')('draftOrder', {
    supplierId,
    note: null,
    lines: [{ itemId: lcd, qty: 2 }],
    place: true,
  })) as { orderId: string };
  await settle(counter);

  // The box arrives with no nota: the cashier counts it in without a price.
  await switchTo(counter, cashier, CASHIER_PIN);
  await kasir('purchasing')('receiveOrder', {
    orderId,
    lines: [{ itemId: lcd, qty: 2, unitCost: null }],
    note: null,
  });
  await settle(counter);

  // The nota comes: the owner records the bill, which prices the delivery, and pays from the drawer.
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  const today = Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  );
  const { billId } = (await ownerAt('purchasing')('recordBill', {
    supplierId,
    orderId,
    supplierRef: 'SJ-0912',
    billedOn: today,
    dueOn: null,
    lines: [{ itemId: lcd, qty: 2, unitPrice: NEW_LCD_COST }],
  })) as { billId: string };
  await ownerAt('purchasing')('paySupplier', {
    supplierId,
    billId,
    amount: SUPPLIER_BILL,
    source: 'cash',
  });
  await settle(counter);

  // The technician's phone gets a signal again and sends the repair and the part taken.
  await bench.setOnline(true);
  await settle(bench);
  await settle(counter);

  // ── 5. The customer pays the rest in cash and takes the phone ────────────────────────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  await kasir('repair')('returnDevice', {
    ticketId,
    handoverPhoto: await photo(counter),
    signature: await signature(counter),
    payments: [{ account: 'cash', amount: PRICE - DP, tendered: PRICE - DP }],
    checklist: [
      { kind: 'check', item: 'customerTried', label: null, done: true },
      { kind: 'check', item: 'repairWorks', label: null, done: true },
    ],
  });

  // ── 6. A store cost goes out of the drawer with its receipt ──────────────────────────────────
  await kasir('money')('moveCash', {
    kind: 'expense',
    amount: STORE_COST,
    reason: 'Beli lakban dan tisu',
    account: null,
    receipt: await photo(counter),
  });

  // ── 7. Closing: the cashier counts the drawer blind and finds what should be there ───────────
  await kasir('money')('countCash', { counted: AT_CLOSING, note: '' });
  await settle(counter);

  // ── 8. Month end: the owner pays the technician's commission from the drawer ─────────────────
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  const at = Date.now();
  // As at setup, the owner's pay reads come down on the session the approval opened.
  const statement = (await until(
    () =>
      read(counter, 'pay', 'payPerson', { userId: technician, at }).then(
        (rows) => rows[0],
        () => undefined,
      ),
    (row) => row !== undefined,
    "the owner's pay reads to open on the counter PC",
    10_000,
  ))!;
  expect(statement['commission']).toMatchObject({ owed: COMMISSION, pending: 0 });
  const payout = await ownerAt('pay')('payMonth', {
    userId: technician,
    month: monthOf(at),
    salary: 0,
    deduction: 0,
    account: 'cash',
    note: null,
    at,
  });
  expect(payout).toMatchObject({ commission: COMMISSION, paid: COMMISSION });
  await settle(counter);
  await settle(bench);
  for (const device of [counter, bench]) await expectNothingRefused(device);

  // ── Every module tells the same story, on each device, read as the owner ─────────────────────
  await switchTo(bench, owner, lane.pin);
  await settle(bench);
  const views: Record<string, Row | string | undefined>[] = [];
  for (const device of [counter, bench]) {
    views.push({
      device: device.name,
      drawer: (await read(device, 'money', 'cashDrawer', {}))[0],
      ticket: (await read(device, 'repair', 'getTicket', { ticketId }))[0],
      ticketMoney: (
        await read(device, 'money', 'documentMoney', { kind: 'repair.ticket', id: ticketId })
      )[0],
      stock: (await read(device, 'inventory', 'getItem', { itemId: lcd }))[0],
      cost: (await read(device, 'inventory', 'itemCost', { itemId: lcd }))[0],
      supplier: (await read(device, 'purchasing', 'supplierCredit', { supplierId }))[0],
      pay: (await read(device, 'pay', 'payPerson', { userId: technician, at: Date.now() }))[0],
    });
  }
  const pc = views[0] as Record<'device', string> &
    Record<'drawer' | 'ticket' | 'ticketMoney' | 'stock' | 'cost' | 'supplier' | 'pay', Row>;

  // Kas: float + DP + rest − supplier − store cost − commission.
  expect(pc.drawer).toMatchObject({ expected: AT_CLOSING - COMMISSION });
  // Servisan: handed over, repaired, nothing owed.
  expect(pc.ticket).toMatchObject({ location: 'returned', outcome: 'repaired', quoteTotal: PRICE });
  expect(pc.ticketMoney).toMatchObject({ charged: PRICE, paid: PRICE, balance: 0 });
  // Stok: the last LCD went into the phone, the two new ones are on the shelf at the nota's price.
  expect(pc.stock).toMatchObject({ onHand: 2 });
  expect(pc.cost).toMatchObject({ average: NEW_LCD_COST, unpriced: 0 });
  // Pembelian: the supplier is paid in full.
  expect(pc.supplier).toEqual({ credit: 0, owed: 0 });
  // Gaji: the commission was earned by the store's rule and paid, nothing more is owed.
  expect(pc.pay['commission']).toMatchObject({ owed: 0, paid: COMMISSION });
  expect(pc.pay['payouts']).toEqual([
    expect.objectContaining({ salary: 0, commission: COMMISSION, paid: COMMISSION }),
  ]);

  // The technician's phone holds the same records.
  expect({ ...views[1], device: pc.device }).toEqual(pc);

  // ── The server holds the same: its books balance and its records match ──────────────────────
  const db = running.server.db;
  const refused = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM refused_operations WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(refused.rows[0]!.n).toBe(0);
  const books = await sql<{ net: string; cash: string }>`
    SELECT sum(debit - credit)::text AS net,
           sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(books.rows[0]).toEqual({ net: '0', cash: String(AT_CLOSING - COMMISSION) });
  const stock = await sql<{ onHand: number }>`
    SELECT sum(qty)::int AS on_hand FROM inventory_movements
    WHERE tenant_id = ${lane.tenantId} AND item_id = ${lcd} AND place = 'stock'
  `.execute(db);
  expect(stock.rows[0]!.onHand).toBe(2);
  const ticketRow = await sql<{ location: string }>`
    SELECT location FROM repair_tickets WHERE id = ${ticketId}
  `.execute(db);
  expect(ticketRow.rows[0]).toEqual({ location: 'returned' });
  const payouts = await sql<{ commission: string; paid: string }>`
    SELECT commission::text, paid::text FROM pay_payouts WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(payouts.rows).toEqual([{ commission: String(COMMISSION), paid: String(COMMISSION) }]);
}, 300_000);
