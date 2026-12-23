// "Baca KTP": what is kept of a customer's KTP, who reads it back, and what is refused.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';

import type { CustomerKtpRow, CustomerRow } from '../src/sales/customers.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const NIK = '9271011203900001';

let h: RepairHarness;
afterEach(() => h.close());

async function customer(seed: number): Promise<string> {
  h = await openRepairHarness(seed);
  const { customerId } = (await h.run(
    'registerCustomer',
    { name: 'Yohanis', phone: '081234567890' },
    h.cashierId,
  )) as { customerId: string };
  return customerId;
}

const keep = (customerId: string, over: object = {}, userId = h.cashierId) =>
  h.sales(
    'keepCustomerKtp',
    { customerId, nik: NIK, name: 'YOHANIS CONTOH', photo: h.photo(1), ...over },
    userId,
  );

describe('Baca KTP', () => {
  test('the counter sees only that a KTP is kept; an owner sees it, a replaced one included', async () => {
    const customerId = await customer(71);
    const page = async (userId: string) =>
      (await h.salesQuery('customer', { customerId }, userId)).rows[0] as CustomerRow;
    expect((await page(h.cashierId)).ktpAt).toBeNull();

    await keep(customerId);
    await keep(customerId, { nik: '9271015203900002', name: 'MARIA CONTOH', photo: h.photo(2) });

    const seen = await page(h.cashierId);
    expect(seen.ktpAt).toEqual(expect.any(Number));
    expect(seen.name).toBe('Yohanis');
    expect(JSON.stringify(seen)).not.toContain('9271');
    await expect(h.salesQuery('customerKtp', { customerId }, h.cashierId)).rejects.toThrow(
      DomainError,
    );

    const kept = (await h.salesQuery('customerKtp', { customerId }, h.storeOwnerId))
      .rows as CustomerKtpRow[];
    expect(kept.map((row) => [row.nik, row.name, row.recordedBy])).toEqual([
      ['9271015203900002', 'MARIA CONTOH', h.cashierId],
      [NIK, 'YOHANIS CONTOH', h.cashierId],
    ]);
    expect(kept[0]?.photo?.mediaId).toEqual(expect.any(String));
  });

  test('a KTP kept under a record joined into another shows on the one page of theirs', async () => {
    const twice = await customer(74);
    await keep(twice);
    const { customerId } = (await h.run(
      'registerCustomer',
      { name: 'Yohanis K.', phone: '085298765432' },
      h.cashierId,
    )) as { customerId: string };
    await h.run('joinCustomers', { customerId: twice, into: customerId }, h.managerId);
    const page = (await h.salesQuery('customer', { customerId }, h.ownerId)).rows[0] as CustomerRow;
    expect(page.ktpAt).toEqual(expect.any(Number));
    expect((await h.salesQuery('customerKtp', { customerId }, h.ownerId)).rows).toHaveLength(1);
  });

  test('a number no KTP carries is refused, and nothing is kept', async () => {
    const customerId = await customer(72);
    const refused = await keep(customerId, { nik: '9271013203900001' }).then(
      () => null,
      (error: unknown) => refusalKeyOf(error),
    );
    expect(refused).toBe('sales.refusal.wrongNik');
    expect((await h.salesQuery('customerKtp', { customerId }, h.ownerId)).rows).toEqual([]);
    const page = (await h.salesQuery('customer', { customerId }, h.ownerId)).rows[0] as CustomerRow;
    expect(page.ktpAt).toBeNull();
  });

  test('someone who does not sell keeps none, and none is kept for an unknown customer', async () => {
    const customerId = await customer(73);
    await expect(keep(customerId, {}, h.technicianId)).rejects.toThrow(DomainError);
    const refused = await keep(h.tenantId).then(
      () => null,
      (error: unknown) => refusalKeyOf(error),
    );
    expect(refused).toBe('sales.refusal.customerNotFound');
  });
});
