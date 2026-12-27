// @vitest-environment node
// The counter's newer selling tools in one day, as the shop runs them: the counter PC is the real
// offline core over a real server, and every step is a module command the screens run. The owner
// buys tempered glass by the box and sells it by the piece, makes a Paket of a glass and a softcase
// and rounds cash to Rp 500. The Kasir sells the Paket for cash (rounded), sells glass to a regular
// part on bon, and takes the bon back later; a buyer brings the softcase back and the owner gives
// its share back in cash. The drawer counts out blind to the rupiah, and Barang, Kas, the sale and
// the server's books must tell the same story.
import type { OverviewOutcome } from '@bolusi/device/bootstrap/assistant';
import { formatMoney } from '@bolusi/i18n';
import { storeDayBounds } from '@bolusi/schemas';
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

const FLOAT = 500_000;
/** Tempered glass comes in boxes of twenty; the store sells single pieces. */
const BOX = { name: 'Dus', size: 20 } as const;
const BOXES = 2;
const BOX_PRICE = 80_000;
const GLASS_COST = BOX_PRICE / BOX.size;
const GLASS_PRICE = 25_000;
/** Softcases already on the shelf at their opening cost. */
const CASES = 10;
const CASE_COST = 15_000;
const CASE_PRICE = 40_000;
/** "Paket HP baru": a glass and a softcase together. */
const PAKET_PRICE = 58_200;
const SAVING = GLASS_PRICE + CASE_PRICE - PAKET_PRICE;
const STEP = 500;
/** Sale P: the Paket and one more glass, all cash, rounded to the step. */
const SALE_P_GROSS = 2 * GLASS_PRICE + CASE_PRICE;
const SALE_P_BEFORE = SALE_P_GROSS - SAVING;
/** Rp 83.200 rounds to the nearest Rp 500: down to Rp 83.000. */
const SALE_P_ROUNDING = -200;
const SALE_P_TOTAL = SALE_P_BEFORE + SALE_P_ROUNDING;
/** Sale B: three glasses to a regular, part paid, the rest on bon. */
const SALE_B_PIECES = 3;
const SALE_B_TOTAL = SALE_B_PIECES * GLASS_PRICE;
const SALE_B_CASH = 25_000;
const BON = SALE_B_TOTAL - SALE_B_CASH;
/**
 * The softcase brought back: the Paket is no longer whole, so the two glasses kept cost their own
 * price (with the rounding shared, Rp 49.889) and the rest of Rp 83.000 comes back (Rp 33.111), to
 * the nearest Rp 500 so the drawer can give it back.
 */
const RETURNED = 33_000;
const AT_CLOSING = FLOAT - BOXES * BOX_PRICE + SALE_P_TOTAL + SALE_B_CASH + BON - RETURNED;

/** Today on the store's clock (WIT), as a bill's date is kept. */
function storeDay(): number {
  return storeDayBounds(Date.now()).start;
}

