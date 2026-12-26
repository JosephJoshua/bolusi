// Who is found where customers are searched: the list, "Gabungkan data ganda" (which also offers the
// likely ones by itself) and "Perlu dihubungi".
import { NO_SYNONYMS } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { customersFound, followUpsMatching, foundOutside } from '../src/sales/customer-page.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { joinCandidates } from '../src/sales/join-customers.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

interface Row {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly joined: readonly { readonly id: string; readonly name: string; readonly phone: null }[];
}
const row = (id: string, name: string, phone: string | null = null, other?: string): Row => ({
  id,
  name,
  phone,
  joined: other === undefined ? [] : [{ id: `${id}2`, name: other, phone: null }],
});
const customer = row('me', 'Pak Yohanis Wenda', '0812-3456-7890');
const rows = [
  customer,
  row('family', 'Markus Wenda'),
  row('short', 'Yohanis'),
  row('title', 'Pak Budi', '081122223333'),
  row('name', 'yohanis wenda', '085298765432'),
  row('phone', 'Istri Yohan', '+62 812 3456 7890'),
  row('joined', 'Debora Yoku', '081344445555', 'Mama Ester'),
];
const ids = (text: string) => joinCandidates(rows, customer, text, NO_SYNONYMS).map(({ id }) => id);

test('the same number comes first, then the closest name, never a shared family name or title', () => {
  expect(ids('')).toEqual(['phone', 'name', 'short']);
});

test('typing finds anybody else by name or number', () => {
  expect(ids('pak budi')).toEqual(['title']);
  expect(ids('0852-9876')).toEqual(['name']);
  expect(ids('nobody')).toEqual([]);
});

test('typing finds them as the customer list does: +62, a typo, words swapped, a joined name', () => {
  expect(ids('+62 852-9876-5432')).toEqual(['name']);
  expect(ids('6285298765432')).toEqual(['name']);
  expect(ids('markos')).toContain('family');
  expect(ids('yoku debora')).toEqual(['joined']);
  expect(ids('mama ester')).toEqual(['joined']);
  // A digit beside a name is no search of every number holding it.
  expect(ids('budi 2')).toEqual([]);
});

describe('the customer list', () => {
  const found = (text: string) => customersFound(rows, text, NO_SYNONYMS).map(({ id }) => id);

  test('finds a number still being typed, however it starts', () => {
    for (const typed of ['0852', '+62852', '62852', '+62 852 98', '85298'])
      expect(found(typed), typed).toEqual(['name']);
    expect(found('5432')).toEqual(['name']);
  });

  test('says when only customers outside the narrowed list match', () => {
    const outside = (which: 'all' | 'owing', text: string) =>
      foundOutside(rows, which, text, NO_SYNONYMS);
    expect(outside('owing', 'debora')).toBe(
      'Tidak ada yang cocok di Belum lunas. 1 pelanggan lain cocok.',
    );
    expect(outside('owing', 'nobody')).toBeNull();
    expect(outside('owing', ' ')).toBeNull();
    expect(outside('all', 'debora')).toBeNull();
  });
});

test('Perlu dihubungi keeps its order and finds a servisan under a joined record', () => {
  const due = ['joined2', 'title', 'name'].map((customerId) => ({ customerId }));
  const found = (text: string, customers: typeof rows | null = rows) =>
    followUpsMatching(due, customers, text, NO_SYNONYMS).map((one) => one.customerId);
  expect(found('')).toEqual(['joined2', 'title', 'name']);
  expect(found('mama ester')).toEqual(['joined2']);
  expect(found('+62811')).toEqual(['title']);
  expect(found('wenda yohanis')).toEqual(['name']);
  expect(found('budi 2')).toEqual([]);
});
