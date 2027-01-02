// What a screen says of customers easily taken for one another: another who already has the number
// typed, two of one name and number at intake, and whose bon limit holds after joining them.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, describe, expect, test } from 'vitest';

import { alikeCustomers, alikeFacts } from '../src/repair/alike-customers.js';
import type { CustomerListRow } from '../src/sales/customers.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { joinAsk } from '../src/sales/join-customers.js';
import { numberHolders } from '../src/sales/number-holder.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const NOW = Date.UTC(2026, 11, 16, 3);
const customer = (id: string, over: Partial<CustomerListRow> = {}): CustomerListRow => ({
  id,
  name: 'Yohanis Wenda',
  phone: '081234567890',
  categoryId: 'umum',
  repairs: 1,
  purchases: 0,
  lastAt: NOW,
  lastRepairAt: NOW,
  bonOwed: 0,
  owed: 0,
  bonLimit: 0,
  deposit: 0,
  joined: [],
  ...over,
});
const plain = (text: string): string => text.replace(/[\u00a0\u2060]/g, ' ');

describe('another customer who has the number', () => {
  const rows = [
    customer('a', { name: 'Yohanis' }),
    customer('b', {
      name: 'Markus',
      phone: '085211112222',
      joined: [{ id: 'b2', name: 'Pak Markus', phone: '+62 813 0000 1111' }],
    }),
  ];

  const held = (phone: string, exceptId: string | null = null) =>
    numberHolders(rows, phone, exceptId).map((one) => one.id);

  test('is found however the number is written, and under a record joined into theirs', () => {
    expect(held('+62 812-3456-7890')).toEqual(['a']);
    expect(held('0813 0000 1111')).toEqual(['b']);
  });

  test('is nobody for their own number, a number nobody has, or none typed', () => {
    expect(held('081234567890', 'a')).toEqual([]);
    expect(held('081299999999')).toEqual([]);
    expect(numberHolders([customer('c', { phone: null })], '', null)).toEqual([]);
  });

  test('is everybody who shares it', () => {
    const family = [...rows, customer('c', { name: 'Debora' })];
    expect(numberHolders(family, '081234567890', null).map((one) => one.id)).toEqual(['a', 'c']);
  });
});

describe('customers of one name and number at intake', () => {
  test('are told apart, while a shared number or a shared name alone is not alike', () => {
    const rows = [
      customer('a'),
      customer('b', { name: 'yohanis  wenda', phone: '+62 812 3456 7890' }),
      customer('wife', { name: 'Maria Wenda' }),
      customer('namesake', { phone: '085211112222' }),
      customer('none'),
    ];
    expect(alikeCustomers(rows.slice(0, 4)).map(({ id }) => id)).toEqual(['a', 'b']);
    expect(
      alikeCustomers([customer('x', { phone: null }), customer('y', { phone: null })]),
    ).toHaveLength(2);
  });

  test('show what they owe and may owe only to who may read it', () => {
    const row = customer('a', { owed: 350_000, bonLimit: 2_000_000 });
    const shown = plain(alikeFacts(row, true));
    expect(shown).toContain('Rp 350.000');
    expect(shown).toContain('Rp 2.000.000');
    const hidden = plain(alikeFacts(row, false));
    expect(hidden).not.toContain('Rp');
    expect(hidden).not.toBe('');
    // One fact a line: a line that wraps never ends in a hanging "·".
    expect(shown.split('\n')).toHaveLength(3);
    expect(shown).not.toContain('·');
  });
});

describe('the bon limit when two records are joined', () => {
  const ask = (mine: number, other: number) =>
    joinAsk(
      customer('a', { name: 'Yohanis', bonLimit: mine }),
      customer('b', { name: 'Markus', bonLimit: other }),
    );
  const effect = (mine: number, other: number): string => plain(ask(mine, other).effect);

  test('each fact stands on its own line, with the one limit that applies', () => {
    expect(effect(500_000, 2_000_000).split('\n')).toEqual([
      'Servisan, pembelian, bon, dan titipan pindah ke Yohanis.',
      'Batas bon Yohanis yang berlaku: Rp 500.000.',
      'Bisa dipisahkan lagi.',
    ]);
  });

  test('says when the limit is lost, and nothing when neither had one', () => {
    expect(plain(ask(0, 2_000_000).losesBon ?? '')).toBe(
      'Setelah digabung, Yohanis tidak boleh bon.',
    );
    expect(ask(0, 0).losesBon).toBeNull();
    expect(effect(0, 0)).not.toMatch(/boleh bon|batas bon/i);
  });
});
