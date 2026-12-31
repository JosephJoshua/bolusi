// The one-time file of a store's old servisan (docs/production.md, "Old servisan"): what is taken
// over, what is left out, and that no phone or repair is guessed. All of it is made up.
import { describe, expect, it } from 'vitest';

import { readOldFile } from './file.js';
import { phoneFinder, repairTypesIn, saysEnteredTwice } from './words.js';

const CATALOG = [
  { brand: 'Vivo', model: 'Y12' },
  { brand: 'Samsung', model: 'Galaxy A03' },
  { brand: 'Xiaomi', model: 'Redmi Note 10' },
  { brand: 'Apple', model: 'iPhone 11' },
  { brand: 'Realme', model: 'C21Y' },
];
const at = (day: string, time = '10:00'): number => Date.parse(`${day}T${time}:00+09:00`);
const line = (over: object = {}): string =>
  JSON.stringify({
    number: '1',
    enteredAt: at('2026-12-01'),
    returnedAt: null,
    status: 'Jadi (Belum diambil)',
    customerName: 'MARKUS',
    phone: '-',
    device: 'VV Y12 ',
    repair: 'GANTI LAYAR+ TCAS ',
    condition: '',
    note: '',
    technician: 'Tono',
    takenBy: 'Sari',
    price: 300_000,
    downPayment: 0,
    parts: [],
    ...over,
  });
const read = (...lines: string[]) => readOldFile(`${lines.join('\n')}\n`, '2027-01-05', CATALOG);

describe('the words of the old system', () => {
  it.each([
    ['GANTI LAYAR+ TCAS ', ['chargingPort', 'screen']],
    ['LCD+TS', ['screen']],
    ['GNTI BATT', ['battery']],
    ['GANTI LCD DAN BATERAI', ['battery', 'screen']],
    ['ON/OFF VOL', ['buttons']],
    ['SOFWARE POLA', ['unlock']],
    // Something else was done as well, at a price of its own, or nothing says what.
    ['LAYAR + BD', null],
    ['SERVICE ULANG LAYAR', null],
    ['PERBAIAKN', null],
    ['', null],
  ])('%s', (text, types) => {
    expect(repairTypesIn(text)).toEqual(types);
  });

  it('finds a phone however it is shortened, and none it is not sure of', () => {
    const find = phoneFinder(CATALOG);
    expect(
      ['VV Y12', 'VIVO Y12 ', 'SAM A03', 'REDMI NOTE 10', 'IP 11', 'RL C21Y'].map(find),
    ).toEqual([CATALOG[0], CATALOG[0], CATALOG[1], CATALOG[2], CATALOG[3], CATALOG[4]]);
    expect(['Y12', 'VV Y12S', 'SAM', ''].map(find)).toEqual([null, null, null, null]);
    expect(phoneFinder([...CATALOG, { brand: 'Vivo', model: 'Y 12' }])('VV Y12')).toBeNull();
  });

  it('knows an entry made twice from a real reason', () => {
    expect(['KETAMBAH 2X', 'ketekan dua kali', 'DOBEL'].map(saysEnteredTwice)).toEqual([
      true,
      true,
      true,
    ]);
    expect(['MESIN MATI', 'SUDAH 2 KALI SERVIS', 'KENA AIR 2 HARI'].some(saysEnteredTwice)).toBe(
      false,
    );
  });
});

describe('a file', () => {
  it('keeps the words, and what Bolusi calls them beside', () => {
    const { repairs } = read(
      line({ status: 'Jadi (Sudah diambil)', returnedAt: at('2026-12-01', '09:59') }),
      line({ number: '2', status: 'Tidak jadi (Belum diambil)', note: 'KETAMBAH 2X', price: 0 }),
      line({ number: '3', status: 'Pending', note: 'KETAMBAH 2X' }),
    );
    expect(repairs[0]).toMatchObject({
      device: 'VV Y12',
      brand: 'Vivo',
      model: 'Y12',
      repairTypes: ['chargingPort', 'screen'],
      status: 'done',
      // Never collected before it was taken in.
      returnedAt: at('2026-12-01'),
    });
    expect(repairs.map((one) => [one.status, one.enteredTwice])).toEqual([
      ['done', false],
      ['cancelled', true],
      ['open', false],
    ]);
  });

  it('leaves out what was entered from the first day in Bolusi on', () => {
    const { repairs, after } = read(
      line({ enteredAt: at('2027-01-04', '23:59') }),
      line({ number: '2', enteredAt: at('2027-01-05', '00:00') }),
    );
    expect(repairs.map((one) => one.number)).toEqual(['1']);
    expect(after).toBe(1);
  });

  it('is refused whole for one bad line, without telling what is in it', () => {
    expect(() => read(line(), line())).toThrow('line 2: its number is in the file twice');
    expect(() => read(line({ status: 'MARKUS' }))).toThrow(/^line 1: status(?!.*MARKUS)/);
    // The passcode column must never come along.
    expect(() => read(line({ passcode: '1234' }))).toThrow(/^line 1(?!.*1234)/);
    expect(() => readOldFile(line(), '2027-13-40', CATALOG)).toThrow('is no day');
  });
});
