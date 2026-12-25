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
import { matchStatement, seriesOf, type Claim } from '../src/money/statement-match.js';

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
    expect(read('.00')).toBeNull();
    expect(read('')).toBeNull();
    expect(read('SALDO')).toBeNull();
    expect(read('220.000,-')).toEqual({ amount: 220_000, side: null });
    expect(read('Rp 220.000,- CR')).toEqual({ amount: 220_000, side: 'in' });
    expect(read('+150.000,00')).toEqual({ amount: 150_000, side: 'in' });
    expect(read('5.000-')).toBeNull();
    expect(read('220 000,00')).toBeNull();
  });

  test('dates, day first, the year taken from today when it is not written', () => {
    expect(statementDay("'24/12", TODAY)).toBe(TODAY);
    expect(statementDay('25/12', TODAY)).toBe(TODAY + 1 - 365);
    expect(statementDay('24/12/2026 10.15', TODAY)).toBe(TODAY);
    expect(statementDay('2026-12-24', TODAY)).toBe(TODAY);
    expect(statementDay('24 Des 2026', TODAY)).toBe(TODAY);
    expect(statementDay('24-Dec-26', TODAY)).toBe(TODAY);
    expect(statementDay('31/02/2026', TODAY)).toBeNull();
    expect(statementDay('PEND', TODAY)).toBeNull();
    // A time after a date without a year is no year.
    expect(statementDay('24/12 13:45', TODAY)).toBe(TODAY);
    expect(statementDay('24/12 13.45', TODAY)).toBe(TODAY);
    expect(statementDay('24/12/26 13:45', TODAY)).toBe(TODAY);
    expect(statementDay('12/24/2026', TODAY)).toBeNull();
    expect(statementDay('24/12/123', TODAY)).toBeNull();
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
    ).toBe('row');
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

describe('a line that cannot be read refuses the file, with its row', () => {
  const HEAD = ['Tanggal', 'Keterangan', 'Debet', 'Kredit'];
  const read = (...rows: string[][]) => {
    const result = readStatementRows([['Mutasi rekening'], HEAD, ...rows], TODAY);
    if (result.ok) return result.statement.lines.map((l) => [l.day - TODAY, l.amount]);
    return result.problem === 'row' ? result.row : result.problem;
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
  });

  test('totals, lines not booked yet and repeated titles are no transactions', () => {
    const others = [
      ['', 'TOTAL', '0,00', '50.000,00'],
      ['Saldo Akhir', '', '', '50.000,00'],
      ['PEND', 'SWITCHING', '', '9.000,00'],
      HEAD,
    ];
    expect(read(first, ...others)).toEqual([[-8, 50_000]]);
  });
});

test('columns as other exports title them', () => {
  const amounts = (rows: string[][]) => {
    const result = readStatementRows(rows, TODAY);
    return result.ok ? result.statement.lines.map((l) => l.amount) : result.problem;
  };
  // Underscored, with the balance before each line beside the one after it.
  expect(
    amounts([
      [
        'TGL_TRAN',
        'DESK_TRAN',
        'SALDO_AWAL_MUTASI',
        'MUTASI_DEBET',
        'MUTASI_KREDIT',
        'SALDO_AKHIR_MUTASI',
      ],
      ['2026-12-01', 'A', '100000.00', '0.00', '50000.00', '150000.00'],
      ['2026-12-02', 'B', '150000.00', '20000.00', '0.00', '130000.00'],
    ]),
  ).toEqual([50_000, -20_000]);
  // The side in a column of its own, before the amount.
  expect(
    amounts([
      ['Tanggal', 'Debit/Kredit', 'Jumlah'],
      ['01/12/2026', 'K', '50.000'],
      ['02/12/2026', 'D', '20.000'],
    ]),
  ).toEqual([50_000, -20_000]);
  // Only money in, each with a plus.
  expect(
    amounts([
      ['Tanggal', 'Jumlah'],
      ['01/12/2026', '+150.000,00'],
    ]),
  ).toEqual([150_000]);
});

test('an Excel file whose first sheet is about the account', () => {
  const sheet = (rows: string[][]) =>
    `<worksheet><sheetData>${rows
      .map((cells, n) => {
        const inside = cells.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join('');
        return `<row r="${String(n * 2 + 1)}">${inside}</row>`;
      })
      .join('')}</sheetData></worksheet>`;
  const book = (rows: string[][]) =>
    zipSync({
      'xl/workbook.xml': strToU8(
        '<workbook><sheets><sheet name="Info" r:id="r1"/><sheet name="Mutasi" r:id="r2"/></sheets></workbook>',
      ),
      'xl/_rels/workbook.xml.rels': strToU8(
        '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Target="worksheets/sheet2.xml"/></Relationships>',
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        sheet([
          ['Nama', 'Toko'],
          ['Rekening', '123'],
        ]),
      ),
      'xl/worksheets/sheet2.xml': strToU8(sheet([['Tanggal', 'Jumlah'], ...rows])),
    });
  const read = readStatementFile(book([['01/12/2026', '50.000 CR']]), NOW);
  if (!read.ok) throw new Error(read.problem);
  expect(read.statement.lines.map((l) => l.amount)).toEqual([50_000]);
  // Named by the row Excel shows, blank rows counted.
  expect(readStatementFile(book([['01/12/2026', '50.O00 CR']]), NOW)).toEqual({
    ok: false,
    problem: 'row',
    row: 3,
  });
});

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
    const match = matchStatement(statement, singles, [{ fee, claims: qris }]);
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
