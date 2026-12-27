// The note staff keep on a customer: one text whichever record of theirs it was written on, changed at
// any counter and read by technicians, who cannot change it.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { DomainError } from '@bolusi/core';

import type { CustomerNoteRow } from '../src/repair/customer-note.js';
import type { CustomerRow } from '../src/sales/customers.js';

import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

let h: RepairHarness;
let kept: string;
let twice: string;

const register = async (name: string): Promise<string> =>
  ((await h.run('registerCustomer', { name, phone: null }, h.cashierId)) as { customerId: string })
    .customerId;
const note = (customerId: string, text: string, by = h.cashierId) =>
  h.run('noteCustomer', { customerId, note: text }, by);
const read = async (customerId: string, by = h.cashierId): Promise<string | null | undefined> =>
  ((await h.query('customerNote', { customerId }, by)).rows as CustomerNoteRow[])[0]?.note;

beforeEach(async () => {
  h = await openRepairHarness(91);
  kept = await register('Yohanis Kogoya');
  twice = await register('Pak Yohanis');
});
afterEach(() => h.close());

describe('the note on a customer', () => {
  test('is written, changed and taken away at the counter', async () => {
    expect(await read(kept)).toBeNull();
    await note(kept, '  Minta ditelepon sore  ');
    expect(await read(kept, h.technicianId)).toBe('Minta ditelepon sore');
    expect(await read(twice)).toBeNull();
    await expect(note(kept, 'Minta ditelepon sore')).rejects.toThrow(DomainError);
    await note(kept, '');
    expect(await read(kept)).toBeNull();
  });

  test('of joined records can be longer than one is typed, and still changed', async () => {
    await note(kept, 'a'.repeat(500));
    await note(twice, 'b'.repeat(500));
    await h.run('joinCustomers', { customerId: twice, into: kept }, h.managerId);
    const both = (await read(kept)) ?? '';
    expect(both).toHaveLength(1001);
    await note(kept, `${both}!`);
    expect(await read(kept)).toBe(`${both}!`);
  });

  test('does not count as a change of their name or number', async () => {
    await note(kept, 'Suka menawar');
    const [row] = (await h.salesQuery('customer', { customerId: kept }, h.ownerId))
      .rows as CustomerRow[];
    expect(row?.updatedAt).toBeNull();
  });

  test('is changed only by who takes phones in, and only for a customer who is there', async () => {
    await expect(note(kept, 'Suka menawar', h.technicianId)).rejects.toThrow(DomainError);
    await expect(note(h.tenantId, 'Suka menawar')).rejects.toThrow(DomainError);
    expect(await read(kept)).toBeNull();
  });

  test('of a customer recorded twice is one text, on the record kept', async () => {
    await note(kept, 'Suka menawar');
    await note(twice, 'Minta ditelepon sore');
    await h.run('joinCustomers', { customerId: twice, into: kept }, h.managerId);
    expect(await read(twice)).toBe('Suka menawar\nMinta ditelepon sore');
    await note(twice, 'Minta ditelepon pagi');
    expect(await read(kept)).toBe('Minta ditelepon pagi');
    await h.run('separateCustomer', { customerId: twice }, h.managerId);
    expect(await read(kept)).toBe('Minta ditelepon pagi');
    expect(await read(twice)).toBeNull();
  });
});
