// Which records "Gabungkan data ganda" offers as the same person.
import { expect, test } from 'vitest';

import { joinCandidates } from '../src/sales/join-customers.js';

const row = (id: string, name: string, phone: string | null = null) => ({ id, name, phone });
const customer = row('me', 'Pak Yohanis Wenda', '0812-3456-7890');
const rows = [
  customer,
  row('family', 'Markus Wenda'),
  row('short', 'Yohanis'),
  row('title', 'Pak Budi'),
  row('name', 'yohanis wenda', '085298765432'),
  row('phone', 'Istri Yohan', '+62 812 3456 7890'),
];
const ids = (text: string) => joinCandidates(rows, customer, text).map(({ id }) => id);

test('the same number comes first, then the closest name, never a shared family name or title', () => {
  expect(ids('')).toEqual(['phone', 'name', 'short']);
});

test('typing finds anybody else by name or number', () => {
  expect(ids('pak')).toEqual(['title']);
  expect(ids('0852-9876')).toEqual(['name']);
  expect(ids('nobody')).toEqual([]);
});
