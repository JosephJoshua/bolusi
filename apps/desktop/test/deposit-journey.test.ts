// @vitest-environment node
// A regular leaves money with the store ("Titipan uang") and spends it over the day: the counter PC
// is the real offline core over a real server, and every step is a module command the screens run.
// The Kasir takes the money in cash, sells to the regular from it, and the store refuses to spend
// more than is left, to spend it on someone else's sale, or to take money from a customer it
// cannot reach. The owner gives part of it back and cannot cancel a deposit already spent. The
// drawer, the customer's page and the server's books must tell the same story.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  approve,
  type Device,
  expectNothingRefused,
  JourneyRig,
  OWNER_APPROVAL,
  read,
  settle,
  signIn,
  switchTo,
  waitForPeople,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const CASHIER_PIN = '135790';
const FLOAT = 300_000;
const GLASS_PRICE = 25_000;
const GLASSES = 20;
/** What the regular leaves with the store in the morning. */
const LEFT = 200_000;
/** Three glasses, paid from the deposit. */
const SALE_FROM_DEPOSIT = 3 * GLASS_PRICE;
/** What the owner gives back at the regular's request. */
const GIVEN_BACK = 25_000;
/** One glass brought back: its price goes back to the deposit that paid it. */
const RETURNED = GLASS_PRICE;
const DEPOSIT_AT_CLOSING = LEFT - SALE_FROM_DEPOSIT - GIVEN_BACK + RETURNED;
const AT_CLOSING = FLOAT + LEFT - GIVEN_BACK + GLASS_PRICE;

