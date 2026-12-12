// @vitest-environment node
// The owner moves the Kasir to another job from their phone while the counter PC is offline and
// she is still selling there. The sale she made with her old role happened: the glass left and the
// cash is in the drawer. It must not vanish when the PC syncs, as it did: it waits for the owner
// in Perlu dicek, like a leaver's work, and once taken in the drawer and the shelf read true.
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  act,
  approve,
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

const PIN = '135790';
const PRICE = 25_000;

test('a sale made offline before the owner changed the Kasir’s role waits for the owner and stands', async () => {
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
  const roleId = (key: string) => staff.roles.find((role) => role.key === key)!.id;
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Maria Kambu',
    roleIds: [roleId('cashier')],
  });
  await counter.call('session.resetPin', owner, cashier, PIN);
  const { itemId } = (await act(counter, 'inventory')('addItem', {
    name: 'Tempered glass 9D',
    code: null,
    fits: [],
  })) as { itemId: string };
  await act(counter, 'inventory')('countStock', { counts: [{ itemId, counted: 10 }], note: null });
  const categories = await read(counter, 'sales', 'priceCategories', {});
  const umum = categories.find((row) => row['isUmum'] === true) ?? categories[0]!;
  await act(counter, 'sales')('setPrices', {
    itemId,
    prices: [{ categoryId: umum['id'], price: PRICE }],
  });
  await settle(counter);

  const phone = await rig.openDevice('HP Pemilik');
  await waitForPeople(phone);
  await settle(phone);
  await signIn(phone, owner, lane.pin);
  await settle(phone);
  expect(await approve(phone)).toBe('opened');

  // The counter loses the internet; the Kasir sells a glass for cash.
  await switchTo(counter, cashier, PIN);
  await counter.setOnline(false);
  await act(counter, 'sales')('recordSale', {
    customerId: null,
    lines: [{ itemId, qty: 1 }],
    payments: [{ account: 'cash', amount: PRICE, tendered: PRICE }],
  });
  // Meanwhile the owner moves her to the bench.
  await phone.call('staff.update', owner, cashier, { roleIds: [roleId('technician')] });
  await settle(phone);
  await counter.setOnline(true);
  await settle(counter);

  // Refused as her new role, but kept for the owner, named as a role change.
  const groups = await phone.call<
    {
      deviceId: string;
      userId: string;
      storeId: string;
      rolesChanged?: boolean;
      changes: unknown[];
    }[]
  >('heldWork.list', owner);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ userId: cashier, rolesChanged: true });

  const group = groups[0]!;
  await phone.call('heldWork.decide', owner, group, 'accept');
  await settle(phone);
  await settle(counter);
  await settle(phone);

  // The sale stands: one glass gone, its cash in the drawer.
  const db = running.server.db;
  const books = await sql<{ cash: string | null }>`
    SELECT sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash
    FROM money_lines WHERE tenant_id = ${lane.tenantId}
  `.execute(db);
  expect(Number(books.rows[0]!.cash)).toBe(PRICE);
  const item = (await read(phone, 'inventory', 'getItem', { itemId }))[0]!;
  expect(Number(item['onHand'])).toBe(9);
}, 300_000);
