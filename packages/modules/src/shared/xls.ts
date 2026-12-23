// Reading an Excel workbook from before 2007 (.xls), which older shop programs still write, into the
// same sheets of rows as readXlsxSheets. The file is a small file system (CFB) holding one stream of
// records (BIFF8); only the records that hold a sheet's name or a cell's value are read.
import {
  DAY_FORMATS,
  MAX_COLUMNS,
  numberText,
  saidInEach,
  writesDay,
  XlsxReadError,
  type Merged,
  type SheetRow,
  type XlsxSheet,
} from './xlsx.js';

const FREE_SECTOR = 0xffff_fff0;

/** The streams of the file by name, each put together from its sectors. */
function streamsOf(bytes: Uint8Array): (name: string) => Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = 1 << view.getUint16(30, true);
  const miniSize = 1 << view.getUint16(32, true);
  if (size < 512 || size > 4_096 || miniSize !== 64) throw new XlsxReadError('notXlsx');
  const sector = (index: number): number => (index + 1) * size;
  const perSector = size / 4;

  // The table of sectors, itself listed in the header and, past 109 parts, in a chain of its own.
  const parts: number[] = [];
  for (let i = 0; i < 109; i += 1) parts.push(view.getUint32(76 + i * 4, true));
  let more = view.getUint32(68, true);
  while (more < FREE_SECTOR && parts.length * size < bytes.length + 110 * size) {
    for (let i = 0; i < perSector - 1; i += 1)
      parts.push(view.getUint32(sector(more) + i * 4, true));
    more = view.getUint32(sector(more) + size - 4, true);
  }
  const table: number[] = [];
  for (const part of parts) {
    if (part >= FREE_SECTOR) continue;
    for (let i = 0; i < perSector; i += 1) table.push(view.getUint32(sector(part) + i * 4, true));
  }

  /** The pieces a chain names, one after another; a chain that turns back on itself is damaged. */
  const chain = (
    first: number,
    next: readonly number[],
    from: (index: number) => Uint8Array,
  ): Uint8Array => {
    const pieces: Uint8Array[] = [];
    for (let at = first; at < FREE_SECTOR; at = next[at] ?? FREE_SECTOR) {
      if (pieces.length > next.length) throw new XlsxReadError('notXlsx');
      pieces.push(from(at));
    }
    const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.length, 0));
    let to = 0;
    for (const piece of pieces) {
      whole.set(piece, to);
      to += piece.length;
    }
    return whole;
  };
  const big = (first: number): Uint8Array =>
    chain(first, table, (index) => bytes.subarray(sector(index), sector(index) + size));

  const directory = big(view.getUint32(48, true));
  const entries = new DataView(directory.buffer);
  const smallest = view.getUint32(56, true);
  const found = new Map<string, { readonly first: number; readonly length: number }>();
  let miniStart = FREE_SECTOR;
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const letters = Math.min(32, entries.getUint16(at + 64, true) / 2) - 1;
    let name = '';
    for (let i = 0; i < letters; i += 1) {
      name += String.fromCharCode(entries.getUint16(at + i * 2, true));
    }
    const kind = directory[at + 66];
    const first = entries.getUint32(at + 116, true);
    if (kind === 5) miniStart = first;
    else if (kind === 2) found.set(name, { first, length: entries.getUint32(at + 120, true) });
  }
  return (name) => {
    const stream = found.get(name);
    if (stream === undefined) return null;
    if (stream.length >= smallest) return big(stream.first).subarray(0, stream.length);
    const miniTable = big(view.getUint32(60, true));
    const links = new DataView(miniTable.buffer);
    const next = Array.from({ length: miniTable.length / 4 }, (_, i) =>
      links.getUint32(i * 4, true),
    );
    const small = big(miniStart);
    return chain(stream.first, next, (index) =>
      small.subarray(index * miniSize, (index + 1) * miniSize),
    ).subarray(0, stream.length);
  };
}

