// Something the shop broke during a repair, through the real runtime: the counter or a technician
// writes it down while the phone is in the store, the latest word stands, and no customer sees it.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import { REPAIR_OP } from '../src/repair/constants.js';
import { readCustomerStatus } from '../src/repair/customer-status.js';
import { shopDamage } from '../src/repair/shop-damage.js';
import {
  intake,
  openRepairHarness,
  paidHandover,
  type RepairHarness,
} from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function opened(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  const read = async () => (await h.query('getTicket', { ticketId }, h.cashierId)).rows[0];
  const set = (
    damage: { what: string; cost: number | null } | null,
    userId: string = h.technicianId,
  ) => h.run('setShopDamage', { ticketId, damage }, userId);
  return { h, ticketId, read, set };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => new Error('expected a refusal, but the call resolved'),
    (e: unknown) => e,
  );
  if (!(err instanceof DomainError)) throw err;
  return refusalKeyOf(err) ?? err.code;
}

const CABLE = { what: 'Kabel layar putus', cost: null };

describe('something the shop broke', () => {
  test('the latest word stands, with who said it; null takes it away', async () => {
    const { h, read, set } = await opened(6801);
    await set(CABLE);
    expect(shopDamage(await read())).toMatchObject(CABLE);
    await set({ ...CABLE, cost: 150_000 }, h.cashierId);
    expect(shopDamage(await read())).toMatchObject({ what: CABLE.what, cost: 150_000 });
    expect(await refusal(set({ ...CABLE, cost: 150_000 }))).toBe('VALIDATION_FAILED');
    await set(null);
    expect(shopDamage(await read())).toBeNull();
    // Every word of it stays in the history.
    const said = (await read()).events.filter(
      (event: { kind: string }) => event.kind === REPAIR_OP.shopDamageSet,
    );
    expect(said).toHaveLength(3);
  });

  test('it changes no price, and nothing about it reaches the customer’s page', async () => {
    const { h, ticketId, read, set } = await opened(6802);
    const before = await read();
    await set({ ...CABLE, cost: 150_000 });
    const after = await read();
    expect(after.quoteTotal).toBe(before.quoteTotal);
    const page = await readCustomerStatus(
      h.db as never,
      { tenantId: h.tenantId, storeId: h.storeId, ticketId },
      'Toko',
      h.now(),
    );
    expect(page.kind).toBe('found');
    expect(JSON.stringify(page)).not.toContain('Kabel');
  });

  test('neither once the phone went home, nor by somebody who only reads', async () => {
    const { h, ticketId, set } = await opened(6803);
    expect(await refusal(set(CABLE, h.zeroUserId))).toBe('PERMISSION_DENIED');
    await h.run('cancelTicket', { ticketId, reason: 'Batal', fee: 0 }, h.storeOwnerId);
    // Often noticed only as the phone is put back together.
    await set(CABLE);
    await h.run('returnDevice', (await paidHandover(h, ticketId)) as never, h.cashierId);
    expect(await refusal(set(null))).toBe('repair.refusal.returned');
  });
});
