// "Mulai menggunakan Bolusi": reading the sheet of what was owed before the store started with Bolusi. One
// row per debt, its kind in a "Jenis" column: a supplier's unpaid nota, a customer's bon, a
// customer's Titipan, or an employee's kasbon. An owner fills it by hand or a script writes it, as
// .xlsx or .csv. Pure: the preview reads the file with it on any device, and the tests read samples.
import { normalizeText } from '@bolusi/core';

import { olseraNumber } from '../inventory/olsera.js';

export const OPENING_KINDS = ['supplier', 'bon', 'deposit', 'kasbon'] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

export type OpeningColumn =
  'kind' | 'name' | 'phone' | 'nota' | 'date' | 'amount' | 'due' | 'installment' | 'note';

/** Headings each column goes by, compared loosely. */
const HEADINGS: Readonly<Record<OpeningColumn, readonly string[]>> = {
  kind: ['jenis', 'tipe', 'type', 'kind'],
  name: ['nama', 'nama supplier', 'nama pelanggan', 'nama karyawan', 'name'],
  phone: ['hp', 'no hp', 'nomor hp', 'telepon', 'no telepon', 'nomor telepon', 'wa', 'phone'],
  nota: ['no nota', 'nomor nota', 'nota', 'no faktur', 'nomor faktur', 'invoice'],
  date: ['tanggal', 'tanggal nota', 'tgl', 'date'],
  amount: ['jumlah', 'sisa', 'sisa utang', 'nominal', 'amount'],
  due: ['jatuh tempo', 'tanggal jatuh tempo', 'tempo', 'due', 'due date'],
  installment: ['cicilan', 'cicilan per gaji', 'potongan per gaji', 'installment'],
  note: ['catatan', 'keterangan', 'note'],
};

/** Why a row cannot be entered as it is. */
export type OpeningRowProblem =
  | 'unknownKind'
  | 'noName'
  | 'noAmount'
  | 'noPhone'
  | 'noNota'
  | 'noDue'
  | 'badDate'
  | 'dueBeforeDate'
  | 'installmentAboveAmount';

export interface OpeningRow {
  /** The sheet's row (1 is the first row), to point at in the preview. */
  readonly row: number;
  readonly kind: OpeningKind | null;
  readonly name: string;
  readonly phone: string | null;
  readonly nota: string | null;
  /** Calendar days as `YYYY-MM-DD`, read in the store's own days by whoever enters them. */
  readonly date: string | null;
  readonly due: string | null;
  /** Whole rupiah, above zero; null when missing. */
  readonly amount: number | null;
  readonly installment: number | null;
  readonly note: string | null;
  /** The first thing wrong with the row, or null when it can be entered. */
  readonly problem: OpeningRowProblem | null;
}

export interface OpeningSheet {
  readonly rows: readonly OpeningRow[];
  readonly problem: 'noHeader' | 'noRows' | null;
}

const key = (text: string): string => normalizeText(text.replace(/[*:]/g, ''));

function columnsOf(header: readonly string[]): Partial<Record<OpeningColumn, number>> {
  const keys = header.map(key);
  const found: Partial<Record<OpeningColumn, number>> = {};
  for (const column of Object.keys(HEADINGS) as OpeningColumn[]) {
    for (const heading of HEADINGS[column]) {
      const at = keys.indexOf(key(heading));
      if (at >= 0 && !Object.values(found).includes(at)) {
        found[column] = at;
        break;
      }
    }
  }
  return found;
}

/**
 * A row's kind in the words people write it. Kasbon is read before bon, and piutang (owed to the
 * store) before utang (owed by it), as each contains the other.
 */