test('boxes in, pieces and a Paket out, rounded cash, bon and a return tell one story', async () => {
  const { lane, running } = rig;
  const owner = lane.ownerUserId;

  // ── Setting up: the owner registers the counter PC and adds a cashier ────────────────────────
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

  // The owner adds the glass (bought by the box) and the softcases on the shelf, prices both,
  // makes the Paket, sets the cash step and lets a regular buy on bon.
  expect(await approve(counter)).toBe('opened');
  const ownerAt = (module: string) => act(counter, module);
  const { itemId: glass } = (await ownerAt('inventory')('addItem', {
    name: 'Tempered glass 9D Samsung A15',
    code: null,
    fits: [],
  })) as { itemId: string };
  await ownerAt('inventory')('setItemPack', { itemId: glass, pack: BOX });
  const { itemId: softcase } = (await ownerAt('inventory')('addItem', {
    name: 'Softcase Samsung A15',
    code: null,
    fits: [],
  })) as { itemId: string };
  await ownerAt('inventory')('countStock', {
    counts: [{ itemId: softcase, counted: CASES }],
    note: null,
  });
  await ownerAt('inventory')('setOpeningCost', { itemId: softcase, unitCost: CASE_COST });
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  for (const [itemId, price] of [
    [glass, GLASS_PRICE],
    [softcase, CASE_PRICE],
  ] as const) {
    await ownerAt('sales')('setPrices', {
      itemId,
      prices: [{ categoryId: umum['id'], price }],
    });
  }
  const { paketId } = (await ownerAt('sales')('setPaket', {
    paketId: null,
    name: 'Paket HP baru',
    items: [
      { itemId: glass, qty: 1 },
      { itemId: softcase, qty: 1 },
    ],
    price: PAKET_PRICE,
  })) as { paketId: string };
  await ownerAt('sales')('setCashRounding', { step: STEP });
  const { customerId } = (await ownerAt('sales')('addSaleCustomer', {
    name: 'Yakobus Mandowen',
    phone: '0813-4455-6677',
  })) as { customerId: string };
  await ownerAt('sales')('setCustomerBonLimit', { customerId, bonLimit: 500_000 });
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

  // ── 2. The owner orders two boxes; the counter counts in forty pieces; the nota prices the box ──
  await switchTo(counter, owner, lane.pin);
  const { supplierId } = (await ownerAt('purchasing')('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  })) as { supplierId: string };
  const { orderId } = (await ownerAt('purchasing')('draftOrder', {
    supplierId,
    note: null,
    lines: [{ itemId: glass, qty: BOXES * BOX.size, inPack: BOX }],
    place: true,
  })) as { orderId: string };
  await settle(counter);
  await switchTo(counter, cashier, CASHIER_PIN);
  await kasir('purchasing')('receiveOrder', {
    orderId,
    lines: [{ itemId: glass, qty: BOXES * BOX.size, unitCost: null }],
    note: null,
  });
  await settle(counter);
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  const { billId } = (await ownerAt('purchasing')('recordBill', {
    supplierId,
    orderId,
    supplierRef: 'SJ-1211',
    billedOn: storeDay(),
    dueOn: null,
    lines: [{ itemId: glass, qty: BOXES, unitPrice: BOX_PRICE, pack: BOX }],
  })) as { billId: string };
  await ownerAt('purchasing')('paySupplier', {
    supplierId,
    billId,
    amount: BOXES * BOX_PRICE,
    source: 'cash',
  });
  await settle(counter);
  expect((await read(counter, 'inventory', 'getItem', { itemId: glass }))[0]).toMatchObject({
    onHand: BOXES * BOX.size,
  });
  expect((await read(counter, 'inventory', 'itemCost', { itemId: glass }))[0]).toMatchObject({
    average: GLASS_COST,
    unpriced: 0,
  });

  // ── 3. Sale P: the Paket and one more glass, paid in cash, rounded to the step ───────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  const offered = await read(counter, 'sales', 'pakets', {});
  expect(offered.map((row) => row['id'])).toEqual([paketId]);
  const soldP = (await kasir('sales')('recordSale', {
    customerId: null,
    lines: [
      { itemId: glass, qty: 2 },
      { itemId: softcase, qty: 1 },
    ],
    pakets: [{ paketId, count: 1 }],
    payments: [{ account: 'cash', amount: SALE_P_TOTAL, tendered: SALE_P_TOTAL }],
    rounding: SALE_P_ROUNDING,
  })) as { saleId: string; saleNumber: string; total: number };
  expect(soldP.total).toBe(SALE_P_TOTAL);

  // A Paket the cart does not hold is refused, and so is a rounding the step does not give.
  await expect(
    kasir('sales')('recordSale', {
      customerId: null,
      lines: [{ itemId: glass, qty: 1 }],
      pakets: [{ paketId, count: 1 }],
      payments: [{ account: 'cash', amount: PAKET_PRICE, tendered: PAKET_PRICE }],
    }),
  ).rejects.toThrow();
  await expect(
    kasir('sales')('recordSale', {
      customerId: null,
      lines: [{ itemId: glass, qty: 1 }],
      payments: [{ account: 'cash', amount: GLASS_PRICE - 400, tendered: GLASS_PRICE - 400 }],
      rounding: -400,
    }),
  ).rejects.toThrow();

  // ── 4. Sale B: three glasses to the regular, part paid, the rest on bon (no rounding) ────────
  const soldB = (await kasir('sales')('recordSale', {
    customerId,
    lines: [{ itemId: glass, qty: SALE_B_PIECES }],
    payments: [{ account: 'cash', amount: SALE_B_CASH, tendered: SALE_B_CASH }],
    bon: BON,
  })) as { saleId: string; saleNumber: string; total: number };
  expect(soldB.total).toBe(SALE_B_TOTAL);

  // ── 5. The regular pays the bon in cash in the afternoon ─────────────────────────────────────
  await kasir('money')('receivePayments', {
    document: { kind: 'sales.sale', id: soldB.saleId, label: soldB.saleNumber },
    payments: [{ account: 'cash', amount: BON, tendered: BON }],
  });
  await settle(counter);

  // ── 6. Sale P's buyer brings the softcase back; the owner takes it and gives its share back ──
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  await ownerAt('sales')('returnSale', {
    saleId: soldP.saleId,
    reason: 'Warna tidak cocok',
    lines: [{ itemId: softcase, qty: 1, damaged: false }],
  });
  const returned = (await read(counter, 'sales', 'sale', { saleId: soldP.saleId }))[0]!;
  expect(returned['returnedAmount']).toBe(RETURNED);
  await ownerAt('money')('refund', {
    document: { kind: 'sales.sale', id: soldP.saleId, label: soldP.saleNumber },
    account: 'cash',
    amount: RETURNED,
    reason: 'Retur barang',
    reference: null,
  });
  await settle(counter);
  // Beranda counts the money in as it came and says beside it what went back.
  const beranda = await counter.call<OverviewOutcome>('assistant.overview', owner, 'today', null);
  if (beranda.kind !== 'listed') throw new Error(beranda.kind);
  const moneyIn = beranda.overview.cards.find((card) => card.id === 'payments')!;
  expect(moneyIn.figure.totalText).toBe(formatMoney(SALE_P_TOTAL + SALE_B_CASH + BON));
  expect(moneyIn.aside).toStrictEqual({
    text: `${formatMoney(RETURNED)} dikembalikan ke pelanggan`,
    warning: false,
  });

  // ── 7. Closing: the drawer holds exactly what Kas expects, and the blind count finds it ──────
  await switchTo(counter, cashier, CASHIER_PIN);
  expect((await read(counter, 'money', 'cashDrawer', {}))[0]).toMatchObject({
    expected: AT_CLOSING,
  });
  await kasir('money')('countCash', { counted: AT_CLOSING, note: '' });
  await settle(counter);
  await expectNothingRefused(counter);

  // ── Every module tells the same story ────────────────────────────────────────────────────────
  // Barang: forty glasses in, five out; the softcase went out and came back.
  expect((await read(counter, 'inventory', 'getItem', { itemId: glass }))[0]).toMatchObject({
    onHand: BOXES * BOX.size - 2 - SALE_B_PIECES,
  });
  expect((await read(counter, 'inventory', 'getItem', { itemId: softcase }))[0]).toMatchObject({
    onHand: CASES,
  });
  // The sales: sale P keeps its Paket and rounding, and is square after the cash went back;
  // sale B's bon is paid.
  const saleP = (await read(counter, 'sales', 'sale', { saleId: soldP.saleId }))[0]!;
  expect(saleP).toMatchObject({ total: SALE_P_TOTAL, rounding: SALE_P_ROUNDING });
  expect(saleP['pakets']).toMatchObject([{ paketId, count: 1, saving: SAVING }]);
  for (const [id, charged, reduced] of [
    [soldP.saleId, SALE_P_TOTAL, RETURNED],
    [soldB.saleId, SALE_B_TOTAL, 0],
  ] as const) {
    expect(
      (await read(counter, 'money', 'documentMoney', { kind: 'sales.sale', id }))[0],
    ).toMatchObject({ charged, reduced, balance: 0 });
  }

  // ── The server holds the same sale and its books balance, its cash the drawer's ──────────────
  const db = running.server.db;
  const pakets = await sql<{ paketId: string; saving: string }>`
    SELECT paket_id, saving::text FROM sales_sale_pakets WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(pakets.rows).toEqual([{ paketId, saving: String(SAVING) }]);
  const books = await sql<{ net: string; cash: string }>`
    SELECT sum(debit - credit)::text AS net,
           sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(books.rows[0]).toEqual({ net: '0', cash: String(AT_CLOSING) });
}, 300_000);
