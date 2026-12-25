// Reading a bank statement the owner downloaded ("mutasi": .csv, .xls or .xlsx) into its lines. No
// bank's layout is assumed: the columns are found by their titles, in Indonesian or English, and the
// running balance, where the file has one, has to agree with every line, so a figure read wrong is
// refused rather than matched. So is a file with a line whose date or figure cannot be read: leaving
// the line out would say its money never came. Read on the device: nothing of the file is sent or kept.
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
  /** A line names money, but its date or figure cannot be read (`row`). */
  | 'row'
  /** No row names a date and an amount. */
  | 'noHeader'
  | 'noLines'
  /** Nothing says which lines are money in and which are money out. */
  | 'noSides'
  /** The lines do not add up to the file's own balances. */
  | 'notBalanced';

export type StatementRead =
  | { readonly ok: true; readonly statement: Statement }
  | { readonly ok: false; readonly problem: Exclude<StatementProblem, 'row'> }
  /** `row` counts from 1, as Excel shows it. */
  | { readonly ok: false; readonly problem: 'row'; readonly row: number };

/** `opening` is the balance before a line, beside the one after it: known, so it is not taken for it. */
type Column = 'date' | 'text' | 'debit' | 'credit' | 'amount' | 'side' | 'opening' | 'balance';

const TITLES: readonly (readonly [Column, RegExp])[] = [
  ['date', /^(tanggal|tgl|date|trans(action)? date|posting date)\b/],
  ['opening', /\bsaldo awal\b|\b(opening|beginning|starting) balance\b/],
  ['balance', /\b(saldo|balance)\b/],
  [
    'side',
    /^((d|db|debit|debet|c|cr|k|kredit|credit) ?[/|-]? ?(d|db|debit|debet|c|cr|k|kredit|credit)|tipe|type|jenis)$/,
  ],
  [
    'debit',
    /^(debit|debet|db|withdrawal|keluar|uang keluar|dana keluar|mutasi debet|mutasi debit)\b/,
  ],
  ['credit', /^(kredit|credit|cr|deposit|masuk|uang masuk|dana masuk|mutasi kredit)\b/],
  ['amount', /^(jumlah|mutasi|nominal|amount|nilai)\b/],
  ['text', /^(keterangan|uraian|desk|deskripsi|description|remark|transaksi|rincian|catatan)/],
];

/** A title as it is compared: lower case, one space for "_", without its unit ("Jumlah (Rp)"). */
const titleOf = (cell: string): string =>
  cell
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[\s_]+/g, ' ')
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
  const parts = /^(\d{1,2})[-/. ](\d{1,2}|[a-z]{3,})(?:[-/. ](\d{4}|\d{2})(?!\d|[:.]\d))?/i.exec(
    text,
  );
  // After the date only a time may follow: "24/12 13:45", not "24/12/123".
  if (parts === null || /^[^\s,]/.test(text.slice(parts[0].length))) return null;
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
 * A cell's figure and the side it names: "1,234,567.00 CR", "1.234.567,00", "Rp 50.000", "-5000",
 * "+5.000", "220.000,-".
 * The last separator is the decimals' only before one or two last digits. Null for no figure.
 */
