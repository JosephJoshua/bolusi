// What a customer really paid the last time for the same phone and repair, shown while a price is
// typed: only a servisan that went home repaired, paid in full, for exactly these repairs counts.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { lastPaid, type LastPaid, type RepairAsked } from '../src/repair/last-paid.js';
import {
  accessoriesBack,
  intake,
  openRepairHarness,
  type RepairHarness,
} from './support/repair-harness.js';

const SCREEN: readonly RepairAsked[] = [{ repairType: 'screen', grade: 'original' }];

let h: RepairHarness;
beforeEach(async () => {
  h = await openRepairHarness(7601);
});
afterEach(async () => h.close());

async function customer(name: string, phone: string): Promise<string> {
  const made = (await h.run('registerCustomer', { name, phone }, h.cashierId)) as {
    customerId: string;
  };
  return made.customerId;
}

/** A servisan taken in and repaired, then handed over with `paid` in cash; null leaves it here. */
async function servisan(
  customerId: string,
  price: number,
  paid: number | null,
  { model = 'Galaxy A14', repairTypes = ['screen'] } = {},
): Promise<string> {
  const { ticketId } = (await h.run(
    'openTicket',
    intake(h, {
      customer: { customerId },
      device: { ...intake(h).device, brand: 'Samsung', model },
      repairTypes,
      quoteLines: [{ kind: 'part', description: 'Servis', amount: price }],
    }),
    h.cashierId,
  )) as { ticketId: string };
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(20)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(21)] }, h.technicianId);
  if (paid === null) return ticketId;
  await h.run(
    'returnDevice',
    {
      ticketId,
      handoverPhoto: h.photo(7),
      signature: h.photo(8),
      checklist: accessoriesBack(),
      payments: paid > 0 ? [{ account: 'cash', amount: paid }] : [],
      ...(paid < price ? { unpaidReason: 'Masuk bon' } : {}),
    },
    h.ownerId,
  );
  return ticketId;
}

function ask(customerId: string, repairs = SCREEN, model = 'Galaxy A14'): Promise<LastPaid | null> {
  const runtime = {
    query: (name: never, input: never) => h.query(name, input, h.cashierId),
    money: { query: (name: never, input: never) => h.moneyQuery(name, input, h.cashierId) },
  };
  return lastPaid(runtime as never, { customerId, brand: 'Samsung', model, repairs });
}

test('says the newest servisan the customer paid in full, never another customer’s', async () => {
  const konter = await customer('Konter Maju', '081234567890');
  const other = await customer('Orang Lain', '081299990000');
  expect(await ask(konter)).toBeNull();
  await servisan(konter, 450_000, 450_000);
  await servisan(konter, 430_000, 430_000);
  await servisan(other, 700_000, 700_000);
  // Still here, and taken home unpaid: nobody paid those yet.
  await servisan(konter, 500_000, null);
  await servisan(konter, 520_000, 100_000);
  expect(await ask(konter)).toMatchObject({ amount: 430_000 });
  expect(await ask(other)).toMatchObject({ amount: 700_000 });
});

test('only exactly the same repairs on exactly the same phone', async () => {
  const konter = await customer('Konter Maju', '081234567890');
  await servisan(konter, 600_000, 600_000, { repairTypes: ['screen', 'battery'] });
  await servisan(konter, 900_000, 900_000, { model: 'Galaxy A54' });
  expect(await ask(konter)).toBeNull();
  expect(await ask(konter, [{ repairType: 'screen', grade: 'oem' }])).toBeNull();
  const both = [{ repairType: 'battery', grade: 'original' }, ...SCREEN];
  expect(await ask(konter, both)).toMatchObject({ amount: 600_000 });
  expect(await ask(konter, SCREEN, 'galaxy a54')).toMatchObject({ amount: 900_000 });
});

test('a bill lowered after it was paid counts at what the customer kept paying', async () => {
  const konter = await customer('Konter Maju', '081234567890');
  const id = await servisan(konter, 450_000, 450_000);
  const document = { kind: 'repair.ticket', id, label: 'S-1' };
  const lower = { document, amount: 50_000, reason: 'Harga konter' };
  await h.money('reduceCharge', lower, h.ownerId);
  // The store still owes the 50.000 back, so what was really paid is not settled.
  expect(await ask(konter)).toBeNull();
  await h.money('refund', { ...lower, account: 'cash' }, h.ownerId);
  expect(await ask(konter)).toMatchObject({ amount: 400_000 });
});
