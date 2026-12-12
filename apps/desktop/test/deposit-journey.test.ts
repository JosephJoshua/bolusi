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
  expectNothingRefused,
  JourneyRig,
  OWNER_APPROVAL,
  read,
  settle,
  signIn,
  switchTo,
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
  // Posisi kas names what the store holds for customers inside its money.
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
