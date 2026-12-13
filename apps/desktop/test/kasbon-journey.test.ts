// @vitest-environment node
// Kasbon paid back at a counter that had lost the internet, after the owner wrote it off on another
// PC: the cash did come in, so the server takes the repayment, the kasbon reads below zero on both
// (the store owes it back), and the server flags it for the owner's Perlu dicek. Real offline cores
// over a real server, every step a command the screens run.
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
  waitForPeople,
} from './journey-kit.js';

const rig = new JourneyRig();

beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const KASBON = 300_000;
const PAID_BACK = 200_000;

test('kasbon paid back offline after a write-off stands, reads as owed back and is flagged', async () => {
  const { lane, running } = rig;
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
  const atCounter = (module: string) => act(counter, module);
  await atCounter('money')('moveCash', { kind: 'float', amount: 1_000_000, reason: 'Modal' });
  await atCounter('pay')('giveAdvance', {
    userId: cashier,
    amount: KASBON,
    account: 'cash',
    reason: 'Sewa kos',
    installment: 100_000,
  });
  await settle(counter);

  const office = await rig.openDevice('PC Kantor');
  await waitForPeople(office);
  await settle(office);
  await signIn(office, owner, lane.pin);
  await settle(office);
  expect(await approve(office)).toBe('opened');
  const balance = async (device: typeof counter) =>
    (await read(device, 'pay', 'kasbonBalances', { userIds: [cashier] }))[0]!['balance'];
  expect(await balance(office)).toBe(KASBON);

  // The counter loses the internet; the owner writes the kasbon off in the office, and the cashier
  // pays part of it back at the counter, which has not heard of the write-off.
  await counter.setOnline(false);
  await act(office, 'pay')('writeOffAdvance', { userId: cashier, reason: 'Akan keluar' });
  await settle(office);
  await atCounter('pay')('repayAdvance', {
    userId: cashier,
    amount: PAID_BACK,
    account: 'cash',
    note: null,
  });
  await counter.setOnline(true);
  await settle(counter);
  await settle(office);
  await expectNothingRefused(counter);
  await expectNothingRefused(office);

  // The money stands: the store owes it back, on both PCs and on the server, and the drawer has it.
  expect(await balance(counter)).toBe(-PAID_BACK);
  expect(await balance(office)).toBe(-PAID_BACK);
  const drawer = (await read(office, 'money', 'cashDrawer', { drawer: 'cash', counts: 0 }))[0]!;
  expect(drawer['expected']).toBe(1_000_000 - KASBON + PAID_BACK);
  const flagged = await sql<{ entityId: string; status: string }>`
    SELECT entity_id, status FROM conflicts
    WHERE tenant_id = ${lane.tenantId} AND conflict_key = 'pay_repayment.overpaid'
  `.execute(running.server.db);
  expect(flagged.rows).toMatchObject([{ status: 'surfaced' }]);
  // The owner's Perlu dicek reads it: whose, what came in, and what the store owes now.
  const rows = await read(office, 'pay', 'repaymentsById', { ids: [flagged.rows[0]!.entityId] });
  expect(rows[0]).toMatchObject({
    userId: cashier,
    name: 'Maria Kambu',
    amount: PAID_BACK,
    balance: -PAID_BACK,
  });
}, 300_000);
