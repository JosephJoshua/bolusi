// "Mulai pakai Bolusi": the sheet of debts from before Bolusi, as a script or Excel writes it.
import { initI18n } from '@bolusi/i18n';
import { beforeAll, expect, test } from 'vitest';

import type { OpeningKasbonRow } from '../src/pay/queries.js';
import type { BillRow } from '../src/purchasing/bills/queries.js';
import type { SupplierRow } from '../src/purchasing/queries.js';
import { planOpeningRows, type OpeningLookups } from '../src/repair/opening-kit.js';
import { openingDay, openingKindOf, readOpeningSheet } from '../src/repair/opening-sheet.js';
import type { OpeningCustomerRow, SaleCustomerRow } from '../src/sales/queries.js';
import { csvText, readCsvRows } from '../src/shared/csv.js';

test('a CSV with semicolons, quotes and a BOM reads into rows', () => {
  expect(readCsvRows('﻿Jenis;Nama;Jumlah\r\nbon;"Toko ""Maju""; Sorong";150.000\r\n')).toEqual([
    ['Jenis', 'Nama', 'Jumlah'],
    ['bon', 'Toko "Maju"; Sorong', '150.000'],
  ]);
  expect(readCsvRows('a,b\n"line\nbreak",2')).toEqual([
    ['a', 'b'],
    ['line\nbreak', '2'],
  ]);
});

test('days are read day first, ISO, or as an Excel number', () => {
  expect(openingDay('2026-12-01')).toBe('2026-12-01');
  expect(openingDay('01/12/2026')).toBe('2026-12-01');
  expect(openingDay('1-2-26')).toBe('2026-02-01');
  expect(openingDay('46357')).toBe('2026-12-01');
  expect(openingDay('31/02/2026')).toBeNull();
  expect(openingDay('')).toBeUndefined();
});

test('kinds are read from the words people use, kasbon before bon', () => {
  expect(openingKindOf('Kasbon karyawan')).toBe('kasbon');
  expect(openingKindOf('Bon pelanggan')).toBe('bon');
  expect(openingKindOf('Titipan')).toBe('deposit');
  expect(openingKindOf('Utang supplier')).toBe('supplier');
  expect(openingKindOf('Piutang pelanggan')).toBe('bon');
  expect(openingKindOf('Piutang')).toBe('bon');
  expect(openingKindOf('lainnya')).toBeNull();
});

test('each row says the first thing that keeps it from being entered', () => {
  const sheet = readOpeningSheet(
    readCsvRows(
      [
        'Jenis,Nama,HP,No nota,Tanggal,Jumlah,Jatuh tempo,Cicilan,Catatan',
        'Utang supplier,CV Sumber Jaya,,SJ-0912,01/12/2026,"Rp 2.450.000",31/12/2026,,',
        'Bon,Yakobus Mandowen,0813-4455-6677,,,400000,20/12/2026,,Buku bon',
        'Titipan,Ruth Wanma,,,,150000,,,',
        'Kasbon,Maria Kambu,,,,750000,,800000,',
        'Utang supplier,Toko Lama,,,,100000,,,',
        'Bon,Pak Daud,0812,,,50000,,,',
        ',,,,,,,,',
        'Sewa,Pemilik,,,,1000000,,,',
      ].join('\n'),
    ),
  );
  expect(sheet.problem).toBeNull();
  expect(sheet.rows.map((row) => [row.row, row.kind, row.problem])).toEqual([
    [2, 'supplier', null],
    [3, 'bon', null],
    [4, 'deposit', 'noPhone'],
    [5, 'kasbon', 'installmentAboveAmount'],
    [6, 'supplier', 'noNota'],
    [7, 'bon', 'noDue'],
    [9, null, 'unknownKind'],
  ]);
  expect(sheet.rows[0]).toMatchObject({
    name: 'CV Sumber Jaya',
    nota: 'SJ-0912',
    date: '2026-12-01',
    due: '2026-12-31',
    amount: 2_450_000,
  });
  expect(sheet.rows[1]).toMatchObject({ phone: '0813-4455-6677', note: 'Buku bon' });
});

test('amounts typed the English way keep their thousands', () => {
  const sheet = readOpeningSheet(
    readCsvRows(
      [
        'Jenis,Nama,HP,No nota,Tanggal,Jumlah,Jatuh tempo,Cicilan,Catatan',
        'Bon,Yakobus Mandowen,0813-4455-6677,,,"250,000",20/12/2026,,',
        'Bon,Ruth Wanma,0812-1111-2222,,,"1,250,000.00",20/12/2026,,',
      ].join('\n'),
    ),
  );
  expect(sheet.rows.map((row) => row.amount)).toEqual([250_000, 1_250_000]);
});

