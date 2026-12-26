// Reading a bank statement the owner downloaded ("mutasi": .csv, .xls or .xlsx) into its lines. No
// bank's layout is assumed: the columns are found by their titles, in Indonesian or English, and the
// running balance, where the file has one, has to agree with every line, so a figure read wrong is
// refused rather than matched. A row that looks like a transaction and cannot be read refuses the
// file, naming the row: a line left out would make its payment look like it never came. Read on the
// device: nothing of the file is sent or kept.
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
  /** What the account held after it; null where the file does not say. */
  readonly balance?: number | null;
  /** Nothing in the file says whether it came in or went out: it is shown to no payment as proof. */
  readonly unsided?: true;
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
  | 'pdf'
  /** Nothing is written in it. */
  | 'empty'
  /** An Excel file kept with a password. */
  | 'locked'
  /** A row whose date, or whose figure, cannot be read. */
  | 'dateNotRead'
  | 'amountNotRead'
  /** No row names a date and an amount. */
  | 'noHeader'
  | 'noLines'
  /** Nothing says which lines are money in and which are money out. */
  | 'noSides'
  /** The lines do not add up to the file's own balances. */
  | 'notBalanced';

export type StatementRead =
  | { readonly ok: true; readonly statement: Statement }
  | {
      readonly ok: false;
      readonly problem: StatementProblem;
      /** The row it is about, counted from 1 as Excel does. */
      readonly row?: number;
    };

type Column = 'date' | 'text' | 'debit' | 'credit' | 'amount' | 'side' | 'balance';

const TITLES: readonly (readonly [Column, RegExp])[] = [
  ['date', /^(tanggal|tgl|date|(trans(action)?|trx|post(ing|ed)?) ?date)\b/],
  // What the account held before a line ("SALDO_AWAL_MUTASI") is not what it held after it.
  ['balance', /^(?!.*\b(awal|sebelum|opening|beginning|previous)\b).*\b(saldo|balance)\b/],
  [
    'side',
    /^(d|db|debit|debet) ?\/ ?(k|cr|c|kredit|credit)$|^cr ?\/ ?db$|^(tipe|type|jenis)( transaksi| mutasi)?$/,
  ],
  [
    'debit',
    /^((jumlah|nominal|mutasi) )?(debit|debet|db)\b|^(withdrawal|outgoing|keluar|(uang|dana) keluar)\b/,
  ],
  [
    'credit',
    /^((jumlah|nominal|mutasi) )?(kredit|credit|cr)\b|^(deposit|incoming|masuk|(uang|dana) masuk)\b/,
  ],
  ['amount', /^(jumlah|mutasi|nominal|amount|nilai)\b/],
  ['text', /^(keterangan|uraian|desk\b|deskripsi|description|remark|transaksi|rincian|catatan)/],
];

/**
 * A title as it is compared: lower case, words apart ("TGL_TRAN", "PostDate"), without its unit
 * ("Jumlah (Rp)"), its side spelled out ("Mutasi (K)").
 */
const titleOf = (cell: string): string =>
  cell
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\((d|db)\)/g, ' debit')
    .replace(/\((k|cr)\)/g, ' kredit')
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
  // A time of its own beside a date is no date; alone, "Waktu Transaksi" holds both.
  const time = row.findIndex((cell) => /^waktu\b/.test(titleOf(cell)));
  if (!found.has('date') && time >= 0) found.set('date', time);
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
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/.exec(text);
  if (iso !== null) return dayNumber(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const parts =
    /^(\d{1,2})([-/. ])(\d{1,2}|[a-z]{3,})(?:([-/. ])((?:19|20)\d{2}|\d{2})(?!\d))?/i.exec(text);
  if (parts === null) return null;
  const [read, date, apart, named, yearApart, yearText] = parts;
  const rest = text.slice(read.length);
  const month = /\d/.test(named!) ? Number(named) : MONTHS[named!.slice(0, 3).toLowerCase()];
  if (month === undefined || /^\d|^[-/.]\d/.test(yearText === undefined ? rest : '')) return null;
  // Two digits after a space are the time in "24/12 10:15" and "24 Des 10.15", the year in "24 12 26".
  const time =
    yearText?.length === 2 && yearApart === ' ' && (apart !== ' ' || /^[:.]\d/.test(rest));
  if (yearText !== undefined && !time) {
    const year = Number(yearText);
    return dayNumber(year < 100 ? 2000 + year : year, month, Number(date));
  }
  const year = new Date(today * DAY_MS).getUTCFullYear();
  const day = dayNumber(year, month, Number(date));
  return day !== null && day <= today ? day : dayNumber(year - 1, month, Number(date));
}

