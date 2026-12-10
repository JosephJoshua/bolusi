// @vitest-environment node
// The Gudang to store restock loop across the modules, as the business runs it: the owner opens a
// Gudang, its PC holds the stock, and the store's counter PC is the real offline core over the same
// real server. The store asks for LCDs (Permintaan barang); the Gudang sends part of them as a
// Kiriman, which closes the request; the counter counts in what arrived. Stock moves from the
// Gudang's shelf to the store's at harga kirim, the store owes the Gudang exactly that, and the
// owner's "Bayar ke Gudang" from the drawer clears it.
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
  until,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const CASHIER_PIN = '135790';
/** LCDs on the Gudang's shelf, and what each cost it. */
const AT_GUDANG = 10;
const LCD_COST = 400_000;
const ASKED = 4;
const SENT = 3;
const FLOAT = 2_000_000;

test('a store asks the Gudang for parts, counts them in, and pays the Gudang', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;

  // ── Setting up: the counter PC, its cashier, and a Gudang with its own PC and stock ──────────
  const counter = await rig.openDevice('PC Kasir');
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  const staff = await counter.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
  const cashierRole = staff.roles.find((role) => role.key === 'cashier')!.id;
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [cashierRole],
  });
  await counter.call('session.resetPin', owner, cashier, CASHIER_PIN);
  expect(await approve(counter)).toBe('opened');
  const { storeId: gudangId } = await counter.call<{ storeId: string }>(
    'staff.addStore',
    owner,
    'Gudang Jayapura',
    'warehouse_only',
  );
  const ownerHere = (module: string) => act(counter, module);
  const { itemId: lcd } = (await ownerHere('inventory')('addItem', {
    name: 'LCD Samsung A14',
    code: null,
    fits: [],
  })) as { itemId: string };
  await settle(counter);

  const gudang = await rig.openDevice('PC Gudang', gudangId);
  await signIn(gudang, owner, lane.pin);
  await settle(gudang);
  expect(await approve(gudang)).toBe('opened');
  const ownerAtGudang = (module: string) => act(gudang, module);
  await until(
    async () => (await read(gudang, 'inventory', 'getItem', { itemId: lcd })).length,
    (found) => found === 1,
    'the parts list to reach the Gudang',
  );
  await ownerAtGudang('inventory')('countStock', {
    counts: [{ itemId: lcd, counted: AT_GUDANG }],
    note: null,
  });
  await ownerAtGudang('inventory')('setOpeningCost', { itemId: lcd, unitCost: LCD_COST });
  await settle(gudang);

  // ── 1. The cashier opens the drawer; the store runs out and the owner asks the Gudang for four ─
  await switchTo(counter, cashier, CASHIER_PIN);
  const kasir = (module: string) => act(counter, module);
  await kasir('money')('moveCash', {
    kind: 'float',
    amount: FLOAT,
    reason: 'Modal',
    account: null,
  });
  await switchTo(counter, owner, lane.pin);
  const { requestId } = (await ownerHere('inventory')('requestStock', {
    fromStoreId: gudangId,
    note: 'LCD A14 habis',
    lines: [{ itemId: lcd, qty: ASKED }],
  })) as { requestId: string };
  await settle(counter);

  // ── 2. The Gudang sees the request and answers it with a Kiriman of three ────────────────────
  await settle(gudang);
  const asked = await until(
    async () => (await read(gudang, 'inventory', 'getStockRequest', { requestId }))[0],
    (row) => row !== undefined,
    'the request to reach the Gudang',
  );
  expect(asked).toMatchObject({ direction: 'in', lines: [{ itemId: lcd, qty: ASKED }] });
  const { transferId } = (await ownerAtGudang('inventory')('sendTransfer', {
    toStoreId: lane.storeId,
    note: null,
    lines: [{ itemId: lcd, qty: SENT }],
    requestId,
  })) as { transferId: string };
  await settle(gudang);
  expect((await read(gudang, 'inventory', 'getItem', { itemId: lcd }))[0]).toMatchObject({
    onHand: AT_GUDANG - SENT,
  });

  // ── 3. The box reaches the store; the cashier counts in what came ────────────────────────────
  await switchTo(counter, cashier, CASHIER_PIN);
  await settle(counter);
  await until(
    async () => (await read(counter, 'inventory', 'getTransfer', { transferId }))[0],
    (row) => row !== undefined,
    'the Kiriman to reach the store',
  );
  await kasir('inventory')('receiveTransfer', {
    transferId,
    lines: [{ itemId: lcd, qty: SENT }],
    note: null,
  });
  await settle(counter);

  // ── 4. The owner pays the Gudang from the drawer ─────────────────────────────────────────────
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  // The server prices the arrival from the Gudang's costs, which the store never holds.
  const before = await until(
    async () =>
      (await read(counter, 'purchasing', 'gudangAccounts', { gudangIds: [gudangId] }))[0]!,
    (row) => row['unpriced'] === 0,
    'the server to price the arrival at harga kirim',
    15_000,
  );
  // The store owes the Gudang the three LCDs at harga kirim (no markup: the Gudang's average).
  expect(before).toMatchObject({ received: SENT * LCD_COST, paid: 0, owed: SENT * LCD_COST });
  await ownerHere('purchasing')('payGudang', {
    gudangId,
    amount: SENT * LCD_COST,
    source: 'cash',
    reference: null,
    note: null,
  });
  await settle(counter);
  await settle(gudang);
  for (const device of [counter, gudang]) await expectNothingRefused(device);

  // ── Every side tells the same story ──────────────────────────────────────────────────────────
  // The store: three LCDs on its shelf at harga kirim, nothing owed, the drawer short by the payment.
  expect((await read(counter, 'inventory', 'getItem', { itemId: lcd }))[0]).toMatchObject({
    onHand: SENT,
  });
  expect((await read(counter, 'inventory', 'itemCost', { itemId: lcd }))[0]).toMatchObject({
    average: LCD_COST,
    unpriced: 0,
  });
  expect(
    (await read(counter, 'purchasing', 'gudangAccounts', { gudangIds: [gudangId] }))[0],
  ).toMatchObject({ received: SENT * LCD_COST, paid: SENT * LCD_COST, owed: 0 });
  expect((await read(counter, 'money', 'cashDrawer', {}))[0]).toMatchObject({
    expected: FLOAT - SENT * LCD_COST,
  });
  // The request was answered by the Kiriman, on both sides.
  for (const device of [counter, gudang]) {
    expect((await read(device, 'inventory', 'getStockRequest', { requestId }))[0]).toMatchObject({
      closedAs: 'sent',
      transferId,
    });
  }
  // The Gudang: seven left, and the Kiriman arrived in full.
  await settle(gudang);
  expect((await read(gudang, 'inventory', 'getItem', { itemId: lcd }))[0]).toMatchObject({
    onHand: AT_GUDANG - SENT,
  });
}, 300_000);
