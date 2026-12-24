// A downloaded bank statement (statement.ts, statement-match.ts): its columns and figures are read
// or the file is refused, and only payments it proves are found. The walk at the end makes up weeks
// of a store with lies among them and checks that no lie is ever found.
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
    ).toBe('notRead');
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