const RECORD = {
  formula: 0x06,
  end: 0x0a,
  password: 0x2f,
  more: 0x3c,
  sheet: 0x85,
  merged: 0xe5,
  numbers: 0xbd,
  style: 0xe0,
  strings: 0xfc,
  stringCell: 0xfd,
  number: 0x203,
  label: 0x204,
  bool: 0x205,
  formulaText: 0x207,
  packed: 0x27e,
  format: 0x41e,
  start: 0x809,
} as const;

/** The start of a stream of the version of 1997 to 2003. */
const BIFF8 = 0x0600;

interface Piece {
  readonly id: number;
  readonly data: Uint8Array;
}

/** The records from `from` to the end of their part of the stream. */
function* recordsOf(stream: Uint8Array, from: number): Generator<Piece> {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  for (let at = from; at + 4 <= stream.length;) {
    const id = view.getUint16(at, true);
    const length = view.getUint16(at + 2, true);
    yield { id, data: stream.subarray(at + 4, at + 4 + length) };
    if (id === RECORD.end) return;
    at += 4 + length;
  }
}

const u16 = (data: Uint8Array, at: number): number => (data[at] ?? 0) | ((data[at + 1] ?? 0) << 8);
const u32 = (data: Uint8Array, at: number): number =>
  (u16(data, at) | (u16(data, at + 2) << 16)) >>> 0;

/** Reads across a record and those that carry it on; letters carried on say anew how they are kept. */
class Reader {
  #piece = 0;
  #at = 0;
  constructor(private readonly pieces: readonly Uint8Array[]) {}

