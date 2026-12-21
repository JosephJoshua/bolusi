// @vitest-environment node
// A month's pay made in the office on a PC that had not heard of a return at the counter: the seller's
// commission on the returned sale was paid with it, and the cash was handed over. The server takes
// the payout as the office paid it, and the commission reads as owed back, which the next payout's
// form takes back by itself, and Perlu dicek shows it to the owner. Real offline cores over a real server, every step a command the screens run.
import { storeMonth } from '@bolusi/schemas';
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
  waitForPeople,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const CASHIER_PIN = '246813';
const PRICE = 500_000;
const COST = 300_000;
/** 10% of the profit on one sale. */
const COMMISSION = 20_000;
const SALARY = 2_000_000;

test('a payout made before the office heard of a return stands, its commission owed back', async () => {
  const { lane } = rig;
  const owner = lane.ownerUserId;

  const counter = await rig.openDevice('PC Kasir');
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  expect(await approve(counter)).toBe('opened');
  const staff = await counter.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
  const cashierRole = staff.roles.find((role) => role.key === 'cashier')!.id;
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [cashierRole],
  });
  await counter.call('session.resetPin', owner, cashier, CASHIER_PIN);
  const ownerAt = (module: string) => act(counter, module);
  await ownerAt('money')('moveCash', { kind: 'float', amount: 5_000_000, reason: 'Modal' });
  await ownerAt('pay')('setStoreSalesCommission', { commissionPercent: 10 });
  await ownerAt('pay')('setTerms', { userId: cashier, salary: SALARY, commissionPercent: null });
  // Bought from a supplier, so the store knows what the case cost.
  const { supplierId } = (await ownerAt('purchasing')('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  })) as { supplierId: string };
  const { itemId } = (await ownerAt('inventory')('addItem', {
    name: 'LCD Samsung A15',
    code: null,
    fits: [],
  })) as { itemId: string };
  const { orderId } = (await ownerAt('purchasing')('draftOrder', {
    supplierId,
    note: null,
    lines: [{ itemId, qty: 2 }],
    place: true,
  })) as { orderId: string };
  await ownerAt('purchasing')('receiveOrder', {
    orderId,
    lines: [{ itemId, qty: 2, unitCost: COST }],
  });
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await ownerAt('sales')('setPrices', {
    itemId,
    prices: [{ categoryId: umum['id'], price: PRICE }],
  });
  await settle(counter);

  // The cashier sells one.
  await switchTo(counter, cashier, CASHIER_PIN);
  const { saleId } = (await act(counter, 'sales')('recordSale', {
    customerId: null,
    lines: [{ itemId, qty: 1 }],
    payments: [{ account: 'cash', amount: PRICE, tendered: PRICE }],
  })) as { saleId: string };
  await settle(counter);

  const office = await rig.openDevice('PC Kantor');
  await waitForPeople(office);
  await settle(office);
  await signIn(office, owner, lane.pin);
  await settle(office);
  expect(await approve(office)).toBe('opened');
  const owed = async (device: typeof counter) =>
    (
      (await read(device, 'pay', 'payPerson', { userId: cashier, at: Date.now() }))[0]![
        'commission'
      ] as { owed: number }
    ).owed;
  expect(await owed(office)).toBe(COMMISSION);

  // The office loses the internet. At the counter the customer brings the LCD back; in the office
  // the owner pays the cashier's month with what the office shows.
  await office.setOnline(false);
  await switchTo(counter, owner, lane.pin);
  expect(await approve(counter)).toBe('opened');
  await act(counter, 'sales')('returnSale', {
    saleId,
    reason: 'Tidak cocok',
    lines: [{ itemId, qty: 1, damaged: false }],
  });
  await settle(counter);
  const paid = (await act(office, 'pay')('payMonth', {
    userId: cashier,
    month: storeMonth(Date.now()),
    salary: SALARY,
    deduction: 0,
    account: 'cash',
    note: null,
    at: Date.now(),
  })) as { payoutId: string; commission: number; paid: number };
  expect(paid).toMatchObject({ commission: COMMISSION, paid: SALARY + COMMISSION });
  await office.setOnline(true);
  await settle(office);
  await settle(counter);
  await expectNothingRefused(office);
  await expectNothingRefused(counter);

  // The payout stands on both PCs; the commission paid on the returned LCD reads as owed back.
  for (const device of [office, counter]) {
    const payouts = (
      await read(device, 'pay', 'payPerson', { userId: cashier, at: Date.now() })
    )[0]!['payouts'] as { commission: number }[];
    // A failure names the PC and what its sync and decision held, to tell a pull from a read.
    const state = await device.state();
    expect(
      payouts,
      JSON.stringify({ device: device.name, sync: state.sync, session: state.session }),
    ).toMatchObject([{ commission: COMMISSION }]);
  }
  expect(await owed(office)).toBe(-COMMISSION);

  // Perlu dicek shows the owner the pay that went over, until they mark it checked.
  const flagged = await read(office, 'conflicts', 'listConflicts', {
    conflictKey: 'pay_payout.overpaid',
    status: 'surfaced',
  });
  expect(flagged).toMatchObject([{ entityId: paid.payoutId }]);
  const [payout] = await read(office, 'pay', 'payoutsById', {
    ids: [paid.payoutId],
    at: Date.now(),
  });
  expect(payout).toMatchObject({ commission: COMMISSION, owed: -COMMISSION, name: 'Maria Kambu' });
}, 300_000);
