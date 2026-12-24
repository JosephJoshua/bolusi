// Reading a bank statement the owner downloaded ("mutasi": .csv, .xls or .xlsx) into its lines. No
// bank's layout is assumed: the columns are found by their titles, in Indonesian or English, and the
// running balance, where the file has one, has to agree with every line, so a figure read wrong is
// refused rather than matched. Read on the device: nothing of the file is sent or kept.
import { csvText, readCsvRows } from '../shared/csv.js';
import { readXlsSheets } from '../shared/xls.js';
import { readXlsxSheets, XlsxReadError, type XlsxSheet } from '../shared/xlsx.js';

const DAY_MS = 86_400_000;
/** Banks date their statements by Jakarta (WIB), two hours behind the stores. */
const BANK_UTC_OFFSET_MS = 7 * 3_600_000;

/** The bank's day an instant falls on, as a count of days: what a statement line's date is. */
export const bankDayOf = (at: number): number => Math.floor((at + BANK_UTC_OFFSET_MS) / DAY_MS);

/** Where a bank's day starts, for reading the records of a statement's days. */
export const bankDayStart = (day: number): number => day * DAY_MS - BANK_UTC_OFFSET_MS;

export interface StatementLine {
  /** Its place in time order, from 0. */
  readonly at: number;
  readonly day: number;
  readonly text: string;
  /** Rupiah into the account; negative out of it. */
  readonly amount: number;
}

export interface Statement {
  /** Oldest first. */
  readonly lines: readonly StatementLine[];
  readonly from: number;
  readonly to: number;
}

export type StatementProblem =
  /** Not a file this reads. */
  | 'notRead'
  /** No row names a date and an amount. */
  | 'noHeader'
  | 'noLines'
  /** Nothing says which lines are money in and which are money out. */
  | 'noSides'
  /** The lines do not add up to the file's own balances. */
  | 'notBalanced';

export type StatementRead =
  | { readonly ok: true; readonly statement: Statement }
  | { readonly ok: false; readonly problem: StatementProblem };

type Column = 'date' | 'text' | 'debit' | 'credit' | 'amount' | 'side' | 'balance';

const TITLES: readonly (readonly [Column, RegExp])[] = [
  ['date', /^(tanggal|tgl|date|trans(action)? date|posting date)\b/],
  ['balance', /\b(saldo|balance)\b/],
  [
    'debit',
    /^(debit|debet|db|withdrawal|keluar|uang keluar|dana keluar|mutasi debet|mutasi debit)\b/,
  ],
  ['credit', /^(kredit|credit|cr|deposit|masuk|uang masuk|dana masuk|mutasi kredit)\b/],
  ['side', /^(d\/?k|db\/?cr|d\/?c|cr\/?db|tipe|type|jenis)$/],
  ['amount', /^(jumlah|mutasi|nominal|amount|nilai)\b/],
  ['text', /^(keterangan|uraian|deskripsi|description|remark|transaksi|rincian|catatan)/],
];

/** A title as it is compared: lower case, one space, without its unit ("Jumlah (Rp)"). */
const titleOf = (cell: string): string =>
  cell
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function columnsOf(row: readonly string[]): ReadonlyMap<Column, number> | null {
  const found = new Map<Column, number>();
  row.forEach((cell, index) => {
    const title = titleOf(cell);
    const column = TITLES.find(([, pattern]) => pattern.test(title))?.[0];
    if (column !== undefined && !found.has(column)) found.set(column, index);
  });
  const amounts = found.has('amount') || (found.has('debit') && found.has('credit'));
  return found.has('date') && amounts ? found : null;
}

const MONTHS: Readonly<Record<string, number>> = Object.fromEntries(
  [
    ['jan'],
    ['feb'],
    ['mar'],
    ['apr'],
    ['mei', 'may'],
    ['jun'],
    ['jul'],
    ['agu', 'agt', 'aug', 'ags'],
    ['sep'],
    ['okt', 'oct'],
    ['nov', 'nop'],
    ['des', 'dec'],
  ].flatMap((names, month) => names.map((name) => [name, month + 1])),
);

function dayNumber(year: number, month: number, day: number): number | null {
  const at = Date.UTC(year, month - 1, day);
  const date = new Date(at);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? at / DAY_MS : null;
}

/**
 * A cell's date, day before month as Indonesian banks write it. One without a year ("24/12") is the
 * latest such day not after today.
 */
