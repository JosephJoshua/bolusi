// @vitest-environment node
// The owner moves the Kasir to another job from their phone while the counter PC is offline and
// she is still selling there. The sale she made with her old role happened: the glass left and the
// cash is in the drawer. It must not vanish when the PC syncs, as it did: it waits for the owner
// in Perlu dicek, like a leaver's work, and once taken in the drawer and the shelf read true. The
// same holds when the owner, instead, takes selling away from the Kasir role itself.
import { sql } from 'kysely';
import { abilitiesOf, permissionsFor } from '@bolusi/modules';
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

interface Shop {
  readonly counter: Awaited<ReturnType<JourneyRig['openDevice']>>;
  readonly phone: Awaited<ReturnType<JourneyRig['openDevice']>>;
  readonly cashier: string;
  readonly itemId: string;
  readonly roles: readonly { id: string; key: string; permissionIds: readonly string[] }[];
}

/** A counter PC with a Kasir and a priced glass on the shelf, and the owner's phone. */
async function openShop(name: string, counterName: string, phoneName: string): Promise<Shop> {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const counter = await rig.openDevice(counterName);
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  expect(await approve(counter)).toBe('opened');
  const staff = await counter.call<{
    roles: { id: string; key: string; permissionIds: readonly string[] }[];
  }>('staff.list', owner);
  const cashierRole = staff.roles.find((role) => role.key === 'cashier')!.id;
  const { userId: cashier } = await counter.call<{ userId: string }>('staff.create', owner, {
    name,
    roleIds: [cashierRole],
  });
  await counter.call('session.resetPin', owner, cashier, PIN);
  const { itemId } = (await act(counter, 'inventory')('addItem', {
    name: `Tempered glass ${name}`,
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

  const phone = await rig.openDevice(phoneName);
  await waitForPeople(phone);
  await settle(phone);
  await signIn(phone, owner, lane.pin);
  await settle(phone);
  expect(await approve(phone)).toBe('opened');
  return { counter, phone, cashier, itemId, roles: staff.roles };
}

/** The Kasir sells one glass for cash on the counter while it is offline. */
async function sellOffline(shop: Shop): Promise<void> {
  await switchTo(shop.counter, shop.cashier, PIN);
  await shop.counter.setOnline(false);
  await act(shop.counter, 'sales')('recordSale', {
    customerId: null,
    lines: [{ itemId: shop.itemId, qty: 1 }],
    payments: [{ account: 'cash', amount: PRICE, tendered: PRICE }],
  });
}

interface HeldGroup {
  readonly deviceId: string;
  readonly userId: string;
  readonly storeId: string;
  readonly rolesChanged?: boolean;
  readonly rightsChanged?: boolean;
  readonly changes: readonly unknown[];
}

/** The owner takes the held group in; the drawer then holds `cash` and the shelf `onHand`. */
async function takeIn(shop: Shop, group: HeldGroup, cash: number, onHand: number) {
  const owner = rig.lane.ownerUserId;
  console.log(
    'DECIDE',
    JSON.stringify(await shop.phone.call('heldWork.decide', owner, group, 'accept')),
  );
  await settle(shop.phone);
  await settle(shop.counter);
  await settle(shop.phone);
  const books = await sql<{ cash: string | null }>`
    SELECT sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash
    FROM money_lines WHERE tenant_id = ${rig.lane.tenantId}
  `.execute(rig.running.server.db);
  expect(Number(books.rows[0]!.cash)).toBe(cash);
  const item = (await read(shop.phone, 'inventory', 'getItem', { itemId: shop.itemId }))[0]!;
  expect(Number(item['onHand'])).toBe(onHand);
}

test('a sale made offline before the owner changed the Kasir’s role waits for the owner and stands', async () => {
  const owner = rig.lane.ownerUserId;
  const shop = await openShop('Maria Kambu', 'PC Kasir', 'HP Pemilik');
  await sellOffline(shop);
  // Meanwhile the owner moves her to the bench.
  const technician = shop.roles.find((role) => role.key === 'technician')!.id;
  await shop.phone.call('staff.update', owner, shop.cashier, { roleIds: [technician] });
  await settle(shop.phone);
  await shop.counter.setOnline(true);
  await settle(shop.counter);

  // Refused as her new role, but kept for the owner, named as a role change; the counter says so.
  const refused = (await shop.counter.state()).sync!.rejected;
  expect(refused.length).toBeGreaterThan(0);
  expect(new Set(refused.map((row) => row.rejectionReason))).toEqual(
    new Set(['core.refusal.heldForOwner']),
  );
  const groups = await shop.phone.call<HeldGroup[]>('heldWork.list', owner);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ userId: shop.cashier, rolesChanged: true });
  expect(groups[0]!.rightsChanged).not.toBe(true);

  // The sale stands: one glass gone, its cash in the drawer.
  await takeIn(shop, groups[0]!, PRICE, 9);
}, 300_000);

test('a sale made offline before the owner took selling from the Kasir role waits for the owner and stands', async () => {
  const owner = rig.lane.ownerUserId;
  const shop = await openShop('Yohana Rumbiak', 'PC Kasir 2', 'HP Pemilik 2');
  await sellOffline(shop);
  // Meanwhile the owner edits the Kasir role itself: it may no longer sell.
  const role = shop.roles.find((r) => r.key === 'cashier')!;
  const on = new Set(abilitiesOf(role.permissionIds));
  on.delete('salesSell');
  on.delete('salesDiscount');
  await shop.phone.call('staff.updateRole', owner, role.id, {
    permissionIds: permissionsFor(on),
  });
  await settle(shop.phone);
  await shop.counter.setOnline(true);
  await settle(shop.counter);

  // Refused under the role as it is now, but kept for the owner, named as a rights change.
  const groups = await shop.phone.call<HeldGroup[]>('heldWork.list', owner);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ userId: shop.cashier, rightsChanged: true });
  expect(groups[0]!.rolesChanged).not.toBe(true);

  // Taken in by the rights the role had when she sold: the first test's sale and this one.
  await takeIn(shop, groups[0]!, 2 * PRICE, 9);

  // Put the role back as it was for any later test.
  await shop.phone.call('staff.updateRole', owner, role.id, {
    permissionIds: permissionsFor(abilitiesOf(role.permissionIds)),
  });
}, 300_000);