export function openingKindOf(text: string): OpeningKind | null {
  const words = key(text);
  if (words === '') return null;
  if (words.includes('kasbon')) return 'kasbon';
  if (words.includes('titip') || words.includes('deposit')) return 'deposit';
  if (words.includes('piutang')) return 'bon';
  if (words.includes('supplier') || words.includes('utang') || words.includes('nota')) {
    return 'supplier';
  }
  if (words.includes('bon')) return 'bon';
  return null;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const dayText = (y: number, m: number, d: number): string | null => {
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d
    ? `${String(y)}-${pad(m)}-${pad(d)}`
    : null;
};

/**
 * A calendar day as a sheet holds it: `2026-12-01`, `01/12/2026` or `1-12-26` (day first, as in
 * Indonesia), or an Excel date number. Undefined when the cell is empty, null when it is no date.
 */
export function openingDay(text: string): string | null | undefined {
  const s = text.trim();
  if (s === '' || s === '-') return undefined;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s);
  if (match !== null) return dayText(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (match !== null) {
    const year = Number(match[3]);
    return dayText(year < 100 ? 2000 + year : year, Number(match[2]), Number(match[1]));
  }
  // Excel counts days from 30 December 1899; a cell between 1955 and 2119 is taken as one.
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const at = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000);
    return dayText(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
  }
  return null;
}

const blank = (text: string): string | null => {
  const value = text.trim().replace(/\s+/g, ' ');
  return value === '' || value === '-' ? null : value;
};

const rupiah = (text: string): number | null => {
  const value = olseraNumber(text);
  return value === null || value <= 0 ? null : Math.round(value);
};

const HEADER_SEARCH_ROWS = 10;

/** The first of these that is wrong with a row, in the order a person would fix them. */
function problemOf(row: Omit<OpeningRow, 'problem'>, badDate: boolean): OpeningRowProblem | null {
  if (row.kind === null) return 'unknownKind';
  if (row.name === '') return 'noName';
  if (row.amount === null) return 'noAmount';
  if (badDate) return 'badDate';
  if ((row.kind === 'bon' || row.kind === 'deposit') && row.phone === null) return 'noPhone';
  if (row.kind === 'supplier' && row.nota === null) return 'noNota';
  if (row.kind === 'bon' && row.due === null) return 'noDue';
  if (row.kind === 'supplier' && row.due !== null && row.date !== null && row.due < row.date) {
    return 'dueBeforeDate';
  }
  if (row.kind === 'kasbon' && row.installment !== null && row.installment > row.amount) {
    return 'installmentAboveAmount';
  }
  return null;
}

/** The debts in a sheet's rows. The header is the first of the top rows with Jenis and Jumlah. */
export function readOpeningSheet(rows: readonly (readonly string[])[]): OpeningSheet {
  let headerAt = -1;
  let columns: Partial<Record<OpeningColumn, number>> = {};
  for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS); i += 1) {
    const found = columnsOf(rows[i] ?? []);
    if (found.kind !== undefined && found.amount !== undefined) {
      headerAt = i;
      columns = found;
      break;
    }
  }
  if (headerAt < 0) return { rows: [], problem: 'noHeader' };
  const cell = (row: readonly string[], column: OpeningColumn): string => {
    const at = columns[column];
    return at === undefined ? '' : (row[at] ?? '');
  };
  const out: OpeningRow[] = [];
  for (let i = headerAt + 1; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    if (row.every((value) => value.trim() === '')) continue;
    const date = openingDay(cell(row, 'date'));
    const due = openingDay(cell(row, 'due'));
    const read = {
      row: i + 1,
      kind: openingKindOf(cell(row, 'kind')),
      name: blank(cell(row, 'name')) ?? '',
      phone: blank(cell(row, 'phone')),
      nota: blank(cell(row, 'nota')),
      date: date ?? null,
      due: due ?? null,
      amount: rupiah(cell(row, 'amount')),
      installment: rupiah(cell(row, 'installment')),
      note: blank(cell(row, 'note')),
    };
    out.push({ ...read, problem: problemOf(read, date === null || due === null) });
  }
  return { rows: out, problem: out.length === 0 ? 'noRows' : null };
}