export function statementDay(cell: string, today: number): number | null {
  const text = cell.trim().replace(/^'/, '');
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(text);
  if (iso !== null) return dayNumber(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const parts = /^(\d{1,2})[-/. ](\d{1,2}|[a-z]{3,})(?:[-/. ](\d{4}|\d{2})(?!\d))?/i.exec(text);
  if (parts === null) return null;
  const month = /\d/.test(parts[2]!)
    ? Number(parts[2])
    : MONTHS[parts[2]!.slice(0, 3).toLowerCase()];
  if (month === undefined) return null;
  if (parts[3] !== undefined) {
    const year = Number(parts[3]);
    return dayNumber(year < 100 ? 2000 + year : year, month, Number(parts[1]));
  }
  const year = new Date(today * DAY_MS).getUTCFullYear();
  const day = dayNumber(year, month, Number(parts[1]));
  return day !== null && day <= today ? day : dayNumber(year - 1, month, Number(parts[1]));
}

/**
 * A cell's figure and the side it names: "1,234,567.00 CR", "1.234.567,00", "Rp 50.000", "-5000".
 * The last separator is the decimals' only before one or two last digits. Null for no figure.
 */
export function statementAmount(
  cell: string,
): { readonly amount: number; readonly side: 'in' | 'out' | null } | null {
  const match =
    /^(?:rp\.?|idr)?\s*([-+(]?)\s*(?:rp\.?|idr)?\s*(\d[\d.,]*)\s*\)?\s*(cr|db|k|d|c)?\.?$/i.exec(
      cell.trim().replace(/^'/, ''),
    );
  if (match === null) return null;
  const decimals = /[.,](\d{1,2})$/.exec(match[2]!);
  const whole = decimals === null ? match[2]! : match[2]!.slice(0, -decimals[0].length);
  const value = Number(`${whole.replace(/[.,]/g, '')}.${decimals?.[1] ?? '0'}`);
  if (!Number.isSafeInteger(Math.trunc(value))) return null;
  const said = sideOf(match[3] ?? '');
  const minus = match[1] === '-' || match[1] === '(';
  return { amount: value, side: said ?? (minus ? 'out' : null) };
}

function sideOf(cell: string): 'in' | 'out' | null {
  const text = cell.trim().toLowerCase();
  if (/^(cr|k|c|kredit|credit|masuk)$/.test(text)) return 'in';
  return /^(db|d|debit|debet|keluar)$/.test(text) ? 'out' : null;
}

interface RawLine {
  readonly day: number;
  readonly text: string;
  readonly amount: number;
  readonly balance: number | null;
}

/** Cents are compared as whole numbers. */
const cents = (value: number): number => Math.round(value * 100);

function addsUp(lines: readonly RawLine[]): boolean {
  return lines.every((line, index) => {
    const before = lines[index - 1];
    return (
      before === undefined ||
      before.balance === null ||
      line.balance === null ||
      cents(line.balance) === cents(before.balance) + cents(line.amount)
    );
  });
}

/** The lines of a statement's rows. `today` is the bank's day now. */
export function readStatementRows(
  rows: readonly (readonly string[])[],
  today: number,
): StatementRead {
  const top = rows.findIndex((row) => columnsOf(row) !== null);
  if (top < 0) return { ok: false, problem: 'noHeader' };
  const columns = columnsOf(rows[top]!)!;
  const cellOf = (row: readonly string[], column: Column): string =>
    (columns.has(column) ? row[columns.get(column)!] : undefined) ?? '';
  const amountAt = columns.get('amount');
  const raw: RawLine[] = [];
  let sided = columns.has('debit') && columns.has('credit');
  for (const row of rows.slice(top + 1)) {
    const day = statementDay(cellOf(row, 'date'), today);
    // Totals under the lines, and what the bank has not booked yet ("PEND"), carry no date.
    if (day === null) continue;
    let amount: number | null = null;
    if (columns.has('debit') && columns.has('credit')) {
      const into = statementAmount(cellOf(row, 'credit'))?.amount ?? 0;
      const out = statementAmount(cellOf(row, 'debit'))?.amount ?? 0;
      amount = into - out;
    } else {
      const read = statementAmount(cellOf(row, 'amount'));
      // KlikBCA writes "CR" or "DB" in a column of its own, untitled, beside the amount.
      const side =
        read?.side ?? sideOf(cellOf(row, 'side')) ?? sideOf(row[(amountAt ?? 0) + 1] ?? '');
      // One unmarked is money in, where the file marks money out ("DB", a minus) on the others.
      if (side !== null) sided = true;
      if (read !== null) amount = side === 'out' ? -read.amount : read.amount;
      // A dated line whose figure cannot be read is never left out in silence.
      else if (cellOf(row, 'amount').trim() !== '') return { ok: false, problem: 'notRead' };
    }
    if (amount === null || amount === 0) continue;
    const balance = statementAmount(cellOf(row, 'balance'));
    raw.push({
      day,
      text: cellOf(row, 'text').replace(/\s+/g, ' ').trim(),
      amount,
      balance: balance === null ? null : balance.side === 'out' ? -balance.amount : balance.amount,
    });
  }
  if (raw.length === 0) return { ok: false, problem: 'noLines' };
  if (!sided) return { ok: false, problem: 'noSides' };
  // Some banks list the newest first.
  const newestFirst = raw[0]!.day > raw.at(-1)!.day;
  const turned = [...raw].reverse();
  const inOrder = newestFirst ? turned : raw;
  const ordered = addsUp(inOrder)
    ? inOrder
    : // Of one day alone, the dates do not say which way it runs.
      raw[0]!.day === raw.at(-1)!.day && addsUp(turned)
      ? turned
      : null;
  if (ordered === null) return { ok: false, problem: 'notBalanced' };
  const days = ordered.map((line) => line.day);
  return {
    ok: true,
    statement: {
      lines: ordered.map(({ day, text, amount }, at) => ({ at, day, text, amount })),
      from: Math.min(...days),
      to: Math.max(...days),
    },
  };
}

/** Unpacked, a month of a busy account is far below this. */
const MAX_UNPACKED = 32 * 1024 * 1024;

function rowsOf(sheets: Iterable<XlsxSheet>): string[][] {
  for (const sheet of sheets) return [...sheet.rows].map((row) => row.cells);
  return [];
}

/** A statement file, whatever it is called: its first bytes say what it is. */
export function readStatementFile(bytes: Uint8Array, now: number): StatementRead {
  try {
    const rows =
      bytes[0] === 0x50 && bytes[1] === 0x4b
        ? rowsOf(readXlsxSheets(bytes, MAX_UNPACKED))
        : bytes[0] === 0xd0 && bytes[1] === 0xcf
          ? rowsOf(readXlsSheets(bytes))
          : readCsvRows(csvText(bytes));
    return readStatementRows(rows, bankDayOf(now));
  } catch (error) {
    if (error instanceof XlsxReadError) return { ok: false, problem: 'notRead' };
    throw error;
  }
}
