import { describe, expect, it } from 'vitest';

import { goodsMatcher, rupiahIn } from './price-match.js';

const goods = [
  'LCD Samsung A14 OEM',
  'LCD Samsung A15 OEM',
  'LCD iPhone 11',
  'LCD iPhone 11 Pro Max',
  'Baterai iPhone 11',
  'LCD Xiaomi Redmi Note 10',
  'LCD Xiaomi Redmi Note 10 Pro',
  'Tempered Glass Samsung A14',
  'Charger Samsung 25W',
  'LCD Samsung A55',
  'Baterai Samsung A55',
  'Konektor cas Samsung A55',
  'LCD iPhone X',
  'LCD Xiaomi Redmi 9',
  'Tempered Glass Oppo A3',
].map((name) => ({ id: name, name, codes: name === 'Charger Samsung 25W' ? ['8801643'] : [] }));
const match = goodsMatcher(goods);

describe('a row of a price list', () => {
  it.each([
    ['LCD SAMSUNG A14 OEM', 'LCD Samsung A14 OEM'],
    ['Samsung A 14 LCD oem 1 pcs', 'LCD Samsung A14 OEM'],
    ['LCD IPHONE11', 'LCD iPhone 11'],
    ['lcd iphone 11 pro max', 'LCD iPhone 11 Pro Max'],
    ['Batre iPhone 11', 'Baterai iPhone 11'],
    ['LCD Xiaomi Redmi Note 10 Pro', 'LCD Xiaomi Redmi Note 10 Pro'],
    ['LCD iPhone 11 ProMax', 'LCD iPhone 11 Pro Max'],
    ['LCD ip11 pm', 'LCD iPhone 11 Pro Max'],
    ['LCD Redmi Note 10Pro', 'LCD Xiaomi Redmi Note 10 Pro'],
    ['LCD Samsung A55 hitam', 'LCD Samsung A55'],
    ['8801643 Travel adaptor', 'Charger Samsung 25W'],
  ])('%s is %s', (row, id) => {
    expect(match(row)).toEqual({ id, sure: true });
  });

  it.each([
    // The grade is not said, or is another.
    ['LCD Samsung A14', 'LCD Samsung A14 OEM'],
    // A model of two phones.
    ['LCD iPhone 11 / XR 6.1', 'LCD iPhone 11'],
    // One maker's list leaves its name out, and says the colour.
    ['LCD A15 hitam', 'LCD Samsung A15 OEM'],
    // Oppo has an A55 too.
    ['LCD A55', 'LCD Samsung A55'],
    // Another part, or in another condition, by its first or last word.
    ['Kaca LCD Samsung A55', 'LCD Samsung A55'],
    ['Fleksibel LCD Samsung A55', 'LCD Samsung A55'],
    ['Tutup Baterai Samsung A55', 'Baterai Samsung A55'],
    ['LCD Samsung A55 copotan', 'LCD Samsung A55'],
    ['LCD Samsung A55 GX', 'LCD Samsung A55'],
    ['LCD Xiaomi 9', 'LCD Xiaomi Redmi 9'],
    // The price of ten.
    ['Tempered Glass Oppo A3 isi 10 pcs', 'Tempered Glass Oppo A3'],
  ])('%s is only maybe %s', (row, id) => {
    expect(match(row)).toEqual({ id, sure: false });
  });

  it.each([
    'LCD Samsung A16 OEM',
    'LCD Oppo A57',
    'LCD Oppo A55',
    'LCD iPhone XR',
    'LCD Realme 9',
    'LCD Xiaomi Poco 9',
    'LCD Samsung A55 S',
    'LCD iPhone 12',
    'Konektor cas Samsung A14',
    'Backdoor iPhone 11',
    'Obeng set',
    '',
  ])('"%s" is none of ours', (row) => {
    expect(match(row)).toBeNull();
  });
});

describe('a price as written', () => {
  it.each([
    ['185000', 185_000],
    ['Rp 1.250.000,-', 1_250_000],
    ['Rp. 185.000', 185_000],
    ['1,250,000', 1_250_000],
    ['1.250.000,50', 1_250_001],
    ['450rb', 450_000],
    ['1,5 jt', 1_500_000],
    ['185.000/pcs', 185_000],
    ['12500.5', 12_501],
    ['IDR 90000', 90_000],
    ['Rp 1 250 000', 1_250_000],
    ['@185.000', 185_000],
    ['185.000 net', 185_000],
    ['185.000*', 185_000],
  ])('%s', (cell, rupiah) => {
    expect(rupiahIn(cell)).toBe(rupiah);
  });

  it('leaves out the last zeros only when told so', () => {
    expect(rupiahIn('185', true)).toBe(185_000);
    expect(rupiahIn('185,5', true)).toBe(185_500);
    expect(rupiahIn('185', false)).toBe(185);
    expect(rupiahIn('185rb', true)).toBe(185_000);
  });

  it.each(['', '-', 'Harga', 'A14', '2026-12-20', '0', 'kosong', '12 bulan', '0812-3456-7890'])(
    '"%s" is none',
    (cell) => {
      expect(rupiahIn(cell)).toBeNull();
    },
  );
});
