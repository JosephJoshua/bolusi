// @vitest-environment node
// The technician's phone is offline at the bench while the owner cancels the servisan at the
// counter. Not knowing, the technician takes the LCD off the shelf and fits it. The LCD did leave
// the shelf: the take must stand, so the stock reads true, and the owner must hear of it in Perlu
// dicek, as the finish itself is refused (the cancel stands). Before, the take was refused with the
// finish and the shelf read one LCD more than it held, with nothing to tell the owner.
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
} from './journey-kit.js';

const rig = new JourneyRig();
beforeAll(() => rig.start(), 120_000);
afterAll(() => rig.close());

const TECH_PIN = '246813';

test('a part taken offline for a servisan the owner cancelled meanwhile stands and is flagged', async () => {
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
  const { userId: technician } = await counter.call<{ userId: string }>('staff.create', owner, {
    name: 'Yosep Rumbiak',
    roleIds: [staff.roles.find((role) => role.key === 'technician')!.id],
  });
  await counter.call('session.resetPin', owner, technician, TECH_PIN);
  const { itemId } = (await act(counter, 'inventory')('addItem', {
    name: 'LCD Redmi Note 10',
    code: null,
    fits: [],
  })) as { itemId: string };
  await act(counter, 'inventory')('countStock', { counts: [{ itemId, counted: 3 }], note: null });
  const photos = [];
  for (const slot of ['front', 'back', 'left', 'right', 'top', 'bottom']) {
    photos.push({ slot, label: null, ref: await photo(counter) });
  }
  const { ticketId } = (await act(counter, 'repair')('openTicket', {
    customer: { name: 'Yakobus Mandowen', phone: '0813-4455-6677' },
    device: { brand: 'Xiaomi', model: 'Redmi Note 10', color: 'Hitam', imei: '' },
    complaint: 'Layar bergaris',
    checklist: [],
    peripherals: [],
    quoteLines: [{ kind: 'part', description: 'Ganti LCD', amount: 700_000 }],
    repairTypes: [],
    photos,
    downPayment: 0,
  })) as { ticketId: string };
  const { ticketNumber } = (await read(counter, 'repair', 'getTicket', { ticketId }))[0] as {
    ticketNumber: string;
  };
  await settle(counter);

  // The technician starts the work at the bench, then the bench loses its internet.
  const bench = await rig.openDevice('HP Teknisi');
  await until(
    async () => (await bench.state()).session?.users ?? [],
    (users) => users.some((user) => user.id === technician),
    'the technician to reach the bench phone',
  );
  await settle(bench);
  await signIn(bench, technician, TECH_PIN);
  const tech = (module: string) => act(bench, module);
  await tech('repair')('claimTicket', { ticketId });
  await tech('repair')('startWork', { ticketId, beforePhotos: [await photo(bench)] });
  await settle(bench);
  await bench.setOnline(false);

  // The owner cancels at the counter; a moment later, by the clock, the bench takes the LCD.
  await act(counter, 'repair')('cancelTicket', {
    ticketId,
    reason: 'Pelanggan batal, harga terlalu mahal',
    fee: 0,
  });
  await settle(counter);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await tech('inventory')('takePart', {
    itemId,
    qty: 1,
    use: { kind: 'repair_ticket', id: ticketId, label: ticketNumber },
  });
  await tech('repair')('markRepaired', { ticketId, afterPhotos: [await photo(bench)] });
  await bench.setOnline(true);
  await settle(bench);
  await settle(counter);

  // The cancel stands: the finish is refused. The take is not: the LCD left the shelf.
  const refused = (await bench.state()).sync!.rejected.map((one) => one.type);
  expect(refused).not.toContain('inventory.item_taken');
  expect(refused).toContain('repair.marked_repaired');
  for (const device of [counter, bench]) {
    const item = (await read(device, 'inventory', 'getItem', { itemId }))[0]!;
    expect(Number(item['onHand'])).toBe(2);
  }
  const servisan = (await read(counter, 'repair', 'getTicket', { ticketId }))[0]!;
  expect(servisan['outcome']).toBe('cancelled');

  // The owner hears of it on the servisan, once.
  const flagged = await sql<{ entityId: string; status: string }>`
    SELECT entity_id AS "entityId", status FROM conflicts
    WHERE tenant_id = ${lane.tenantId} AND conflict_key = 'repair_ticket.part_after_cancel'
  `.execute(running.server.db);
  expect(flagged.rows).toEqual([{ entityId: ticketId, status: 'surfaced' }]);
}, 300_000);
