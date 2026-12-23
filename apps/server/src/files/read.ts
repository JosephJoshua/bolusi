// Reading a PDF, an Excel workbook or a CSV into rows of cells (docs/ai.md, "Files in a question").
// It runs in a process of its own (worker.ts): a file is made by strangers, and one built to never
// end or to unpack without end must stop nobody else.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { csvText, readCsvRows } from '@bolusi/modules/shared/csv';
import { readXlsSheets } from '@bolusi/modules/shared/xls';
import { readXlsxSheets, XlsxReadError, type XlsxSheet } from '@bolusi/modules/shared/xlsx';
import { createCanvas } from '@napi-rs/canvas';
import {
  getDocument,
  OPS,
  PasswordResponses,
  type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';

import { FileReadError, type FileContent, type FilePart, type FileRow } from './content.js';

/** The most read of one file: a price list of every phone part is some thousands of rows. */
const MAX_ROWS = 20_000;
const MAX_CHARS = 1_500_000;
const MAX_CELL = 500;
const MAX_CELLS = 60;
const MAX_PAGES = 200;
const MAX_SHEETS = 50;
/** What an .xlsx may unpack to. */
const MAX_UNPACKED_BYTES = 120_000_000;

/** Scanned pages turned into pictures, and how large: small print stays readable. */
const MAX_SCANS = 6;
const SCAN_SIDE = 1_600;
const SCAN_QUALITY = 78;
/** A page with fewer letters than this is a picture with at most a page number on it. */
const WORDLESS = 20;
/** The largest picture inside a PDF that is drawn, in pixels. */
const MAX_IMAGE_PIXELS = 40_000_000;

/** Takes rows in until the file's share is used. */
class Taken {
  #rows = 0;
  #chars = 0;
  cut = false;

  /** Null once no more is taken. */
  row(at: number, cells: readonly string[]): FileRow | null {
    const kept = cells.slice(0, MAX_CELLS).map((cell) => {
      const text = cell.replace(/\s+/g, ' ').trim();
      return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL)}…` : text;
    });
    this.#rows += 1;
    this.#chars += kept.reduce((sum, cell) => sum + cell.length, 0);
    if (this.#rows > MAX_ROWS || this.#chars > MAX_CHARS) {
      this.cut = true;
      return null;
    }
    return { at, cells: kept };
  }
}

const starts = (bytes: Uint8Array, magic: readonly number[], from = 0): boolean =>
  magic.every((byte, i) => bytes[from + i] === byte);
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const PDF = [0x25, 0x50, 0x44, 0x46];
/** Excel before 2007, and any newer workbook locked with a password. */
const OLE = [0xd0, 0xcf, 0x11, 0xe0];

function isPdf(bytes: Uint8Array): boolean {
  // Readers accept a little before the mark, and some scanners write it.
  for (let from = 0; from < Math.min(1_024, bytes.length); from += 1) {
    if (starts(bytes, PDF, from)) return true;
  }
  return false;
}

/** The file by what it is, never by its name. */
export async function readFileContent(bytes: Uint8Array): Promise<FileContent> {
  const content = starts(bytes, ZIP)
    ? readWorkbook(readXlsxSheets(bytes, MAX_UNPACKED_BYTES))
    : starts(bytes, OLE)
      ? readWorkbook(readXlsSheets(bytes))
      : isPdf(bytes)
        ? await readPdf(bytes)
        : readCsv(bytes);
  if (content.scans.length === 0 && content.parts.every((part) => part.rows.length === 0)) {
    throw new FileReadError('empty');
  }
  return content;
}

const TROUBLE = {
  notXlsx: 'unreadable',
  noSheet: 'empty',
  tooLarge: 'tooLarge',
  locked: 'locked',
} as const;

function readWorkbook(sheets: Iterable<XlsxSheet>): FileContent {
  const taken = new Taken();
  const parts: FilePart[] = [];
  try {
    for (const sheet of sheets) {
      if (parts.length === MAX_SHEETS) return { kind: 'sheet', parts, scans: [], cut: true };
      const rows: FileRow[] = [];
      for (const { at, cells } of sheet.rows) {
        const row = taken.row(at + 1, cells);
        if (row === null) break;
        rows.push(row);
      }
      if (rows.length > 0) parts.push({ title: sheet.name.slice(0, 100), rows });
      if (taken.cut) break;
    }
  } catch (error) {
    if (!(error instanceof XlsxReadError)) throw error;
    throw new FileReadError(TROUBLE[error.reason]);
  }
  return { kind: 'sheet', parts, scans: [], cut: taken.cut };
}

function readCsv(bytes: Uint8Array): FileContent {
  const text = csvText(bytes);
  // Words hold no control characters: what does is some other kind of file.

  if (/[\u0000-\u0008\u000e-\u001f]/.test(text.slice(0, 4_000))) {
    throw new FileReadError('unreadable');
  }
  const taken = new Taken();
  const rows: FileRow[] = [];
  for (const [i, cells] of readCsvRows(text).entries()) {
    if (cells.every((cell) => cell.trim() === '')) continue;
    const row = taken.row(i + 1, cells);
    if (row === null) break;
    rows.push(row);
  }
  return { kind: 'sheet', parts: [{ title: '', rows }], scans: [], cut: taken.cut };
}

// ── PDF ─────────────────────────────────────────────────────────────────────────────────────────

/** Where the library keeps what it draws standard fonts and packed pictures with. */
const PDFJS = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const asset = (folder: string): string => `${join(PDFJS, folder)}/`;

async function readPdf(bytes: Uint8Array): Promise<FileContent> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    enableXfa: false,
    useSystemFonts: false,
    maxImageSize: MAX_IMAGE_PIXELS,
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
    verbosity: 0,
  });
  task.onPassword = (_: unknown, reason: number) => {
    if (reason === PasswordResponses.NEED_PASSWORD) void task.destroy();
    throw new FileReadError('locked');
  };
  const pdf = await task.promise.catch((error: unknown) => {
    const name = (error as { name?: string }).name;
    throw error instanceof FileReadError || name === 'PasswordException'
      ? new FileReadError('locked')
      : new FileReadError('unreadable');
  });
  const taken = new Taken();
  const parts: FilePart[] = [];
  const scans: { page: number; base64: string }[] = [];
  let cut = pdf.numPages > MAX_PAGES;
  let columns: readonly Span[] = [];
  for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES) && !taken.cut; number += 1) {
    const page = await pdf.getPage(number);
    const printed = await linesOf(page);
    columns = columnsOf(printed, columns);
    const lines = printed.map((line) => underColumns(line, columns));
    const letters = lines.reduce((sum, { cells }) => sum + cells.join('').length, 0);
    if (letters < WORDLESS && (await isDrawn(page))) {
      if (scans.length < MAX_SCANS) scans.push({ page: number, base64: await picture(page) });
      else cut = true;
    }
    const rows: FileRow[] = [];
    for (const [i, { cells, loose }] of lines.entries()) {
      const row = taken.row(i + 1, cells);
      if (row === null) break;
      rows.push(loose ? { ...row, loose } : row);
    }
    if (rows.length > 0) parts.push({ title: `halaman ${String(number)}`, rows });
    page.cleanup();
  }
  await task.destroy();
  return { kind: 'pdf', parts, scans, cut: cut || taken.cut };
}

/** From where to where across the page. */
interface Span {
  readonly from: number;
  readonly to: number;
}

interface PrintedCell extends Span {
  readonly text: string;
}

interface Word {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The page's words as lines of cells: words on one height are a line, and a gap wider than a letter
 * starts the next cell, as a printed table looks.
 */
async function linesOf(page: PDFPageProxy): Promise<PrintedCell[][]> {
  const { transform } = page.getViewport({ scale: 1 });
  const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
  const { items } = await page.getTextContent();
  const words = items.flatMap((item): Word[] => {
    if (!('str' in item) || item.str.trim() === '') return [];
    const [, , up, across, x, y] = item.transform as number[] as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return [
      {
        text: item.str,
        x: a * x + c * y + e,
        y: b * x + d * y + f,
        width: item.width,
        height: Math.hypot(up, across) || item.height || 10,
      },
    ];
  });
  words.sort((one, other) => one.y - other.y || one.x - other.x);
  const lines: Word[][] = [];
  for (const word of words) {
    const line = lines.at(-1);
    if (
      line !== undefined &&
      Math.abs(word.y - line[0]!.y) < Math.min(word.height, line[0]!.height) * 0.5
    ) {
      line.push(word);
    } else lines.push([word]);
  }
  return lines.map((line) => {
    line.sort((one, other) => one.x - other.x);
    const cells: PrintedCell[] = [];
    let end = Number.NEGATIVE_INFINITY;
    for (const { text, x, width, height } of line) {
      const gap = x - end;
      const last = cells.at(-1);
      end = Math.max(end, x + width);
      if (last === undefined || gap > height * 0.9) cells.push({ text, from: x, to: end });
      else {
        cells[cells.length - 1] = {
          text: `${last.text}${gap > height * 0.12 ? ' ' : ''}${text}`,
          from: last.from,
          to: end,
        };
      }
    }
    return cells;
  });
}

/** The columns a table's lines stand in: taken from the fullest kind of line the page has twice. */
function columnsOf(lines: readonly (readonly Span[])[], before: readonly Span[]): readonly Span[] {
  const times = new Map<number, number>();
  for (const { length } of lines) times.set(length, (times.get(length) ?? 0) + 1);
  const fullest = Math.max(0, ...[...times].flatMap(([cells, n]) => (n > 1 ? [cells] : [])));
  const full = lines.filter((line) => line.length === fullest);
  const own = (full[0] ?? []).map((_, i) => ({
    from: Math.min(...full.map((line) => line[i]!.from)),
    to: Math.max(...full.map((line) => line[i]!.to)),
  }));
  // A table that goes on from the page before may have a column empty all down this one.
  return before.length > own.length && full.every((line) => placesOf(line, before) !== null)
    ? before
    : own;
}

/** The column each cell stands under, from the left; null when one is under none or two share one. */
function placesOf(line: readonly Span[], columns: readonly Span[]): number[] | null {
  const places: number[] = [];
  for (const { from, to } of line) {
    const under = columns.flatMap((column, i) =>
      Math.min(to, column.to) - Math.max(from, column.from) > 0 ? [i] : [],
    );
    const [only] = under;
    if (only === undefined || under.length > 1 || only <= (places.at(-1) ?? -1)) return null;
    places.push(only);
  }
  return places;
}

/** The line's cells each in its column, an empty one where it has none; `loose` when that fails. */
function underColumns(
  line: readonly PrintedCell[],
  columns: readonly Span[],
): { readonly cells: string[]; readonly loose?: true } {
  const said = line.map(({ text }) => text);
  if (line.length === columns.length || line.length < 2) return { cells: said };
  const places = placesOf(line, columns);
  if (places === null) return { cells: said, loose: true };
  const cells = Array.from({ length: places.at(-1)! + 1 }, () => '');
  places.forEach((place, i) => {
    cells[place] = said[i]!;
  });
  return { cells };
}

/** Whether anything is drawn on it: a scan is one picture, a brochure many shapes. */
async function isDrawn(page: PDFPageProxy): Promise<boolean> {
  const { fnArray } = await page.getOperatorList();
  const pictures: ReadonlySet<number> = new Set([
    OPS.paintImageXObject,
    OPS.paintInlineImageXObject,
    OPS.paintImageMaskXObject,
  ]);
  return fnArray.length > 60 || fnArray.some((one) => pictures.has(one));
}

async function picture(page: PDFPageProxy): Promise<string> {
  const whole = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: SCAN_SIDE / Math.max(whole.width, whole.height) });
  const canvas = createCanvas(
    Math.max(1, Math.ceil(viewport.width)),
    Math.max(1, Math.ceil(viewport.height)),
  );
  await page.render({
    canvas: canvas as never,
    viewport,
    background: 'white',
  }).promise;
  return (await canvas.encode('jpeg', SCAN_QUALITY)).toString('base64');
}