/**
 * A cell's figure and the side it names: "1,234,567.00 CR", "1.234.567,00", "Rp 50.000,-", "-5000",
 * "+5000". The last separator is the decimals' only before one or two last digits. Null for no figure.
 */
export function statementAmount(
  cell: string,
): { readonly amount: number; readonly side: 'in' | 'out' | null } | null {
  const match =
    /^(?:rp\.?|idr)?\s*([-+(]?)\s*(?:rp\.?|idr)?\s*(\d[\d.,]*)\s*\)?\s*(cr|db|k|d|c)?\.?$/i.exec(
      cell
        .trim()
        .replace(/^'/, '')
        .replace(/[.,][-–]{1,2}(?=\s|[a-z]|$)/i, ''),
    );
  if (match === null) return null;
  const decimals = /[.,](\d{1,2})$/.exec(match[2]!);
  const whole = decimals === null ? match[2]! : match[2]!.slice(0, -decimals[0].length);
  const value = Number(`${whole.replace(/[.,]/g, '')}.${decimals?.[1] ?? '0'}`);
  if (!Number.isSafeInteger(Math.trunc(value))) return null;
  const said = sideOf(match[3] ?? '');
  const sign = match[1] === '-' || match[1] === '(' ? 'out' : match[1] === '+' ? 'in' : null;
  return { amount: value, side: said ?? sign };
}

function sideOf(cell: string): 'in' | 'out' | null {
  const text = cell.trim().toLowerCase();
  if (/^(cr|kr|k|c|kredit|credit|((uang|dana) )?masuk)$/.test(text)) return 'in';
  return /^(db|d|debit|debet|((uang|dana) )?keluar)$/.test(text) ? 'out' : null;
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

type Figure = { readonly amount: number; readonly side: 'in' | 'out' | null };

/** What a money cell holds: a figure, nothing written, nothing in rupiah ("-", ".00"), or neither. */
function figureOf(cell: string): Figure | 'blank' | 'nil' | 'unread' {
  if (cell.trim() === '') return 'blank';
  if (/^'?(rp\.?|idr)?\s*([-–]|[.,]0+)?$/i.test(cell.trim())) return 'nil';
  const figure = statementAmount(cell);
  if (figure === null) return 'unread';
  return figure.amount === 0 ? 'nil' : figure;
}

const kindOf = (cell: string): 'figure' | 'blank' | 'nil' | 'unread' => {
  const read = figureOf(cell);
  return typeof read === 'object' ? 'figure' : read;
};
const isFigure = (one: ReturnType<typeof figureOf>): one is Figure => typeof one === 'object';

/** What a row that is no transaction starts with: a balance, a total, one not booked yet, the page. */
const NOTE =
  /^'?(saldo|mutasi|(sub |grand )?total|jumlah|pend(ing)?|opening|closing|beginning|ending|balance|periode?|dicetak|printed|halaman|page|catatan|note|(no\.? )?rekening|account)\b/i;
/** The same where no date cell says it, so a transfer's own words are not taken for one. */
const SUM_NOTE =
  /^(saldo|(sub |grand )?total|(opening|closing|beginning|ending) balance|pend(ing)?)\b/i;
/**
 * A sum under the lines, named by nothing but the words of one: "Jumlah Kredit", "MUTASI DB :",
 * "Dana Masuk", "Total Debet (12)". No line may follow it: in between, one could be a transaction.
 */
const SUMMARY =
  /^(rekap\w*|terbilang)\b|^(((sub|grand|net|nett|nilai|jumlah|jml|total|nominal|frekuensi|mutasi|transaksi|transactions?|dana|uang|saldo|balance|amount|debit|debet|db|kredit|credit|cr|masuk|keluar|incoming|outgoing|deposits?|withdrawals?|awal|akhir|opening|closing|beginning|ending)|\(\d*\)|\d+ ?(x|trx|transaksi))[\s.:/]*)+$/i;
const isSummary = (cell: string): boolean => SUMMARY.test(cell.trim().replace(/_/g, ' '));
/** A transaction row of the balance carried over, not of money. */
const CARRIED = /\b(saldo|balance)\b/i;
const LIKE_A_DAY =
  /^'?\d{1,4}[-/. ](\d{1,2}\b|jan|feb|mar|apr|mei|may|jun|jul|ag[ust]|aug|sep|o[kc]t|no[vp]|de[sc])/i;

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
  const apart = columns.has('debit') && columns.has('credit');
  const raw: RawLine[] = [];
  const marked = { in: false, out: false, none: false };
  /** The first row taken for a sum under the lines: it is one unless more lines follow it. */
  let sum: number | null = null;
  // A bank that groups by date writes each day once, over all of its lines. Only where that is plain
  // (several days, none written twice in a row) does a line without a date take the one above.
  let lastDay: number | null = null;
  let namedDays = 0;
  let repeated = false;
  let undated: number | null = null;
  let undatedUnread: number | null = null;
  /** Whether the row above names sums in every cell, their figures under them (BRI). */
  let titled = false;
  for (const [index, row] of rows.entries()) {
    if (index <= top) continue;
    const place = index + 1;
    const date = cellOf(row, 'date').trim();
    const text = cellOf(row, 'text').replace(/\s+/g, ' ').trim();
    const written = row.filter((cell) => cell.trim() !== '');
    if (written.length === 0) continue;
    const underTitles = titled;
    titled = written.length > 1 && written.every(isSummary);
    if (underTitles && written.every((cell) => ['figure', 'nil'].includes(kindOf(cell)))) {
      sum ??= place;
      continue;
    }
    const dated = statementDay(date, today);
    let day = dated;
    const [into, out] = apart
      ? [figureOf(cellOf(row, 'credit')), figureOf(cellOf(row, 'debit'))]
      : [figureOf(cellOf(row, 'amount')), 'blank' as const];
    if (day === null) {
      if (LIKE_A_DAY.test(date)) return { ok: false, problem: 'dateNotRead', row: place };
      const grouped = date === '' && text !== '' && lastDay !== null;
      if (!isFigure(into) && !isFigure(out)) {
        if (grouped && (into === 'unread' || out === 'unread')) undatedUnread ??= place;
        continue;
      }
      const first = written[0]!.trim();
      if (date === '' ? [first, text].some((at) => SUM_NOTE.test(at)) : NOTE.test(date)) {
        continue;
      }
      const named = date === '' ? [first, text].some(isSummary) || text === '' : isSummary(date);
      if (named) {
        sum ??= place;
        continue;
      }
      if (!grouped) return { ok: false, problem: 'dateNotRead', row: place };
      undated ??= place;
      day = lastDay!;
    }
    const unread = { ok: false, problem: 'amountNotRead', row: place } as const;
    if (into === 'unread' || out === 'unread' || (isFigure(into) && isFigure(out))) return unread;
    if (!isFigure(into) && !isFigure(out)) {
      const nothing = into === 'nil' || out === 'nil' || text === '' || CARRIED.test(text);
      if (!nothing) return unread;
      continue;
    }
    if (sum !== null) return { ok: false, problem: 'dateNotRead', row: sum };
    let amount: number;
    if (apart) {
      // Money in with a minus is a credit the bank took back.
      if (isFigure(into)) amount = into.side === 'out' ? -into.amount : into.amount;
      else amount = isFigure(out) ? -out.amount : 0;
    } else {
      const read = into as Figure;
      if (/^(saldo (awal|akhir)|(opening|closing|beginning|ending) balance)$/i.test(text)) continue;
      // KlikBCA writes "CR" or "DB" in a column of its own, untitled, beside the amount.
      const side =
        read.side ?? sideOf(cellOf(row, 'side')) ?? sideOf(row[(amountAt ?? 0) + 1] ?? '');
      marked[side ?? 'none'] = true;
      amount = side === 'out' ? -read.amount : read.amount;
    }
    if (dated !== null) {
      if (dated === lastDay) repeated = true;
      else namedDays += 1;
      lastDay = dated;
    }
    const balance = statementAmount(cellOf(row, 'balance'));
    raw.push({
      day,
      text,
      amount,
      balance: balance === null ? null : balance.side === 'out' ? -balance.amount : balance.amount,
    });
  }
  if (undated !== null) {
    if (repeated || namedDays < 2) return { ok: false, problem: 'dateNotRead', row: undated };
    if (undatedUnread !== null) return { ok: false, problem: 'amountNotRead', row: undatedUnread };
  }
  if (raw.length === 0) return { ok: false, problem: 'noLines' };
  // One unmarked is money in, where the file marks money out ("DB", a minus) on the others.
  const sided = apart || marked.out || !marked.none;
  // Some banks list the newest first.
  const newestFirst = raw[0]!.day > raw.at(-1)!.day;
  const turned = [...raw].reverse();
  const inOrder = newestFirst ? turned : raw;
  const oneDay = raw[0]!.day === raw.at(-1)!.day;
  const ordered = addsUp(inOrder)
    ? inOrder
    : // Of one day alone, the dates do not say which way it runs.
      oneDay && addsUp(turned)
      ? turned
      : null;
  // With no line marked, a balance that grows by each says that all of them came in. Lines of one
  // day and amount would grow it read upwards too, so they say nothing.
  const grows =
    raw.length > 1 &&
    raw.every(({ balance }) => balance !== null) &&
    (!oneDay || raw.some(({ amount }) => amount !== raw[0]!.amount));
  if (!sided && (ordered === null || !grows)) return { ok: false, problem: 'noSides' };
  if (ordered === null) return { ok: false, problem: 'notBalanced' };
  const days = ordered.map((line) => line.day);
  return {
    ok: true,
    statement: {
      lines: ordered.map(({ day, text, amount, balance }, at) => ({
        at,
        day,
        text,
        amount,
        balance,
        // No balance stands before the first one to show which way it went.
        ...(sided || at > 0 ? {} : { unsided: true as const }),
      })),
      from: Math.min(...days),
      to: Math.max(...days),
    },
  };
}

/** Unpacked, a month of a busy account is far below this. */
const MAX_UNPACKED = 32 * 1024 * 1024;

/** A sheet's rows in their places: row 5 of the sheet is index 4 here. */
function rowsOf(sheet: XlsxSheet): string[][] {
  const rows: string[][] = [];
  for (const { at, cells } of sheet.rows) {
    while (rows.length < at) rows.push([]);
    rows[at] = cells;
  }
  return rows;
}

/** The first sheet that holds a statement: a cover may stand before it. */
function readSheets(sheets: Iterable<XlsxSheet>, today: number): StatementRead {
  let best: StatementRead = { ok: false, problem: 'empty' };
  for (const sheet of sheets) {
    const rows = rowsOf(sheet);
    if (rows.length === 0) continue;
    const read = readStatementRows(rows, today);
    if (read.ok || (read.problem !== 'noHeader' && read.problem !== 'noLines')) return read;
    if (best.ok || best.problem !== 'noLines') best = read;
  }
  return best;
}

const startsWith = (bytes: Uint8Array, mark: readonly number[]): boolean =>
  mark.every((byte, at) => bytes[at] === byte);

/** A statement file, whatever it is called: its first bytes say what it is. */
export function readStatementFile(bytes: Uint8Array, now: number): StatementRead {
  const today = bankDayOf(now);
  try {
    if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return { ok: false, problem: 'pdf' };
    if (startsWith(bytes, [0x50, 0x4b])) {
      return readSheets(readXlsxSheets(bytes, MAX_UNPACKED), today);
    }
    if (startsWith(bytes, [0xd0, 0xcf])) return readSheets(readXlsSheets(bytes), today);
    const text = csvText(bytes);
    if (text.trim() === '') return { ok: false, problem: 'empty' };
    return readStatementRows(readCsvRows(text), today);
  } catch (error) {
    if (!(error instanceof XlsxReadError)) throw error;
    return { ok: false, problem: error.reason === 'locked' ? 'locked' : 'notRead' };
  }
}
