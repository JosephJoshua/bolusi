// @vitest-environment node
// The technician repairs a phone on the bench phone while it is offline: takes the servisan,
// starts work, takes an LCD from stock, marks it repaired. Meanwhile the owner moves them to the
// counter. When the phone syncs, the whole repair waits for the owner, the part taken with it, so
// the owner takes in the repair whole (the LCD leaves the shelf with it) or turns it down whole.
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
  signIn,
  until,
  waitForPeople,
  type Device,
} from './journey-kit.js';

const rig = new JourneyRig();
beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const TECH_PIN = '246813';

interface HeldGroup {
  readonly userId: string;
  readonly changes: readonly { readonly type?: string }[];
}

async function openBench(n: number) {
  const { lane } = rig;
  const owner = lane.ownerUserId;
  const counter = await rig.openDevice(`PC Kasir ${String(n)}`);
  await signIn(counter, owner, lane.pin);
  await settle(counter);
  await counter.call('approvalPin.set', owner, OWNER_APPROVAL, {
    kind: 'password',
    password: lane.oneTimePassword,
  });
  expect(await approve(counter)).toBe('opened');
  const staff = await counter.call<{ roles: { id: string; key: string }[] }>('staff.list', owner);
  const roleId = (key: string) => staff.roles.find((role) => role.key === key)!.id;
  const { userId: technician } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: `Yosep Rumbiak ${String(n)}`,
    roleIds: [roleId('technician')],
  });
  await counter.call('session.resetPin', owner, technician, TECH_PIN);
  const { itemId } = (await act(counter, 'inventory')('addItem', {
    name: `LCD Samsung A14 ${String(n)}`,
    code: null,
    fits: [],
  })) as { itemId: string };
  await act(counter, 'inventory')('countStock', { counts: [{ itemId, counted: 3 }], note: null });
  const { ticketId } = (await act(counter, 'repair')('openTicket', {
    customer: { name: 'Ester Mandowen', phone: '0812-3456-7890' },
    device: { brand: 'Samsung', model: 'A14', color: 'Hitam', imei: '' },
    complaint: 'LCD pecah',
    checklist: [],
    peripherals: [],
    quoteLines: [{ kind: 'part', description: 'Ganti LCD', amount: 600_000 }],
    repairTypes: [],
    photos: await Promise.all(
      ['front', 'back', 'left', 'right', 'top', 'bottom'].map(async (slot) => ({
        slot,
        label: null,
        ref: await photo(counter),
      })),
    ),
    downPayment: 0,
  })) as { ticketId: string };
  const { ticketNumber } = (await read(counter, 'repair', 'getTicket', { ticketId }))[0] as {
    ticketNumber: string;
  };
  await settle(counter);

  const bench = await rig.openDevice(`HP Teknisi ${String(n)}`);
  await until(
    async () => (await bench.state()).session?.users ?? [],
    (users) => users.some((user) => user.id === technician),
    'the technician to reach the bench phone',
  );
  await settle(bench);
  await signIn(bench, technician, TECH_PIN);
  await settle(bench);

  const phone = await rig.openDevice(`HP Pemilik ${String(n)}`);
  await waitForPeople(phone);
  await settle(phone);
  await signIn(phone, owner, lane.pin);
  await settle(phone);
  expect(await approve(phone)).toBe('opened');
  return { counter, bench, phone, technician, itemId, ticketId, ticketNumber, roleId };
}

/** Offline on the bench: the whole repair, the LCD taken from stock on the way. */
async function repairOffline(bench: Device, ticketId: string, label: string, itemId: string) {
  await bench.setOnline(false);
  const tech = act(bench, 'repair');
  await tech('claimTicket', { ticketId });
  await tech('startWork', { ticketId, beforePhotos: [await photo(bench)] });
  await act(bench, 'inventory')('takePart', {
    itemId,
    qty: 1,
    use: { kind: 'repair_ticket', id: ticketId, label },
  });
  await tech('markRepaired', { ticketId, afterPhotos: [await photo(bench)] });
}

test.each([
  ['accept', 2, 'repaired'],
  ['decline', 3, 'received'],
] as const)(
  'a repair made offline before the owner moved the technician waits whole (%s)',
  async (decision, onHand, status) => {
    const owner = rig.lane.ownerUserId;
    const shop = await openBench(decision === 'accept' ? 1 : 2);
    await repairOffline(shop.bench, shop.ticketId, shop.ticketNumber, shop.itemId);
    await shop.phone.call('staff.update', owner, shop.technician, {
      roleIds: [shop.roleId('cashier')],
    });
    await settle(shop.phone);
    await shop.bench.setOnline(true);
    await settle(shop.bench);

    // Every change of the repair waits for the owner, none is refused on its own.
    const rejected = (await shop.bench.state()).sync!.rejected;
    expect(rejected.length).toBeGreaterThan(0);
    expect(new Set(rejected.map((row) => row.rejectionReason))).toEqual(
      new Set(['core.refusal.heldForOwner']),
    );
    const groups = await shop.phone.call<HeldGroup[]>('heldWork.list', owner);
    expect(groups).toHaveLength(1);

    expect(await approve(shop.phone)).toBe('opened');
    await shop.phone.call('heldWork.decide', owner, groups[0]!, decision);
    await settle(shop.phone);
    await settle(shop.bench);
    await settle(shop.phone);

    const item = (await read(shop.phone, 'inventory', 'getItem', { itemId: shop.itemId }))[0]!;
    expect(Number(item['onHand'])).toBe(onHand);
    const ticket = (await read(shop.phone, 'repair', 'getTicket', { ticketId: shop.ticketId }))[0]!;
    expect(ticket['outcome']).toBe(status);
    const left = await sql<{ status: string }>`
      SELECT status FROM held_operations WHERE tenant_id = ${rig.lane.tenantId}
        AND status NOT IN ('accepted', 'declined')
    `.execute(rig.running.server.db);
    expect(left.rows).toEqual([]);
  },
  300_000,
);