test('a deposit taken in cash pays a sale, never more than is left, and goes back in part', async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;

  // ── Setting up: the owner registers the counter PC, adds a cashier, the glass and two customers ─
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
  await counter.call('session.resetPin', owner, cashier, CASHIER_PIN);
  await settle(counter);

  expect(await approve(counter)).toBe('opened');
  const ownerAt = (module: string) => act(counter, module);
  const { itemId: glass } = (await ownerAt('inventory')('addItem', {
    name: 'Tempered glass 9D Samsung A15',
    code: null,
    fits: [],
  })) as { itemId: string };
  await ownerAt('inventory')('countStock', {
    counts: [{ itemId: glass, counted: GLASSES }],
    note: null,
  });
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await ownerAt('sales')('setPrices', {
    itemId: glass,
    prices: [{ categoryId: umum['id'], price: GLASS_PRICE }],
  });
  const { customerId } = (await ownerAt('sales')('addSaleCustomer', {
    name: 'Yakobus Mandowen',
    phone: '0813-4455-6677',
  })) as { customerId: string };
  const { customerId: other } = (await ownerAt('sales')('addSaleCustomer', {
    name: 'Ruth Wanma',
    phone: '0812-9988-7766',
  })) as { customerId: string };
  const { customerId: unreachable } = (await ownerAt('sales')('addSaleCustomer', {
    name: 'Pak Daud',
    phone: null,
  })) as { customerId: string };
  await settle(counter);

  // ── 1. Opening: the cashier puts the float in the drawer ─────────────────────────────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  const kasir = (module: string) => act(counter, module);
  await kasir('money')('moveCash', {
    kind: 'float',
    amount: FLOAT,
    reason: 'Modal',
    account: null,
  });

  // ── 2. The regular leaves money with the store, in cash ──────────────────────────────────────
  const deposit = (id: string) => ({ kind: 'customer_deposit', id, label: 'Titipan' });
  await kasir('money')('receivePayments', {
    document: deposit(customerId),
    payments: [{ account: 'cash', amount: LEFT, tendered: LEFT }],
  });
  // Nobody leaves money without a number the store can reach them on.
  await expect(
    kasir('money')('receivePayments', {
      document: deposit(unreachable),
      payments: [{ account: 'cash', amount: 50_000, tendered: 50_000 }],
    }),
  ).rejects.toThrow();
  const terms = async (id: string) =>
    (await read(counter, 'sales', 'customerTerms', { customerIds: [id] }))[0]!;
  expect(await terms(customerId)).toMatchObject({ deposit: LEFT });

  // ── 3. The regular buys three glasses, paid from the deposit ─────────────────────────────────
  const fromDeposit = (amount: number, of: string) => ({
    account: 'customer_deposits',
    amount,
    depositOf: of,
  });
  const sold = (await kasir('sales')('recordSale', {
    customerId,
    lines: [{ itemId: glass, qty: 3 }],
    payments: [fromDeposit(SALE_FROM_DEPOSIT, customerId)],
  })) as { saleId: string; saleNumber: string; total: number };
  expect(sold.total).toBe(SALE_FROM_DEPOSIT);
  expect(await terms(customerId)).toMatchObject({ deposit: LEFT - SALE_FROM_DEPOSIT });

  // More than is left, someone else's deposit, or a sale to nobody named: all refused.
  await expect(
    kasir('sales')('recordSale', {
      customerId,
      lines: [{ itemId: glass, qty: 6 }],
      payments: [fromDeposit(6 * GLASS_PRICE, customerId)],
    }),
  ).rejects.toThrow();
  await expect(
    kasir('sales')('recordSale', {
      customerId: other,
      lines: [{ itemId: glass, qty: 1 }],
      payments: [fromDeposit(GLASS_PRICE, customerId)],
    }),
  ).rejects.toThrow();
  await expect(
    kasir('sales')('recordSale', {
      customerId: null,
      lines: [{ itemId: glass, qty: 1 }],
      payments: [fromDeposit(GLASS_PRICE, customerId)],
    }),
  ).rejects.toThrow();
  await settle(counter);

  // ── 4. The owner gives part back in cash, and cannot cancel money already spent ──────────────
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  await expect(
    ownerAt('money')('refund', {
      document: deposit(customerId),
      account: 'cash',
      amount: LEFT,
      reason: 'Diambil pelanggan',
      reference: null,
    }),
  ).rejects.toThrow();
  await ownerAt('money')('refund', {
    document: deposit(customerId),
    account: 'cash',
    amount: GIVEN_BACK,
    reason: 'Diambil pelanggan',
    reference: null,
  });
  const taken = (
    (
      await read(counter, 'money', 'documentMoney', { kind: 'customer_deposit', id: customerId })
    )[0]!['entries'] as {
      id: string;
      kind: string;
    }[]
  ).find((entry) => entry.kind === 'payment_received')!;
  await expect(
    ownerAt('money')('voidPayment', { entryId: taken.id, reason: 'Salah catat' }),
  ).rejects.toThrow();

  // ── 5. A glass comes back: its price goes back to the deposit that paid, not out of the drawer ─
  await ownerAt('sales')('returnSale', {
    saleId: sold.saleId,
    reason: 'Tidak cocok',
    lines: [{ itemId: glass, qty: 1, damaged: false }],
  });
  await ownerAt('money')('refund', {
    document: { kind: 'sales.sale', id: sold.saleId, label: sold.saleNumber },
    account: 'customer_deposits',
    amount: RETURNED,
    reason: 'Retur barang',
    reference: null,
  });
  // A sale paid in cash has no deposit to give back to.
  const { saleId: cashSale, saleNumber: cashNumber } = (await ownerAt('sales')('recordSale', {
    customerId,
    lines: [{ itemId: glass, qty: 1 }],
    payments: [{ account: 'cash', amount: GLASS_PRICE, tendered: GLASS_PRICE }],
  })) as { saleId: string; saleNumber: string };
  await expect(
    ownerAt('money')('refund', {
      document: { kind: 'sales.sale', id: cashSale, label: cashNumber },
      account: 'customer_deposits',
      amount: GLASS_PRICE,
      reason: 'Salah',
      reference: null,
    }),
  ).rejects.toThrow();
  await settle(counter);

  // ── 6. Closing: the drawer holds the float, the deposit, less what went back ─────────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  expect((await read(counter, 'money', 'cashDrawer', {}))[0]).toMatchObject({
    expected: AT_CLOSING,
  });
  await kasir('money')('countCash', { counted: AT_CLOSING, note: '' });
  await settle(counter);
  await expectNothingRefused(counter);

  // ── Every module tells the same story ────────────────────────────────────────────────────────
  expect(await terms(customerId)).toMatchObject({ deposit: DEPOSIT_AT_CLOSING });
  expect(await terms(other)).toMatchObject({ deposit: 0 });
  // Uang saat ini names what the store holds for customers inside its money.
  expect(await read(counter, 'money', 'depositsHeld', {})).toEqual([
    { total: DEPOSIT_AT_CLOSING, customers: 1 },
  ]);
  expect(
    (await read(counter, 'money', 'documentMoney', { kind: 'sales.sale', id: sold.saleId }))[0],
  ).toMatchObject({ charged: SALE_FROM_DEPOSIT, reduced: RETURNED, balance: 0 });
  expect((await read(counter, 'sales', 'sale', { saleId: sold.saleId }))[0]).toMatchObject({
    settledAt: expect.any(Number),
  });
  // Kas owes nobody and nobody owes Kas: a deposit is not money "Lebih bayar".
  expect(await read(counter, 'money', 'openBalances', {})).toEqual([]);

  // ── The server's books balance, its cash the drawer's and the deposit what is left ───────────
  const db = running.server.db;
  const books = await sql<{ net: string; cash: string; deposit: string }>`
    SELECT sum(debit - credit)::text AS net,
           sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash,
           sum(credit - debit) FILTER (
             WHERE account = 'receivable' AND document_kind = 'customer_deposit'
           )::text AS deposit
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(books.rows[0]).toEqual({
    net: '0',
    cash: String(AT_CLOSING),
    deposit: String(DEPOSIT_AT_CLOSING),
  });
}, 300_000);

// Two counters of one store spend the same deposit while one is offline: both sales stand (their
// goods have gone), the customer owes what the deposit was short, and Kas and Perlu dicek say so.
test('a deposit spent twice offline keeps both sales and leaves the customer owing the rest', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const CHARGER = 85_000;
  const TAKEN = 100_000;
  const SHORT = 2 * CHARGER - TAKEN;

  const front = await rig.openDevice('PC Depan');
  await signIn(front, owner, lane.pin);
  await settle(front);
  await front.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  expect(await approve(front)).toBe('opened');
  const at = (device: Device, module: string) => act(device, module);
  const { itemId: charger } = (await at(front, 'inventory')('addItem', {
    name: 'Charger Robot 10W',
    code: null,
    fits: [],
  })) as { itemId: string };
  await at(front, 'inventory')('countStock', {
    counts: [{ itemId: charger, counted: 5 }],
    note: null,
  });
  const categories = await read(front, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await at(front, 'sales')('setPrices', {
    itemId: charger,
    prices: [{ categoryId: umum['id'], price: CHARGER }],
  });
  const { customerId } = (await at(front, 'sales')('addSaleCustomer', {
    name: 'Yohanis Wenda',
    phone: '0812-4455-6677',
  })) as { customerId: string };
  await at(front, 'money')('receivePayments', {
    document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
    payments: [{ account: 'cash', amount: TAKEN, tendered: TAKEN }],
  });
  await settle(front);

  const back = await rig.openDevice('PC Belakang');
  await waitForPeople(back);
  await settle(back);
  await signIn(back, owner, lane.pin);
  await settle(back);

  const sale = (device: Device) =>
    at(device, 'sales')('recordSale', {
      customerId,
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'customer_deposits', amount: CHARGER, depositOf: customerId }],
    }) as Promise<{ saleId: string }>;

  // The front counter loses the internet and sells from the deposit it last saw.
  await front.setOnline(false);
  const offline = await sale(front);
  // Meanwhile the back counter, online, sells the same customer the same from the same deposit.
  await sale(back);
  await settle(back);
  await front.setOnline(true);
  await settle(front);
  await settle(back);

  // Both sales stand on both counters; nothing was refused.
  await expectNothingRefused(front);
  await expectNothingRefused(back);
  for (const device of [front, back]) {
    expect((await read(device, 'sales', 'sale', { saleId: offline.saleId }))[0]).toMatchObject({
      settledAt: expect.any(Number),
    });
    // The deposit is gone, and the customer owes what it was short.
    expect(
      (await read(device, 'sales', 'customerTerms', { customerIds: [customerId] }))[0],
    ).toMatchObject({ deposit: 0, bonOwed: SHORT });
    expect(await read(device, 'money', 'openBalances', {})).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          documentKind: 'customer_deposit',
          documentId: customerId,
          balance: SHORT,
        }),
      ]),
    );
    expect(await read(device, 'sales', 'bonOverLimit', {})).toEqual(
      expect.arrayContaining([expect.objectContaining({ customerId, bonOwed: SHORT })]),
    );
  }

  // A phone that never synced cannot spend money it never had, and the shortfall is paid in Kas.
  await expect(sale(back)).rejects.toThrow();
  await at(front, 'money')('receivePayments', {
    document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
    payments: [{ account: 'cash', amount: SHORT, tendered: SHORT }],
  });
  await settle(front);
  expect(
    (await read(front, 'sales', 'customerTerms', { customerIds: [customerId] }))[0],
  ).toMatchObject({ deposit: 0, bonOwed: 0 });
  expect(
    (await read(front, 'money', 'openBalances', {})).filter(
      (row) => row['documentKind'] === 'customer_deposit',
    ),
  ).toEqual([]);
}, 300_000);

test('a deposit given back on one PC while another spends it keeps both and the customer owes the rest', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const CHARGER = 85_000;
  const TAKEN = 100_000;

  const front = await rig.openDevice('PC Depan 2');
  await waitForPeople(front);
  await settle(front);
  await signIn(front, owner, lane.pin);
  await settle(front);
  expect(await approve(front)).toBe('opened');
  const at = (device: Device, module: string) => act(device, module);
  const { itemId: charger } = (await at(front, 'inventory')('addItem', {
    name: 'Charger Robot 20W',
    code: null,
    fits: [],
  })) as { itemId: string };
  await at(front, 'inventory')('countStock', {
    counts: [{ itemId: charger, counted: 5 }],
    note: null,
  });
  const categories = await read(front, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await at(front, 'sales')('setPrices', {
    itemId: charger,
    prices: [{ categoryId: umum['id'], price: CHARGER }],
  });
  const { customerId } = (await at(front, 'sales')('addSaleCustomer', {
    name: 'Marthen Kafiar',
    phone: '0812-7788-9900',
  })) as { customerId: string };
  const deposit = { kind: 'customer_deposit', id: customerId, label: 'Titipan' };
  await at(front, 'money')('receivePayments', {
    document: deposit,
    payments: [{ account: 'cash', amount: TAKEN, tendered: TAKEN }],
  });
  await settle(front);

  const back = await rig.openDevice('PC Belakang 2');
  await waitForPeople(back);
  await settle(back);
  await signIn(back, owner, lane.pin);
  await settle(back);
  expect(await approve(back)).toBe('opened');

  // The front counter loses the internet and hands the whole deposit back in cash...
  await front.setOnline(false);
  await at(front, 'money')('refund', {
    document: deposit,
    account: 'cash',
    amount: TAKEN,
    reason: 'Diambil pelanggan',
    reference: null,
  });
  // ...while the back counter, online, sells the customer a charger from the same deposit.
  await at(back, 'sales')('recordSale', {
    customerId,
    lines: [{ itemId: charger, qty: 1 }],
    payments: [{ account: 'customer_deposits', amount: CHARGER, depositOf: customerId }],
  });
  await settle(back);
  await front.setOnline(true);
  await settle(front);
  await settle(back);

  // The cash went out and the charger went home: both stand, and the customer owes the charger.
  await expectNothingRefused(front);
  await expectNothingRefused(back);
  for (const device of [front, back]) {
    expect(
      (await read(device, 'sales', 'customerTerms', { customerIds: [customerId] }))[0],
    ).toMatchObject({ deposit: 0, bonOwed: CHARGER });
  }
}, 300_000);

test('a sale paid from a deposit offline stands when the deposit was cancelled or parted elsewhere', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const CHARGER = 85_000;
  const TAKEN = 100_000;

  const front = await rig.openDevice('PC Depan 3');
  await waitForPeople(front);
  await settle(front);
  await signIn(front, owner, lane.pin);
  await settle(front);
  expect(await approve(front)).toBe('opened');
  const at = (device: Device, module: string) => act(device, module);
  const { itemId: charger } = (await at(front, 'inventory')('addItem', {
    name: 'Charger Robot 33W',
    code: null,
    fits: [],
  })) as { itemId: string };
  await at(front, 'inventory')('countStock', {
    counts: [{ itemId: charger, counted: 5 }],
    note: null,
  });
  const categories = await read(front, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await at(front, 'sales')('setPrices', {
    itemId: charger,
    prices: [{ categoryId: umum['id'], price: CHARGER }],
  });
  const add = async (name: string, phone: string) =>
    (
      (await at(front, 'sales')('addSaleCustomer', { name, phone })) as {
        customerId: string;
      }
    ).customerId;
  const mistyped = await add('Yance Rumbiak', '0812-1010-2020');
  const kept = await add('Dorkas Yoku', '0812-3030-4040');
  const twice = await add('Ibu Dorkas', '0812-5050-6060');
  const leave = (customerId: string) =>
    at(front, 'money')('receivePayments', {
      document: { kind: 'customer_deposit', id: customerId, label: 'Titipan' },
      payments: [{ account: 'cash', amount: TAKEN, tendered: TAKEN }],
    });
  await leave(mistyped);
  await leave(twice);
  await at(front, 'repair')('joinCustomers', { customerId: twice, into: kept });
  await settle(front);

  const back = await rig.openDevice('PC Belakang 3');
  await waitForPeople(back);
  await settle(back);
  await signIn(back, owner, lane.pin);
  await settle(back);
  expect(await approve(back)).toBe('opened');

  // The front counter loses the internet and sells to both from the deposits it last saw...
  await front.setOnline(false);
  for (const customerId of [mistyped, kept]) {
    await at(front, 'sales')('recordSale', {
      customerId,
      lines: [{ itemId: charger, qty: 1 }],
      payments: [{ account: 'customer_deposits', amount: CHARGER, depositOf: customerId }],
    });
  }
  // ...while the owner cancels one that was never paid in and parts the customer joined by mistake.
  const paidIn = (
    (await read(back, 'money', 'documentMoney', { kind: 'customer_deposit', id: mistyped }))[0]![
      'entries'
    ] as { id: string }[]
  )[0]!;
  await at(back, 'money')('voidPayment', { entryId: paidIn.id, reason: 'Salah catat' });
  await at(back, 'repair')('separateCustomer', { customerId: twice });
  await settle(back);
  await front.setOnline(true);
  await settle(front);
  await settle(back);

  // The chargers went home, so both sales stand and each customer owes what they had not left.
  await expectNothingRefused(front);
  await expectNothingRefused(back);
  for (const device of [front, back]) {
    const terms = await read(device, 'sales', 'customerTerms', {
      customerIds: [mistyped, kept, twice],
    });
    const of = (id: string) => terms.find((row) => row['customerId'] === id);
    expect(of(mistyped)).toMatchObject({ deposit: 0, bonOwed: CHARGER });
    expect(of(kept)).toMatchObject({ deposit: 0, bonOwed: CHARGER });
    expect(of(twice)).toMatchObject({ deposit: TAKEN, bonOwed: 0 });
  }
}, 300_000);
