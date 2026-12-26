// A downloaded bank statement (statement.ts, statement-match.ts): its columns and figures are read
// or the file is refused, and only payments it proves are found. The walk at the end makes up weeks
// of a store with lies among them and checks that no lie is ever found.
import { strToU8, zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { feeOn, QRIS_FEES } from '../src/money/bank-fees.js';
import {
  bankDayOf,
  bankDayStart,
  readStatementFile,
  readStatementRows,
  statementAmount,
  statementDay,
  type StatementLine,
} from '../src/money/statement.js';
import {
  matchStatement,
  seriesOf,
  unknownLines,
  type Claim,
} from '../src/money/statement-match.js';

const TODAY = Date.UTC(2026, 11, 24) / 86_400_000;
const bytes = (text: string) => new TextEncoder().encode(text);
const NOW = Date.UTC(2026, 11, 24, 3);

describe('reading', () => {
  test('figures as banks write them', () => {
    const read = (cell: string) => statementAmount(cell);
    expect(read('1,234,567.00 CR')).toEqual({ amount: 1_234_567, side: 'in' });
    expect(read('1.234.567,00 DB')).toEqual({ amount: 1_234_567, side: 'out' });
    expect(read('Rp 50.000')).toEqual({ amount: 50_000, side: null });
    expect(read('-5000')).toEqual({ amount: 5_000, side: 'out' });
    expect(read('1,250.75')).toEqual({ amount: 1_250.75, side: null });
    expect(read('150.000,-')).toEqual({ amount: 150_000, side: null });
    expect(read('Rp 150.000,- CR')).toEqual({ amount: 150_000, side: 'in' });
    expect(read('+150,000')).toEqual({ amount: 150_000, side: 'in' });
    expect(read('.00')).toBeNull();
    expect(read('')).toBeNull();
    expect(read('SALDO')).toBeNull();
  });

  test('dates, day first, the year taken from today when it is not written', () => {
    expect(statementDay("'24/12", TODAY)).toBe(TODAY);
    expect(statementDay('25/12', TODAY)).toBe(TODAY + 1 - 365);
    expect(statementDay('24/12/2026 10.15', TODAY)).toBe(TODAY);
    expect(statementDay('24/12 10:15', TODAY)).toBe(TODAY);
    expect(statementDay('24/12 10.15.22', TODAY)).toBe(TODAY);
    expect(statementDay('24 Des 10:15', TODAY)).toBe(TODAY);
    expect(statementDay('24/12/26 10:15', TODAY)).toBe(TODAY);
    expect(statementDay('24 12 26', TODAY)).toBe(TODAY);
    expect(statementDay('2026-12-24', TODAY)).toBe(TODAY);
    expect(statementDay('2026-12-24T10:15:00', TODAY)).toBe(TODAY);
    expect(statementDay('24 Des 2026', TODAY)).toBe(TODAY);
    expect(statementDay('24-Dec-26', TODAY)).toBe(TODAY);
    expect(statementDay('31/02/2026', TODAY)).toBeNull();
    expect(statementDay('PEND', TODAY)).toBeNull();
  });

  test('amount with CR or DB in an untitled column, under lines about the account', () => {
    const file = [
      'Informasi Rekening - Mutasi Rekening',
      'No. rekening : ,1234567890',
      'Periode : ,01/12/2026 - 03/12/2026',
      'Tanggal,Keterangan,Cabang,Jumlah,,Saldo',
      '\'01/12,"TRSF E-BANKING CR 0112 BUDI",\'0000,"150,000.00",CR,"1,150,000.00"',
      '\'02/12,"BIAYA ADM",\'0000,"15,000.00",DB,"1,135,000.00"',
      '\'PEND,"SWITCHING CR",\'0000,"9,000.00",CR,"1,144,000.00"',
      'Saldo Awal,:,"1,000,000.00"',
    ].join('\r\n');
    const read = readStatementFile(bytes(file), NOW);
    if (!read.ok) throw new Error(read.problem);
    expect(read.statement.lines.map((l) => [l.day - TODAY, l.amount, l.text])).toEqual([
      [-23, 150_000, 'TRSF E-BANKING CR 0112 BUDI'],
      [-22, -15_000, 'BIAYA ADM'],
    ]);
  });

  test('debit and credit in columns of their own, newest first', () => {
    const read = readStatementRows(
      [
        ['Tanggal Transaksi', 'Uraian', 'Debet', 'Kredit', 'Saldo'],
        ['03/12/2026', 'B', '0,00', '20.000,00', '70.000,00'],
        ['02/12/2026', 'A', '50.000,00', '0,00', '50.000,00'],
      ],
      TODAY,
    );
    if (!read.ok) throw new Error(read.problem);
    expect(read.statement.lines.map((l) => [l.text, l.amount])).toEqual([
      ['A', -50_000],
      ['B', 20_000],
    ]);
  });

  test('refused rather than read wrong', () => {
    const problem = (rows: string[][]) => {
      const read = readStatementRows(rows, TODAY);
      return read.ok ? null : read.problem;
    };
    expect(problem([['nama', 'harga']])).toBe('noHeader');
    expect(problem([['Tanggal', 'Jumlah']])).toBe('noLines');
    expect(
      problem([
        ['Tanggal', 'Jumlah'],
        ['01/12/2026', '5.000'],
      ]),
    ).toBe('noSides');
    expect(
      problem([
        ['Tanggal', 'Jumlah'],
        ['01/12/2026', '5.000 CR'],
        ['01/12/2026', '5.O00 CR'],
      ]),
    ).toBe('amountNotRead');
    expect(
      problem([
        ['Tanggal', 'Jumlah', 'Saldo'],
        ['01/12/2026', '5.000 CR', '5.000'],
        ['02/12/2026', '1.000 DB', '6.000'],
      ]),
    ).toBe('notBalanced');
    expect(readStatementFile(new Uint8Array([0x50, 0x4b, 1, 2]), NOW)).toEqual({
      ok: false,
      problem: 'notRead',
    });
  });
});

describe('a row that cannot be read refuses the file, by its place', () => {
  const read = (...rows: string[][]) => readStatementRows(rows, TODAY);
  const refused = (...rows: string[][]) => {
    const got = read(...rows);
    return got.ok ? got.statement.lines.length : [got.problem, got.row];
  };
  const APART = ['Tanggal', 'Keterangan', 'Debit', 'Kredit', 'Saldo'];
  const good = ['01/12/2026', 'A', '', '5.000', '5.000'];

  test('a date it cannot read', () => {
    // Month first: the first twelve days would pass as months.
    const us = [
      ['12/1/2026', 'A', '1,000 CR'],
      ['12/12/2026', 'B', '2,000 CR'],
    ];
    expect(
      refused(['Date', 'Description', 'Amount'], ...us, ['12/13/2026', 'C', '3,000 CR']),
    ).toEqual(['dateNotRead', 4]);
    expect(refused(APART, good, ['46376', 'B', '', '7.000', ''])).toEqual(['dateNotRead', 3]);
    expect(refused(APART, good, ['Kemarin', 'B', '', '7.000', ''])).toEqual(['dateNotRead', 3]);
    expect(refused(APART, good, ['', 'B', '', '7.000', ''])).toEqual(['dateNotRead', 3]);
    expect(refused(APART, good, ['', '', '', '7.000', ''], good)).toEqual(['dateNotRead', 3]);
  });

  test('a figure it cannot read, in either column', () => {
    expect(refused(APART, good, ['02/12/2026', 'B', '', '7.O00', ''])).toEqual([
      'amountNotRead',
      3,
    ]);
    expect(refused(APART, good, ['02/12/2026', 'B', 'x', '7.000', ''])).toEqual([
      'amountNotRead',
      3,
    ]);
    expect(refused(APART, good, ['02/12/2026', 'B', '', '', ''])).toEqual(['amountNotRead', 3]);
    expect(refused(APART, good, ['02/12/2026', 'B', '1.000', '7.000', ''])).toEqual([
      'amountNotRead',
      3,
    ]);
  });

  test('balances, totals, what is not booked yet and words beside the lines are passed over', () => {
    expect(
      refused(
        APART,
        ['01/12/2026', 'SALDO AWAL', '', '', '0'],
        good,
        ['', 'lanjutan', '', '', ''],
        ['02/12/2026', 'BIAYA', '0', '-', '5.000'],
        ['PEND', 'SWITCHING', '', '9.000', ''],
        ['Halaman 1 dari 2', '', '', '', ''],
        ['Tanggal', 'Keterangan', 'Debit', 'Kredit', 'Saldo'],
        ['Total Mutasi', '', '0', '5.000', ''],
        ['Saldo Akhir', '', '', '5.000', ''],
        ['', '', '0', '5.000', ''],
        ['Dicetak 24/12/2026', '', '', '', ''],
      ),
    ).toBe(1);
  });
});

describe('sums under the lines', () => {
  const read = (...rows: string[][]) => {
    const got = readStatementRows(rows, TODAY);
    return got.ok ? got.statement.lines.length : [got.problem, got.row];
  };
  const APART = ['Tanggal', 'Keterangan', 'Debit', 'Kredit', 'Saldo'];
  const lines = [
    ['01/12/2026', 'A', '0', '5.000', '5.000'],
    ['02/12/2026', 'B', '1.000', '0', '4.000'],
  ];

  test.each([
    [
      'BCA',
      [
        ['Mutasi CR', ':', '', '5.000', '1'],
        ['Mutasi DB', ':', '1.000', '', '1'],
      ],
    ],
    [
      'BCA, beside the lines',
      [
        ['', 'MUTASI CR :', '', '5.000', ''],
        ['', 'MUTASI DB :', '1.000', '', ''],
      ],
    ],
    [
      'BNI',
      [
        ['', 'Jumlah Kredit', '', '5.000', ''],
        ['', 'Jumlah Debet', '1.000', '', ''],
      ],
    ],
    [
      "Livin'",
      [
        ['Dana Masuk', '', '', '5.000', ''],
        ['Dana Keluar', '', '1.000', '', ''],
      ],
    ],
    [
      'BRI',
      [
        ['Saldo Awal', 'Total Transaksi Debet', 'Total Transaksi Kredit', 'Saldo Akhir'],
        ['0.00', '1,000.00', '5,000.00', '4,000.00'],
      ],
    ],
    [
      'one word',
      [
        'Debet',
        'Kredit',
        'Debit',
        'Credit',
        'Net Mutasi',
        'Jumlah Transaksi',
        'Rekap',
        'Terbilang',
      ].map((word) => [word, '', '1.000', '', '']),
    ],
    [
      'the day it was printed',
      [
        ['Jumlah Kredit', '', '', '5.000', ''],
        ['24/12/2026', '', '', '', ''],
      ],
    ],
  ])('%s', (_name, sums) => {
    expect(read(APART, ...lines, ...sums)).toBe(2);
  });

  test('a line under one of them refuses the file at it', () => {
    for (const sum of [
      ['', 'Jumlah Kredit', '', '5.000', ''],
      ['Dana Masuk', '', '', '5.000', ''],
      ['Kredit', '', '', '5.000', ''],
    ]) {
      expect(read(APART, lines[0]!, sum, lines[1]!), sum.join()).toEqual(['dateNotRead', 3]);
    }
    const titles = ['Saldo Awal', 'Total Debet', 'Total Kredit', 'Saldo Akhir'];
    const figures = ['0', '1.000', '5.000', '4.000'];
    expect(read(APART, lines[0]!, titles, figures, lines[1]!)).toEqual(['dateNotRead', 4]);
  });

  test('a last line without its date is not one', () => {
    for (const text of ['DEBIT CARD 0112 TOKO', 'Dana masuk dari Budi', 'KREDIT 1512']) {
      const file = [lines[0]!, lines[0]!, ['', text, '', '7.000', '']];
      expect(read(APART, ...file), text).toEqual(['dateNotRead', 4]);
    }
    expect(read(APART, ...lines, ['46376', '', '', '7.000', ''])).toEqual(['dateNotRead', 4]);
  });
});

describe('a line that cannot be read refuses the file, with its row', () => {
  const HEAD = ['Tanggal', 'Keterangan', 'Debet', 'Kredit'];
  const read = (...rows: string[][]) => {
    const result = readStatementRows([['Mutasi rekening'], HEAD, ...rows], TODAY);
    if (result.ok) return result.statement.lines.map((l) => [l.day - TODAY, l.amount]);
    return result.row ?? result.problem;
  };
  const first = ['16/12/2026', 'TRF ANI', '0,00', '50.000,00'];

  test('a figure in either column, or a date', () => {
    expect(read(first, ['16/12/2026', 'TRF YOHANIS', '', '220.000,-'])).toEqual([
      [-8, 50_000],
      [-8, 220_000],
    ]);
    expect(read(first, ['16/12/2026', 'TRF YOHANIS', '', '220 000,00'])).toBe(4);
    expect(read(first, ['16/12/2026', 'BIAYA', '5.000-', ''])).toBe(4);
    expect(read(first, ['12/24/2026', 'TRF YOHANIS', '', '220.000'])).toBe(4);
    // No money in either column: a balance carried over, or words.
    expect(read(first, ['17/12/2026', 'SALDO', '-', '.00'], ['Dicetak 24/12'])).toHaveLength(1);
    // A credit the bank took back is money out.
    expect(read(first, ['17/12/2026', 'REVERSAL', '', '-50.000,00'])).toEqual([
      [-8, 50_000],
      [-7, -50_000],
    ]);
  });

  test('a line without a date takes the one above only where each day is written once', () => {
    const undated = ['', 'TRF YOHANIS', '', '220.000,00'];
    const next = ['17/12/2026', 'TRF BUDI', '', '10.000,00'];
    expect(read(first, undated, next)).toEqual([
      [-8, 50_000],
      [-8, 220_000],
      [-7, 10_000],
    ]);
    // The day is written on every line, or there is only one day to go by.
    expect(read(first, first, undated, next)).toBe(5);
    expect(read(first, undated)).toBe(4);
    expect(read(undated, first, next)).toBe(3);
    expect(read(first, ['', '', '', '220.000,00'], next)).toBe(4);
    // Nor is one of them left out because its figure cannot be read.
    expect(read(first, undated, ['', 'TRF ANI', '', '5.O00'], next)).toBe(5);
  });
});

describe('layouts and files', () => {
  const amounts = (titles: string, ...lines: string[]) => {
    const read = readStatementFile(bytes([titles, ...lines].join('\n')), NOW);
    return read.ok ? read.statement.lines.map(({ amount }) => amount) : read.problem;
  };

  test('titles of other banks', () => {
    for (const titles of [
      'Post Date;Description;Debit;Credit',
      'PostDate;Remarks;Debit Amount;Credit Amount',
      'TGL_TRAN;DESK_TRAN;MUTASI_DEBET;MUTASI_KREDIT',
      'Waktu Transaksi;Deskripsi;Jumlah Debit;Jumlah Kredit',
      'Tgl.;Ket.;Mutasi (D);Mutasi (K)',
      'Tanggal;Keterangan;Uang Keluar;Uang Masuk',
    ]) {
      expect(amounts(titles, '20/12/2026;A;0;150.000', '21/12/2026;B;5.000;0'), titles).toEqual([
        150_000, -5_000,
      ]);
    }
    // What stood before each line is not the running balance, whichever comes first.
    expect(
      amounts(
        'TGL_TRAN;DESK_TRAN;SALDO_AWAL_MUTASI;MUTASI_DEBET;MUTASI_KREDIT;SALDO_AKHIR_MUTASI',
        '20/12/2026;A;1000000.00;0.00;150000.00;1150000.00',
        '21/12/2026;B;1150000.00;5000.00;0.00;1145000.00',
      ),
    ).toEqual([150_000, -5_000]);
    expect(
      amounts(
        'Date;Description;Opening Balance;Debit;Credit',
        '20/12/2026;A;1.000;0;150.000',
        '21/12/2026;B;151.000;5.000;0',
      ),
    ).toEqual([150_000, -5_000]);
    // The time of day in a column of its own is no date.
    expect(amounts('Waktu;Tanggal;Jumlah', '10:15;20/12/2026;5.000 CR')).toEqual([5_000]);
    expect(amounts('Tanggal;Jumlah;Tipe Transaksi', '20/12/2026;5.000;Uang Masuk')).toEqual([
      5_000,
    ]);
  });

  test('money in only is known by a balance that grows by each line, but for the first', () => {
    const file = [
      'Tanggal;Jumlah;Saldo',
      '20/12/2026;150.000;1.150.000',
      '21/12/2026;5.000;1.155.000',
    ];
    const read = readStatementFile(bytes(file.join('\n')), NOW);
    if (!read.ok) throw new Error(read.problem);
    const { lines, from } = read.statement;
    expect(lines.map(({ unsided }) => unsided)).toEqual([true, undefined]);
    const came = (amount: number, day: number) => {
      const { found, absent } = matchStatement(
        { ...read.statement, to: from + 20 },
        [{ id: 'x', at: bankDayStart(day), amount }],
        [],
      );
      return [found.size, absent.size];
    };
    // The first may as well have gone out: it proves nothing, and nothing says it is missing.
    expect(came(150_000, from + 1)).toEqual([0, 0]);
    expect(came(5_000, from + 1)).toEqual([1, 0]);
    expect(amounts(file[0]!, file[1]!, '21/12/2026;5.000;1.145.000')).toBe('noSides');
    expect(amounts('Tanggal;Jumlah', '20/12/2026;5.000 CR', '20/12/2026;7.000')).toBe('noSides');
    // Taken out twice in one day, newest first, reads as put in twice from the bottom up.
    expect(amounts(file[0]!, '20/12/2026;5.000;10.000', '20/12/2026;5.000;15.000')).toBe('noSides');
  });

  test('two bytes a letter, with and without the mark that says so', () => {
    const text = 'Tanggal\tKeterangan\tJumlah\r\n20/12/2026\tA\t150.000 CR';
    const wide = [...text].flatMap((letter) => [letter.charCodeAt(0), 0]);
    const swapped = [...text].flatMap((letter) => [0, letter.charCodeAt(0)]);
    for (const file of [[0xff, 0xfe, ...wide], wide, [0xfe, 0xff, ...swapped], swapped]) {
      const read = readStatementFile(new Uint8Array(file), NOW);
      expect(read.ok && read.statement.lines[0]!.amount).toBe(150_000);
    }
  });

  test('a cover before the statement, whose rows keep their places', () => {
    const sheet = (rows: Record<number, string[]>) =>
      `<sheetData>${Object.entries(rows)
        .map(
          ([at, cells]) =>
            `<row r="${at}">${cells
              .map(
                (cell, i) => `<c r="${'ABC'[i]!}${at}" t="inlineStr"><is><t>${cell}</t></is></c>`,
              )
              .join('')}</row>`,
        )
        .join('')}</sheetData>`;
    const book = (last: string[]) =>
      zipSync({
        'xl/worksheets/sheet1.xml': strToU8(sheet({ 1: ['Mutasi rekening'] })),
        'xl/worksheets/sheet2.xml': strToU8(
          sheet({
            3: ['Tanggal', 'Keterangan', 'Jumlah'],
            5: ['20/12/2026', 'A', '5.000 CR'],
            9: last,
          }),
        ),
      });
    const read = readStatementFile(book(['21/12/2026', 'B', '7.000 CR']), NOW);
    expect(read.ok && read.statement.lines).toHaveLength(2);
    expect(readStatementFile(book(['12/21/2026', 'B', '7.000 CR']), NOW)).toEqual({
      ok: false,
      problem: 'dateNotRead',
      row: 9,
    });
  });

  test('a PDF, an empty file and one with a password each say so', () => {
    const problem = (file: Uint8Array) => {
      const read = readStatementFile(file, NOW);
      return read.ok ? null : read.problem;
    };
    expect(problem(bytes('%PDF-1.7 ...'))).toBe('pdf');
    expect(problem(new Uint8Array())).toBe('empty');
    expect(problem(bytes(' \r\n\r\n'))).toBe('empty');
    expect(problem(zipSync({ 'xl/worksheets/sheet1.xml': strToU8('<sheetData/>') }))).toBe('empty');
    expect(problem(lockedWorkbook())).toBe('locked');
  });
});

/** The small file system Excel keeps a workbook with a password in: one stream, `EncryptedPackage`. */
function lockedWorkbook(): Uint8Array {
  const file = new Uint8Array(512 * 3);
  const view = new DataView(file.buffer);
  file.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(30, 9, true);
  view.setUint16(32, 6, true);
  view.setUint32(48, 1, true);
  for (const at of [60, 68]) view.setUint32(at, 0xffff_fffe, true);
  for (let at = 76; at < 512; at += 4) view.setUint32(at, 0xffff_ffff, true);
  view.setUint32(76, 0, true);
  for (let at = 512; at < 1024; at += 4) view.setUint32(at, 0xffff_ffff, true);
  view.setUint32(512, 0xffff_fffd, true);
  view.setUint32(516, 0xffff_fffe, true);
  const name = 'EncryptedPackage';
  [...name].forEach((letter, i) => view.setUint16(1024 + i * 2, letter.charCodeAt(0), true));
  view.setUint16(1024 + 64, (name.length + 1) * 2, true);
  file[1024 + 66] = 2;
  view.setUint32(1024 + 116, 0xffff_fffe, true);
  return file;
}

const DAY = 86_400_000;
const at = (day: number, hour = 12) => bankDayStart(day) + hour * 3_600_000;
const D = TODAY - 20;
const line = (n: number, day: number, amount: number, text = 'TRSF'): StatementLine => ({
  at: n,
  day,
  amount,
  text,
});
const of = (lines: StatementLine[], from = D - 10, to = D + 15) => ({ lines, from, to });
const claim = (id: string, day: number, amount: number, hour?: number): Claim => ({
  id,
  at: at(day, hour),
  amount,
});

describe('transfers and deposits', () => {
  test('one line of its amount near its day', () => {
    const found = (l: StatementLine) =>
      [...matchStatement(of([l]), [claim('a', D, 50_000)], []).found].length;
    expect(found(line(0, D, 50_000))).toBe(1);
    expect(found(line(0, D + 4, 50_000))).toBe(1);
    expect(found(line(0, D + 5, 50_000))).toBe(0);
    expect(found(line(0, D - 2, 50_000))).toBe(0);
    expect(found(line(0, D, 50_001))).toBe(0);
    expect(found(line(0, D, -50_000))).toBe(0);
  });

  test('two alike need two lines, and an old payment keeps its own', () => {
    const two = [claim('old', D, 50_000), claim('new', D + 1, 50_000)];
    expect([...matchStatement(of([line(0, D, 50_000)]), two, []).found]).toEqual([]);
    const both = of([line(0, D, 50_000), line(1, D + 1, 50_000)]);
    expect([...matchStatement(both, two, []).found]).toEqual(['old', 'new']);
  });

  test('absent only where the file covers every day it could have come in on', () => {
    const lie = [claim('lie', D, 50_000)];
    expect([...matchStatement(of([], D - 1, D + 4), lie, []).absent]).toEqual(['lie']);
    expect([...matchStatement(of([], D - 1, D + 3), lie, []).absent]).toEqual([]);
    expect([...matchStatement(of([], D, D + 9), lie, []).absent]).toEqual([]);
  });
});

test('a line that pays out QRIS or card payments proves no transfer of its amount', () => {
  const said = (text: string) => {
    const { found, absent } = matchStatement(
      of([line(0, D, 50_000, text)]),
      [claim('a', D, 50_000)],
      [],
    );
    return [found.size, absent.size];
  };
  for (const text of [
    'KR OTOMATIS TGL: 2012 QR 000885 TOKO',
    'KR OTOMATIS TANGGAL :20/12 MID : 885001',
    'KR OTOMATIS 0000123',
    'QRIS SETTLEMENT',
    'PEMBAYARAN QR000885',
    'KARTU DEBIT 1512 TOKO HP',
    'KARTU KREDIT/BCA CARD',
    'EDC MANDIRI',
    'PENCAIRAN MDR 0,7%',
    'TRSF E-BANKING CR XENDIT',
    'MERCHANT BRI 0051',
    'TRSF DOMPET ANAK BANGSA PT',
    'BI-FAST CR GOPAY',
    'SHOPEEPAY INTL',
    'AIRPAY INTERNATIONAL IND',
    'TRANSFER DARI DOKU',
    'MERCH 0051 TOKO',
    'EDCBCA 1512',
    'QRBNI 000885',
  ]) {
    // Belum pasti: neither proved nor said to be missing.
    expect(said(text), text).toEqual([0, 0]);
  }
  for (const text of [
    'TRSF E-BANKING CR 2012/FTSCY/WS95031 BUDI',
    'SWITCHING CR DR 008 SEPTIMID DOKUMEN',
    'KR OTOMATIS LLG-BNI PT MAJU',
    'SETORAN TUNAI',
  ]) {
    expect(said(text), text).toEqual([1, 0]);
  }
});

describe('QRIS batches', () => {
  /** Eight days of payments, each day paid out the next in one line, less what is kept of each. */
  const weeks = (
    kept: (one: Claim) => number,
    { each = 3, skip = '', alike = [] as string[] } = {},
  ) => {
    const claims = Array.from({ length: 8 * each }, (_, n) => {
      const id = `q${String(n)}`;
      const amount = alike.includes(id) ? 77_000 : 101_000 + n * n * 1_000;
      return claim(id, D + Math.floor(n / each), amount, 8 + (n % each));
    });
    const lines = Array.from({ length: 8 }, (_, day) =>
      line(
        day,
        D + day + 1,
        claims
          .slice(day * each, (day + 1) * each)
          .filter(({ id }) => id !== skip)
          .reduce((sum, one) => sum + one.amount - kept(one), 0),
        'KR OTOMATIS QR',
      ),
    );
    return { claims, statement: of(lines) };
  };
  const dayAt = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

  test('each takes the fee of its own days, through a change of it', () => {
    const rates = [
      { ...QRIS_FEES.regular, fromDay: dayAt(D + 1) },
      { percent: 30, freeUpTo: 0, fromDay: dayAt(D + 4) },
    ];
    // The first day is before any fee was set: the bank kept the same as after it.
    const { claims, statement } = weeks((one) =>
      feeOn(rates[bankDayOf(one.at) < D + 4 ? 0 : 1]!, one.amount),
    );
    expect(matchStatement(statement, [], [{ rates, claims }]).found.size).toBe(claims.length);
    expect(
      matchStatement(statement, [], [{ rates: rates.slice(1), claims }]).found.size,
    ).toBeLessThan(claims.length);
  });

  test('one answered "Tidak ada" does not hold back the others of its batch', () => {
    const { claims, statement } = weeks(() => 0, { skip: 'q10' });
    const found = (missing: string[]) =>
      matchStatement(statement, [], [{ rates: [], claims, missing: new Set(missing) }]).found;
    // Made up: its batch adds up without it only.
    expect(found([]).has('q9')).toBe(false);
    const rest = found(['q10']);
    expect([rest.size, rest.has('q10')]).toEqual([claims.length - 1, false]);
    // Answered so by mistake: the file proves it did come.
    const whole = weeks(() => 0);
    const kept = matchStatement(
      whole.statement,
      [],
      [{ rates: [], claims: whole.claims, missing: new Set(['q10']) }],
    ).found;
    expect(kept.has('q10')).toBe(true);
    // One alike in the same batch may be the made-up one instead: that is not told.
    const four = weeks(() => 0, { each: 4, alike: ['q13', 'q14'], skip: 'q13' });
    const told = matchStatement(
      four.statement,
      [],
      [{ rates: [], claims: four.claims, missing: new Set(['q13']) }],
    ).found;
    expect(['q12', 'q14', 'q15'].map((id) => told.has(id))).toEqual([true, false, true]);
  });
});

test('lines of one series read alike whatever their numbers', () => {
  expect(seriesOf('KR OTOMATIS TGL: 0112 QRIS 00088123')).toBe(
    seriesOf('KR OTOMATIS TGL: 0212 QRIS 77'),
  );
  expect(seriesOf('TRSF E-BANKING BUDI')).not.toBe(seriesOf('TRSF E-BANKING ANI'));
});

test('made-up weeks: every payment found is real, and most real ones are found', () => {
  let state = 7;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  const pick = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  let real = 0;
  let found = 0;
  let lies = 0;
  for (let round = 0; round < 120; round += 1) {
    const fee = [QRIS_FEES.micro, QRIS_FEES.regular, null][round % 3]!;
    const perDay = [4, 15, 60][round % 3]!;
    const cutoffs = round % 2 === 0 ? [24] : [8, 14, 19, 24];
    const qris: Claim[] = [];
    const singles: Claim[] = [];
    const fake = new Set<string>();
    const lines: Omit<StatementLine, 'at'>[] = [];
    let id = 0;
    for (let day = D; day < D + 14; day += 1) {
      const batch = cutoffs.map(() => 0);
      for (let n = 0; n < perDay; n += 1) {
        const paid: Claim = {
          id: `q${String((id += 1))}`,
          at: at(day, 0) + Math.floor(random() * (DAY - 1)),
          amount: pick(2, 400) * 5_000,
        };
        qris.push(paid);
        if (random() < 0.004) fake.add(paid.id);
        else {
          const hour = (paid.at - at(day, 0)) / 3_600_000;
          const which = cutoffs.findIndex((cutoff) => hour < cutoff);
          batch[which] = batch[which]! + paid.amount - (fee === null ? 0 : feeOn(fee, paid.amount));
        }
      }
      batch.forEach((amount, which) => {
        if (amount > 0) {
          const late = which === batch.length - 1 ? 1 : 0;
          lines.push({ day: day + late, amount, text: `KR OTOMATIS QR ${String(day)}` });
        }
      });
      for (let n = 0; n < 5; n += 1) {
        const sent = claim(`t${String((id += 1))}`, day, pick(2, 60) * 25_000);
        singles.push(sent);
        if (random() < 0.05) fake.add(sent.id);
        else lines.push({ day, amount: sent.amount, text: `TRSF ${String(n)} BUDI` });
      }
    }
    lines.sort((a, b) => a.day - b.day);
    const statement = of(lines.map((one, n) => ({ ...one, at: n })));
    const match = matchStatement(statement, singles, [
      { rates: fee === null ? [] : [{ ...fee, fromDay: '2020-01-01' }], claims: qris },
    ]);
    for (const one of [...qris, ...singles]) {
      if (fake.has(one.id)) {
        lies += 1;
        // Two transfers alike, one of them made up, share a line: neither is found.
        expect(match.found.has(one.id), one.id).toBe(false);
      } else {
        real += 1;
        if (match.found.has(one.id)) found += 1;
        expect(match.absent.has(one.id)).toBe(false);
      }
    }
  }
  expect(lies).toBeGreaterThan(100);
  expect(found / real).toBeGreaterThan(0.7);
  expect(bankDayOf(at(D))).toBe(D);
});

test('lines the books do not know: each record takes one, and a transfer takes its charge along', () => {
  const lines = [
    line(0, D, -2_506_500),
    line(1, D, 65_000),
    line(2, D, 65_000),
    line(3, D, -15_000),
    line(4, D + 1, -300_000),
  ];
  const moves = [
    // Listed by the bank as one line.
    claim('sent', D, -2_500_000),
    claim('charge', D, -6_500),
    claim('one', D, 65_000),
    // The same amount the other way, and one too far off, are other money.
    claim('in', D, 15_000),
    claim('late', D - 20, -300_000),
  ];
  expect(unknownLines(lines, moves).map((one) => one.line.at)).toEqual([2, 3, 4]);
  expect(unknownLines(lines, [])).toHaveLength(5);
});
