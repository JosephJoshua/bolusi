import { describe, expect, test } from 'vitest';

import { formatNik, isNik, nikDigits, isOtherName, readKtpLines } from '../src/sales/ktp.js';

// Every number and name here is made up.
const NIK = '9271011203900001';

describe('isNik', () => {
  test('takes a man and a woman (day plus 40)', () => {
    expect(isNik(NIK)).toBe(true);
    expect(isNik('9271015203900001')).toBe(true);
  });

  test.each([
    ['too short', '927101120390001'],
    ['letters', '92710112039O0001'],
    ['province under 11', '0971011203900001'],
    ['day 32', '9271013203900001'],
    ['day 72', '9271017203900001'],
    ['month 13', '9271011213900001'],
    ['serial 0000', '9271011203900000'],
  ])('refuses %s', (_why, nik) => {
    expect(isNik(nik)).toBe(false);
  });
});

test('a NIK reads in fours, and typing keeps its digits', () => {
  expect(formatNik(NIK)).toBe('9271 0112 0390 0001');
  expect(nikDigits('9271 0112-0390 0001 99')).toBe(NIK);
});

describe('readKtpLines', () => {
  test('labels and values on the same lines', () => {
    expect(
      readKtpLines([
        'PROVINSI PAPUA BARAT DAYA',
        'KOTA SORONG',
        `NIK : ${NIK}`,
        'Nama : YOHANIS CONTOH, S.PD',
        'Tempat/Tgl Lahir : SORONG, 12-03-1990',
      ]),
    ).toEqual({ nik: NIK, name: 'YOHANIS CONTOH, S.PD' });
  });

  test('labels first, then the values as a second column', () => {
    expect(
      readKtpLines([
        'KOTA SORONG',
        'NIK',
        'Nama',
        'Tempat/Tgl Lahir',
        'Alamat',
        `: ${NIK}`,
        ": MARIA D'CONTOH",
        ': SORONG, 12-03-1990',
      ]),
    ).toEqual({ nik: NIK, name: "MARIA D'CONTOH" });
  });

  test('puts right letters read for digits', () => {
    expect(readKtpLines(['NIK : 927l0112O39OOOO1']).nik).toBe(NIK);
  });

  test('gives nothing for what is not there: no guess from a heading, a birth date or other text', () => {
    expect(readKtpLines(['KOTA SORONG', 'Nama', 'KARTU BELANJA', '081234567890'])).toEqual({
      nik: null,
      name: null,
    });
    expect(readKtpLines(['NIK : 9271013203900001']).nik).toBeNull();
  });
});

test('a KTP that shares no word with the customer is said to be someone else’s', () => {
  expect(isOtherName('YOHANIS WENDA', 'Pak Yohan')).toBe(false);
  expect(isOtherName('YOHANIS WENDA', 'wenda')).toBe(false);
  expect(isOtherName('JOSÉ MARIA', 'Jose')).toBe(false);
  expect(isOtherName('YOHANIS CONTOH', 'Agustina Rumbiak')).toBe(true);
  // Nothing to compare yet.
  expect(isOtherName('', 'Agustina Rumbiak')).toBe(false);
});