  get done(): boolean {
    return this.#piece >= this.pieces.length;
  }
  #settle(): boolean {
    let moved = false;
    while (!this.done && this.#at >= this.pieces[this.#piece]!.length) {
      this.#piece += 1;
      this.#at = 0;
      moved = true;
    }
    return moved;
  }
  byte(): number {
    this.#settle();
    return this.pieces[this.#piece]?.[this.#at++] ?? 0;
  }
  short(): number {
    return this.byte() | (this.byte() << 8);
  }
  skip(count: number): void {
    for (let left = count; left > 0 && !this.done;) {
      this.#settle();
      const step = Math.min(left, (this.pieces[this.#piece]?.length ?? 0) - this.#at);
      this.#at += step;
      left -= step;
      if (step === 0) return;
    }
  }
  /** `count` letters, each a byte or two; what marks them (bold runs, sounds) is passed over. */
  text(count: number): string {
    const flags = this.byte();
    const runs = (flags & 8) === 0 ? 0 : this.short();
    const sounds = (flags & 4) === 0 ? 0 : this.short() | (this.short() << 16);
    let wide = (flags & 1) !== 0;
    let out = '';
    for (let i = 0; i < count && !this.done; i += 1) {
      if (this.#settle() && !this.done) wide = (this.byte() & 1) !== 0;
      out += String.fromCharCode(wide ? this.short() : this.byte());
    }
    this.skip(runs * 4 + sounds);
    return out;
  }
}

/** A number packed in 30 bits: whole or the top of a double, and maybe a hundredth. */
function unpackedNumber(packed: number): number {
  let value: number;
  if ((packed & 2) !== 0) value = (packed | 0) >> 2;
  else {
    const double = new DataView(new ArrayBuffer(8));
    double.setUint32(4, (packed & 0xffff_fffc) >>> 0, true);
    value = double.getFloat64(0, true);
  }
  return (packed & 1) !== 0 ? value / 100 : value;
}

const doubleAt = (data: Uint8Array, at: number): number =>
  data.length < at + 8 ? 0 : new DataView(data.buffer, data.byteOffset + at, 8).getFloat64(0, true);

/** One sheet's rows; the records list its cells row by row. */
function rowsOf(
  stream: Uint8Array,
  from: number,
  strings: readonly string[],
  isDay: (style: number) => boolean,
): SheetRow[] {
  const rows = new Map<number, string[]>();
  const put = (row: number, column: number, text: string): void => {
    if (column >= MAX_COLUMNS || text.trim() === '') return;
    const cells = rows.get(row) ?? [];
    while (cells.length < column) cells.push('');
    cells[column] = text;
    rows.set(row, cells);
  };
  const merged: Merged[] = [];
  let formulaAt: readonly [number, number] | null = null;
  for (const { id, data } of recordsOf(stream, from)) {
    const row = u16(data, 0);
    const column = u16(data, 2);
    const number = (value: number, style = u16(data, 4), at = column): void =>
      put(row, at, numberText(String(value), isDay(style)));
    if (id === RECORD.merged) {
      for (let at = 2; at + 8 <= data.length; at += 8) {
        merged.push({ top: u16(data, at), bottom: u16(data, at + 2), left: u16(data, at + 4) });
      }
    } else if (id === RECORD.stringCell) put(row, column, strings[u32(data, 6)] ?? '');
    else if (id === RECORD.number) number(doubleAt(data, 6));
    else if (id === RECORD.packed) number(unpackedNumber(u32(data, 6)));
    else if (id === RECORD.numbers) {
      for (let at = 4, i = 0; at + 6 <= data.length - 2; at += 6, i += 1) {
        number(unpackedNumber(u32(data, at + 2)), u16(data, at), column + i);
      }
    } else if (id === RECORD.label)
      put(row, column, new Reader([data.subarray(8)]).text(u16(data, 6)));
    else if (id === RECORD.bool && data[7] === 0)
      put(row, column, data[6] === 1 ? 'TRUE' : 'FALSE');
    else if (id === RECORD.formula) {
      // A result that is no number says so in its last two bytes; words come in the next record.
      if (u16(data, 12) !== 0xffff) number(doubleAt(data, 6));
      else if (data[6] === 0) formulaAt = [row, column];
    } else if (id === RECORD.formulaText && formulaAt !== null) {
      put(formulaAt[0], formulaAt[1], new Reader([data.subarray(2)]).text(u16(data, 0)));
      formulaAt = null;
    }
  }
  const inOrder = [...rows].sort(([a], [b]) => a - b).map(([at, cells]) => ({ at, cells }));
  return [...saidInEach(inOrder, merged)];
}

/** Every sheet of an .xls that is not hidden; a newer workbook kept in the same kind of file is one with a password. */
export function* readXlsSheets(bytes: Uint8Array): Generator<XlsxSheet> {
  let streams: ReturnType<typeof streamsOf>;
  try {
    streams = streamsOf(bytes);
  } catch {
    throw new XlsxReadError('notXlsx');
  }
  if (streams('EncryptedPackage') !== null) throw new XlsxReadError('locked');
  const stream = streams('Workbook');
  if (stream === null || u16(stream, 0) !== RECORD.start || u16(stream, 4) !== BIFF8) {
    throw new XlsxReadError('notXlsx');
  }
  const sheets: { readonly name: string; readonly from: number; readonly hidden: boolean }[] = [];
  const styles: number[] = [];
  const days = new Set(DAY_FORMATS);
  const stringPieces: Uint8Array[] = [];
  let last = -1;
  for (const { id, data } of recordsOf(stream, 0)) {
    if (id === RECORD.password) throw new XlsxReadError('locked');
    // Kind 0 is a sheet of cells; the others are charts and macros.
    if (id === RECORD.sheet && data[5] === 0) {
      const hidden = ((data[4] ?? 0) & 3) !== 0;
      sheets.push({
        hidden,
        from: u32(data, 0),
        name: new Reader([data.subarray(7)]).text(data[6] ?? 0),
      });
    } else if (id === RECORD.style) styles.push(u16(data, 2));
    else if (id === RECORD.format) {
      if (writesDay(new Reader([data.subarray(4)]).text(u16(data, 2)))) days.add(u16(data, 0));
    } else if (id === RECORD.strings || (id === RECORD.more && last === RECORD.strings)) {
      stringPieces.push(data);
      last = RECORD.strings;
      continue;
    }
    last = id;
  }
  if (sheets.length === 0) throw new XlsxReadError('noSheet');
  const strings: string[] = [];
  const reader = new Reader(stringPieces);
  reader.skip(8);
  while (!reader.done && strings.length < stream.length) strings.push(reader.text(reader.short()));
  for (const { name, from, hidden } of sheets) {
    if (hidden) continue;
    yield {
      name,
      rows: rowsOf(stream, from, strings, (style) => days.has(styles[style] ?? 0)),
    };
  }
}
