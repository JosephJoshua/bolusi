// What a document's bytes really are. A name and a type are the sender's to write; this reads the
// file itself, so one that runs, or can hold a program, is not taken as a sheet or a letter. The
// device asks before it keeps a file, and the server asks again before it stores one.
import type { DocumentMime } from '@bolusi/schemas';
import { Inflate } from 'fflate';

/** How much is unpacked at a time: what comes out is counted before the next piece goes in. */
const PACKED_STEP = 4096;

/**
 * Unpacks one part of an Office file; null where it does not unpack, or holds more than `most`
 * bytes (a small zip can hold gigabytes). With `start` it stops once that many bytes are out.
 */
function inflate(packed: Uint8Array, most: number, start = Infinity): Uint8Array | null {
  const pieces: Uint8Array[] = [];
  let length = 0;
  let ended = false;
  try {
    const unpacking = new Inflate((piece, last) => {
      pieces.push(piece);
      length += piece.length;
      ended = last;
    });
    for (let at = 0; at < packed.length && !ended; at += PACKED_STEP) {
      unpacking.push(packed.subarray(at, at + PACKED_STEP), at + PACKED_STEP >= packed.length);
      if (length >= start) break;
      if (length > most) return null;
    }
  } catch {
    return null;
  }
  if (!ended && length < start) return null;
  const out = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

const text = (bytes: Uint8Array, at: number, length: number): string => {
  let out = '';
  for (let i = at; i < at + length && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
};
const u16 = (bytes: Uint8Array, at: number): number =>
  (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
const u32 = (bytes: Uint8Array, at: number): number =>
  (u16(bytes, at) | (u16(bytes, at + 2) << 16)) >>> 0;

interface Part {
  readonly name: string;
  readonly method: number;
  readonly packedSize: number;
  readonly at: number;
}

const PARTS_MAX = 20_000;

/** The parts of a zip as its directory lists them; null for bytes that are no whole zip. */
function partsOf(bytes: Uint8Array): Part[] | null {
  if (!isZip(bytes)) return null;
  // The directory's end sits at the end of the file, before a comment of at most 64 KiB.
  let end = bytes.length - 22;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && u32(bytes, end) !== 0x06054b50) end -= 1;
  if (end < first) return null;
  const count = u16(bytes, end + 10);
  if (count === 0 || count > PARTS_MAX) return null;
  let at = u32(bytes, end + 16);
  const parts: Part[] = [];
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) return null;
    const nameLength = u16(bytes, at + 28);
    parts.push({
      name: text(bytes, at + 46, nameLength),
      method: u16(bytes, at + 10),
      packedSize: u32(bytes, at + 20),
      at: u32(bytes, at + 42),
    });
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return parts;
}

const CONTENT_TYPES = '[Content_Types].xml';
const CONTENT_TYPES_MAX = 4 * 1024 * 1024;
// A part that holds or runs a program: VBA, Excel 4 macro sheets, ActiveX controls.
const PROGRAM_PART = /vbaproject|vbadata|macrosheets?\/|dialogsheets\/|activex/i;
const PROGRAM_TYPE = /macroenabled|vbaproject|ms-excel\.(macrosheet|dialogsheet)|activex/i;
/** A part that runs by its own name, wherever in the file it lies. */
const RUNNING_PART =
  /\.(exe|com|scr|pif|bat|cmd|ps1|vbs?|vbe|jse?|wsf|wsh|msi|dll|cpl|hta|lnk|jar|apk|sh|reg)$/i;
/** How much the files set into one file unpack to at most, together. */
const INSIDE_MAX = 16 * 1024 * 1024;
/** How deep a file may lie in another: a sheet in a letter, and an object in that sheet. */
const DEPTH_MAX = 3;

/** What is left of what one document may unpack. */
interface Room {
  left: number;
}

function partBytes(bytes: Uint8Array, part: Part, most: number, start?: number): Uint8Array | null {
  const from = part.at + 30 + u16(bytes, part.at + 26) + u16(bytes, part.at + 28);
  const packed = bytes.subarray(from, from + part.packedSize);
  if (packed.length === 0) return packed;
  if (part.method === 0) return packed.length > most && start === undefined ? null : packed;
  return part.method === 8 ? inflate(packed, most, start) : null;
}

const SIGNATURE = 8;

/**
 * Whether a zip is an Office file (`main`: of one kind) that holds no program, in itself or in any
 * file set into it. Those are told by how their bytes begin: Office finds a part by what refers to
 * it, whatever its name says.
 */
function officeParts(
  bytes: Uint8Array,
  main: string | null,
  room: Room = { left: INSIDE_MAX },
  depth = 1,
): boolean {
  const parts = partsOf(bytes);
  if (parts === null) return false;
  // Names are the same in any case, and a reader may take either of two lists.
  const lists = parts.filter(({ name }) => name.toLowerCase() === CONTENT_TYPES.toLowerCase());
  const [types] = lists;
  if (types === undefined || lists.length > 1) return false;
  if (main !== null && !parts.some(({ name }) => name === main)) return false;
  if (parts.some(({ name }) => PROGRAM_PART.test(name) || RUNNING_PART.test(name))) return false;
  // The list of what each part is: a renamed program still has to be named as one there, in plain
  // letters. Written wide (UTF-16) or as "&#69;" they could not be read here.
  const list = partBytes(bytes, types, CONTENT_TYPES_MAX);
  if (list === null || list.includes(0)) return false;
  const said = text(list, 0, list.length);
  if (!said.includes('<') || said.includes('&#') || PROGRAM_TYPE.test(said)) return false;
  return parts.every((part) => {
    const start = partBytes(bytes, part, Infinity, SIGNATURE);
    if (start === null || text(start, 0, 2) === 'MZ') return false;
    if (!isOle(start) && !isZip(start)) return true;
    const inside = partBytes(bytes, part, room.left);
    return inside !== null && fileInside(inside, room, depth);
  });
}

/** Whether a file set into another holds no program. */
function fileInside(inside: Uint8Array, room: Room, depth: number): boolean {
  room.left -= inside.length;
  if (room.left < 0 || depth >= DEPTH_MAX) return false;
  if (isZip(inside)) return officeParts(inside, null, room, depth + 1);
  const entries = oleEntries(inside);
  return entries !== null && holdsNoProgram(entries, room, depth + 1);
}

const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const isOle = (bytes: Uint8Array): boolean => OLE.every((byte, i) => bytes[i] === byte);
const isZip = (bytes: Uint8Array): boolean => u32(bytes, 0) === 0x04034b50;

/** Reads one stream of an older Office file, once; null where it cannot be followed to its end. */
type OleStream = () => Uint8Array | null;
interface OleEntry {
  readonly name: string;
  readonly read: OleStream;
}

const readOnce = <T>(read: () => T): (() => T) => {
  let kept: { readonly value: T } | undefined;
  return () => (kept ??= { value: read() }).value;
};

/**
 * The streams and folders of an older Office file, at any depth; null for bytes that are no such
 * file. No sector of a whole file belongs to two chains or comes twice in one, so each is followed
 * once at most, and a file made to be read for ever costs no more than its own size.
 */
function oleEntries(bytes: Uint8Array): OleEntry[] | null {
  if (!isOle(bytes)) return null;
  const shift = u16(bytes, 30);
  if (shift !== 9 && shift !== 12) return null;
  const size = 1 << shift;
  const sector = (id: number): number => (id + 1) * size;
  const most = Math.ceil(bytes.length / size);
  const taken = new Uint8Array(most);
  /** Marks a sector as part of a chain; false for one that already is. */
  const take = (id: number): boolean => {
    if (taken[id] !== 0) return false;
    taken[id] = 1;
    return true;
  };
  // The table of which sector follows which: its first 109 sectors are named in the header, the
  // rest in a chain of their own. Names past what this file's size needs say nothing.
  const needed = Math.ceil(most / (size / 4));
  const table: number[] = [];
  for (let i = 0; i < 109; i += 1) table.push(u32(bytes, 76 + i * 4));
  let more = u32(bytes, 68);
  while (more < most && table.length < needed) {
    if (!take(more)) return null;
    const at = sector(more);
    for (let j = 0; j < size / 4 - 1; j += 1) table.push(u32(bytes, at + j * 4));
    more = u32(bytes, at + size - 4);
  }
  table.length = Math.min(table.length, needed);
  if (table.some((id) => id < most && !take(id))) return null;
  const next = (id: number): number => {
    const held = table[Math.floor(id / (size / 4))];
    return held === undefined || held >= most
      ? 0xffffffff
      : u32(bytes, sector(held) + (id % (size / 4)) * 4);
  };
  const whole = (first: number, length: number): Uint8Array | null => {
    if (length > bytes.length) return null;
    const out = new Uint8Array(length);
    let id = first;
    for (let done = 0; done < length; done += size) {
      const wanted = Math.min(size, length - done);
      if (sector(id) + wanted > bytes.length || !take(id)) return null;
      out.set(bytes.subarray(sector(id), sector(id) + wanted), done);
      id = next(id);
    }
    return out;
  };

  const entries: { name: string; first: number; length: number; root: boolean }[] = [];
  for (let at = u32(bytes, 48); at < most; at = next(at)) {
    if (!take(at)) return null;
    for (let entry = sector(at); entry < sector(at) + size; entry += 128) {
      const length = u16(bytes, entry + 64);
      if (entry + 128 > bytes.length || length < 4 || length > 64) continue;
      let name = '';
      for (let j = 0; j < length - 2; j += 2) name += String.fromCharCode(u16(bytes, entry + j));
      entries.push({
        name,
        first: u32(bytes, entry + 116),
        length: u32(bytes, entry + 120),
        root: bytes[entry + 66] === 5,
      });
    }
  }
  // Streams below the header's limit lie in pieces of 64 bytes inside the first folder's own stream.
  const small = u32(bytes, 56);
  const root = entries.find((entry) => entry.root);
  const pieces = readOnce(() => {
    const held = root === undefined ? null : whole(root.first, root.length);
    const list = whole(u32(bytes, 60), Math.min(u32(bytes, 64), most) * size);
    return held === null || list === null
      ? null
      : { held, list, taken: new Uint8Array(Math.ceil(held.length / 64)) };
  });
  const inPieces = (first: number, length: number): Uint8Array | null => {
    const all = pieces();
    if (all === null || length > all.held.length) return null;
    const out = new Uint8Array(length);
    let id = first;
    for (let done = 0; done < length; done += 64) {
      const wanted = Math.min(64, length - done);
      if (id * 64 + wanted > all.held.length || all.taken[id] !== 0) return null;
      all.taken[id] = 1;
      out.set(all.held.subarray(id * 64, id * 64 + wanted), done);
      id = id * 4 + 4 <= all.list.length ? u32(all.list, id * 4) : 0xffffffff;
    }
    return out;
  };
  return entries.map(({ name, first, length }) => ({
    name,
    read: readOnce(() => (length < small ? inPieces(first, length) : whole(first, length))),
  }));
}

// Macros, and a file set in as an object ("Ole10Native"), which can be any program.
const PROGRAM_STREAM = /^(_vba_project.*|vba|macros|_xlm.*|\u0001ole10native)$/i;

const BOF = 0x0809;
const EOF = 0x000a;
const FILEPASS = 0x002f;
const BOUNDSHEET = 0x0085;
/** What a sheet's own first record says it is, where that is a program: a VBA module, a macro sheet. */
const PROGRAM_SHEETS: readonly number[] = [0x0006, 0x0040];

/**
 * Whether an old Excel file's own list names only sheets and charts (BIFF5 and BIFF8). Excel 4
 * macros and Excel 5 modules are sheets of the workbook, so no stream's name tells of them. A
 * workbook under a password hides what its sheets are, and is not taken.
 */
function sheetsOnly(book: Uint8Array | null): boolean {
  if (book === null || u16(book, 0) !== BOF) return false;
  for (let at = 0; at + 4 <= book.length; at += 4 + u16(book, at + 2)) {
    const record = u16(book, at);
    if (record === EOF) return true;
    if (record === FILEPASS) return false;
    if (record === BOUNDSHEET) {
      const kind = book[at + 9];
      const sheet = u32(book, at + 4);
      if (kind !== 0 && kind !== 2) return false;
      if (u16(book, sheet) !== BOF || PROGRAM_SHEETS.includes(u16(book, sheet + 6))) return false;
    }
  }
  return false;
}

/** Whether a Word file is of Word 97 or later: the ones before keep their macros among the words. */
const wordsOnly = (words: Uint8Array | null): boolean =>
  words !== null && u16(words, 0) === 0xa5ec && u16(words, 2) >= 0x00c0;

/** Whether an older Office file, or an object of one, holds no macros and no file that has any. */
function holdsNoProgram(entries: readonly OleEntry[], room: Room, depth: number): boolean {
  return entries.every(({ name, read }) => {
    if (PROGRAM_STREAM.test(name)) return false;
    // Names in such a file are the same in any case, and one may hold the same book twice.
    switch (name.toLowerCase()) {
      case 'workbook':
      case 'book':
        return sheetsOnly(read());
      case 'worddocument':
        return wordsOnly(read());
      case 'package': {
        // A newer Office file set in as an object.
        const inside = read();
        return inside !== null && fileInside(inside, room, depth);
      }
      default:
        return true;
    }
  });
}

/** The books or letters one file holds at most: its own, and those set inside it as objects. */
const MAINS_MAX = 16;

function oldOffice(bytes: Uint8Array, main: readonly string[]): boolean {
  const entries = oleEntries(bytes);
  if (entries === null) return false;
  const mains = entries.filter(({ name }) => main.includes(name.toLowerCase())).length;
  return mains > 0 && mains <= MAINS_MAX && holdsNoProgram(entries, { left: INSIDE_MAX }, 1);
}

/** Words alone: no bytes a text never holds, and not a web page, a drawing or a script. */
function plainText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  // As Windows Notepad saves "Unicode": two bytes to a character.
  const wide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const step = wide ? 2 : 1;
  const [low, high] = bytes[0] === 0xff ? [0, 1] : [1, 0];
  for (let at = 0; at < bytes.length; at += step) {
    const char = wide ? (bytes[at + low] ?? 0) | ((bytes[at + high] ?? 0) << 8) : (bytes[at] ?? 0);
    if (char < 0x20 && char !== 0x09 && char !== 0x0a && char !== 0x0d && char !== 0x0c) {
      return false;
    }
  }
  const start = text(bytes, 0, 1024)
    .replaceAll('\u0000', '')
    .replace(/^(\u00ef\u00bb\u00bf|\u00ff\u00fe|\u00fe\u00ff)/, '')
    .trimStart()
    .toLowerCase();
  return !/^(#!|<\?|<!doctype|<!--|<(html|head|body|svg|script|xml)\b|mz\u0090)/.test(start);
}

/** Whether these bytes are the document they are said to be, and hold no program. */
export function isDocumentContent(bytes: Uint8Array, mime: DocumentMime): boolean {
  switch (mime) {
    case 'application/pdf':
      return text(bytes, 0, 5) === '%PDF-';
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      return officeParts(bytes, 'xl/workbook.xml');
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return officeParts(bytes, 'word/document.xml');
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
      return officeParts(bytes, 'ppt/presentation.xml');
    case 'application/vnd.ms-excel':
      return oldOffice(bytes, ['workbook', 'book']);
    case 'application/msword':
      return oldOffice(bytes, ['worddocument']);
    case 'text/csv':
    case 'text/plain':
      return plainText(bytes);
  }
}