test('a held sale the owner turns down shows on the counter as refused, no longer waiting', async () => {
  const owner = rig.lane.ownerUserId;
  const shop = await openShop('Sarah Mayor', 'PC Kasir 3', 'HP Pemilik 3');
  await sellOffline(shop);
  const technician = shop.roles.find((role) => role.key === 'technician')!.id;
  await shop.phone.call('staff.update', owner, shop.cashier, { roleIds: [technician] });
  await settle(shop.phone);
  await shop.counter.setOnline(true);
  await settle(shop.counter);
  const held = (await shop.counter.state()).sync!.rejected;
  expect(held.length).toBeGreaterThan(0);

  const groups = await shop.phone.call<HeldGroup[]>('heldWork.list', owner);
  expect(groups).toHaveLength(1);
  await shop.phone.call('heldWork.decide', owner, groups[0]!, 'decline');
  await settle(shop.counter);

  // The counter hears the answer on its next pull: the same changes, refused by the owner.
  const after = (await shop.counter.state()).sync!.rejected;
  expect(after.map((row) => row.opId).sort()).toEqual(held.map((row) => row.opId).sort());
  expect(new Set(after.map((row) => `${row.rejectionCode} ${row.rejectionReason}`))).toEqual(
    new Set(['PERMISSION_DENIED core.refusal.declinedByOwner']),
  );
  // Nothing of the sale counts anywhere: the drawer holds only the two sales taken in above.
  const books = await sql<{ cash: string | null }>`
    SELECT sum(debit - credit) FILTER (WHERE account = 'cash')::text AS cash
    FROM money_lines WHERE tenant_id = ${rig.lane.tenantId}
  `.execute(rig.running.server.db);
  expect(Number(books.rows[0]!.cash)).toBe(2 * PRICE);
}, 300_000);