export function statementAmount(
  cell: string,
): { readonly amount: number; readonly side: 'in' | 'out' | null } | null {
  const match =
    /^(?:rp\.?|idr)?\s*([-+(]?)\s*(?:rp\.?|idr)?\s*(\d[\d.,]*?)(?:,-{1,2})?\s*\)?\s*(cr|db|k|d|c)?\.?$/i.exec(
      cell.trim().replace(/^'/, ''),
    );
  if (match === null) return null;
  const decimals = /[.,](\d{1,2})$/.exec(match[2]!);
  const whole = decimals === null ? match[2]! : match[2]!.slice(0, -decimals[0].length);
  const value = Number(`${whole.replace(/[.,]/g, '')}.${decimals?.[1] ?? '0'}`);
  if (!Number.isSafeInteger(Math.trunc(value))) return null;
  const said = sideOf(match[3] ?? '');
  const signed = match[1] === '+' ? 'in' : match[1] === '-' || match[1] === '(' ? 'out' : null;
  return { amount: value, side: said ?? signed };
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

/** An empty cell, or how a bank writes no money: "-", "0,00", ".00". */
const saysNothing = (cell: string): boolean => /^'?(?:rp\.?|idr)?[\s.,0-]*$/i.test(cell.trim());

/** The line under or over the transactions that a date column's own words name, not a transaction. */
const SUMMARY_DATE =
  /^((sub|grand) ?)?(total|saldo|jumlah|mutasi|nominal|debit|debet|kredit|credit|opening|beginning|starting|closing|ending|balance)\b/i;
/** The same in another column, such as the description, where "KREDIT OTOMATIS" or "DEBIT DOMESTIK" is a transaction. */
const SUMMARY_TEXT = /^((sub|grand) ?)?(total|saldo|jumlah|(opening|closing|ending) balance)\b/i;
/** What the bank has not booked yet. */
const PENDING = /^'?pend/i;

/** A line's money, before its day is known. */
interface Money {
  readonly amount: number;
  /** Whether the line itself says which way the money went. */
  readonly sided: boolean;
}

/** The lines of a statement's rows. `today` is the bank's day now. */
export function readStatementRows(
  rows: readonly (readonly string[])[],
  today: number,
  /** The row's number in the file, by its place in `rows`. */
  numberOf: (index: number) => number = (index) => index + 1,
): StatementRead {
  const top = rows.findIndex((row) => columnsOf(row) !== null);
  if (top < 0) return { ok: false, problem: 'noHeader' };
  const columns = columnsOf(rows[top]!)!;
  const cellOf = (row: readonly string[], column: Column): string =>
    (columns.has(column) ? row[columns.get(column)!] : undefined) ?? '';
  const amountAt = columns.get('amount');
  const twoColumns = columns.has('debit') && columns.has('credit');

  /** Null for a row that names no money. */
  const moneyOf = (row: readonly string[]): Money | 'unread' | null => {
    if (twoColumns) {
      const [credit, debit] = [cellOf(row, 'credit'), cellOf(row, 'debit')];
      const [into, out] = [statementAmount(credit), statementAmount(debit)];
      if ((into === null && !saysNothing(credit)) || (out === null && !saysNothing(debit))) {
        return 'unread';
      }
      // Money in with a minus is a credit the bank took back.
      const came = into === null ? 0 : into.side === 'out' ? -into.amount : into.amount;
      const amount = came - (out?.amount ?? 0);
      return amount === 0 ? null : { amount, sided: true };
    }
    const cell = cellOf(row, 'amount');
    const read = statementAmount(cell);
    if (read === null) return saysNothing(cell) ? null : 'unread';
    if (read.amount === 0) return null;
    // KlikBCA writes "CR" or "DB" in a column of its own, untitled, beside the amount.
    const side = read.side ?? sideOf(cellOf(row, 'side')) ?? sideOf(row[(amountAt ?? 0) + 1] ?? '');
    // One unmarked is money in, where the file marks money out ("DB", a minus) on the others.
    return { amount: side === 'out' ? -read.amount : read.amount, sided: side !== null };
  };

  const raw: RawLine[] = [];
  let sided = false;
  // A bank that groups by date writes each day once, over all of its lines. Only where that is plain
  // (several days, none written twice in a row) does a line without a date take the one above.
  let days = 0;
  let repeated = false;
  let lastDay: number | null = null;
  let firstUndated: number | null = null;
  for (const [index, row] of rows.entries()) {
    // Printed pages repeat the titles.
    if (index <= top || columnsOf(row) !== null) continue;
    const unreadable = { ok: false, problem: 'row', row: numberOf(index) } as const;
    const dateCell = cellOf(row, 'date').trim();
    const money = moneyOf(row);
    // Words over or under the lines, or a balance carried over.
    if (money === null) continue;
    const text = cellOf(row, 'text').replace(/\s+/g, ' ').trim();
    let day = statementDay(dateCell, today);
    if (day !== null) {
      if (money === 'unread') return unreadable;
      if (day === lastDay) repeated = true;
      else days += 1;
      lastDay = day;
    } else {
      if (SUMMARY_DATE.test(dateCell) || PENDING.test(dateCell)) continue;
      if (dateCell === '' && row.some((cell) => SUMMARY_TEXT.test(cell.trim()))) continue;
      if (dateCell !== '' || text === '' || money === 'unread' || lastDay === null) {
        return unreadable;
      }
      firstUndated ??= unreadable.row;
      day = lastDay;
    }
    if (money.sided) sided = true;
    const balance = statementAmount(cellOf(row, 'balance'));
    raw.push({
      day,
      text,
      amount: money.amount,
      balance: balance === null ? null : balance.side === 'out' ? -balance.amount : balance.amount,
    });
  }
  if (firstUndated !== null && (repeated || days < 2)) {
    return { ok: false, problem: 'row', row: firstUndated };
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
  const dates = ordered.map((line) => line.day);
  return {
    ok: true,
    statement: {
      lines: ordered.map(({ day, text, amount }, at) => ({ at, day, text, amount })),
      from: Math.min(...dates),
      to: Math.max(...dates),
    },
  };
}

/** Unpacked, a month of a busy account is far below this. */
const MAX_UNPACKED = 32 * 1024 * 1024;

/** The first sheet that holds a statement: some banks put a page about the account before it. */
function readSheets(sheets: Iterable<XlsxSheet>, today: number): StatementRead {
  for (const sheet of sheets) {
    const rows = [...sheet.rows];
    if (rows.some(({ cells }) => columnsOf(cells) !== null)) {
      return readStatementRows(
        rows.map(({ cells }) => cells),
        today,
        (index) => rows[index]!.at + 1,
      );
    }
  }
  return { ok: false, problem: 'noHeader' };
}

/** A statement file, whatever it is called: its first bytes say what it is. */
export function readStatementFile(bytes: Uint8Array, now: number): StatementRead {
  const today = bankDayOf(now);
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      return readSheets(readXlsxSheets(bytes, MAX_UNPACKED), today);
    }
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return readSheets(readXlsSheets(bytes), today);
    return readStatementRows(readCsvRows(csvText(bytes)), today);
  } catch (error) {
    if (error instanceof XlsxReadError) return { ok: false, problem: 'notRead' };
    throw error;
  }
}