test('a sheet without the Jenis and Jumlah headings is not read', () => {
  expect(readOpeningSheet([['Nama', 'Total']]).problem).toBe('noHeader');
  expect(readOpeningSheet([['Jenis', 'Jumlah']]).problem).toBe('noRows');
});

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const SHEET_HEADER = 'Jenis,Nama,HP,No nota,Tanggal,Jumlah,Jatuh tempo,Cicilan,Catatan';

function plan(lines: readonly string[], lookups: Partial<OpeningLookups> = {}) {
  const sheet = readOpeningSheet(readCsvRows([SHEET_HEADER, ...lines].join('\n')));
  if (sheet.problem !== null) throw new Error(sheet.problem);
  return planOpeningRows(
    sheet.rows,
    {
      suppliers: [],
      staff: [{ id: 'u-maria', name: 'Maria Kambu' }],
      openings: { bills: [], customers: [], kasbons: [] },
      customerByPhone: new Map(),
      ...lookups,
    },
    () => true,
  ).map((row) => [row.sheet.row, row.action, row.isNew]);
}

function savedAsOf(lines: readonly string[], lookups: Partial<OpeningLookups>) {
  const sheet = readOpeningSheet(readCsvRows([SHEET_HEADER, ...lines].join('\n')));
  return planOpeningRows(
    sheet.rows,
    {
      suppliers: [],
      staff: [],
      openings: { bills: [], customers: [], kasbons: [] },
      customerByPhone: new Map(),
      ...lookups,
    },
    () => true,
  ).map((row) => row.savedAs);
}

test('a sheet entered twice leaves what is already in Bolusi alone', () => {
  const lines = [
    'Utang supplier,CV Sumber Jaya,,SJ-0912,01/12/2026,2450000,31/12/2026,,',
    'Bon,Yakobus,+62 813-4455-6677,,,400000,20/12/2026,,',
    'Titipan,Ruth,0812 9988 7766,,,150000,,,',
    'Kasbon,maria kambu,,,,750000,,250000,',
  ];
  expect(plan(lines)).toEqual([
    [2, 'add', true],
    [3, 'add', true],
    [4, 'add', true],
    [5, 'add', false],
  ]);
  const customer = (id: string, name: string) => ({ id, name }) as SaleCustomerRow;
  expect(
    plan(lines, {
      suppliers: [{ name: 'CV Sumber Jaya' } as SupplierRow],
      openings: {
        bills: [
          { supplierName: 'cv sumber jaya', supplierRef: 'SJ-0912', status: 'open' } as BillRow,
        ],
        customers: [
          { kind: 'bon', customerId: 'c-yak', voidedAt: null } as OpeningCustomerRow,
          // A Titipan cancelled by mistake can be entered again.
          { kind: 'deposit', customerId: 'c-ruth', voidedAt: 5 } as OpeningCustomerRow,
        ],
        kasbons: [{ userId: 'u-maria', voidedAt: null } as OpeningKasbonRow],
      },
      customerByPhone: new Map([
        ['081344556677', customer('c-yak', 'Yakobus')],
        ['081299887766', customer('c-ruth', 'Ruth')],
      ]),
    }),
  ).toEqual([
    [2, 'exists', false],
    [3, 'exists', false],
    [4, 'add', false],
    [5, 'exists', false],
  ]);
});

test('the same debt twice in one sheet, or a stranger owed kasbon, is sent back to fix', () => {
  expect(
    plan([
      'Bon,Yakobus,0813-4455-6677,,,400000,20/12/2026,,',
      'Bon,Yakobus lagi,+6281344556677,,,100000,20/12/2026,,',
      'Kasbon,Orang Lain,,,,100000,,,',
    ]),
  ).toEqual([
    [2, 'add', true],
    [3, 'fix', false],
    [4, 'fix', false],
  ]);
});

test('a CSV saved by Excel on Windows still reads, not only UTF-8', () => {
  expect(csvText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
  expect(csvText(new TextEncoder().encode('Café'))).toBe('Café');
});

test('the separator is the one most lines hold, under a title or with commas in the prices', () => {
  expect(readCsvRows('Daftar harga\nLCD A15;185,000\nLCD A16;195,000')).toEqual([
    ['Daftar harga'],
    ['LCD A15', '185,000'],
    ['LCD A16', '195,000'],
  ]);
  expect(readCsvRows('LCD A15\t185.000')).toEqual([['LCD A15', '185.000']]);
});

test('a phone that belongs to someone else in Bolusi is named in the preview', () => {
  const customers = new Map([
    ['081344556677', { id: 'c-1', name: 'Markus Wenda' } as SaleCustomerRow],
  ]);
  expect(
    savedAsOf(
      [
        'Bon,Markus Yikwa,0813-4455-6677,,,400000,20/12/2026,,',
        'Titipan,markus,0813-4455-6677,,,100000,,,',
        'Titipan,Markus Wenda,0813-4455-6677,,,100000,,,',
      ],
      { customerByPhone: customers },
    ),
  ).toEqual(['Markus Wenda', null, null]);
});
