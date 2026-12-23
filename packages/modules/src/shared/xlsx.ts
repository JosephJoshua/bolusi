// Reading an Excel file (.xlsx) into rows of text: its first sheet as an import reads a back-office
// export, or every sheet as a person sees them (Tanya AI). An .xlsx is a zip of XML parts: the sheet's cells point into a shared list of
// strings or hold their value inline. Numbers come back as Excel stores them ("91047.62"), never
// formatted, so a reader parses them without guessing the locale; only a day read from every sheet
// is written out, since its number says nothing. Pure and platform-free: the same
// code runs on the PC, the phone and in tests.
import { strFromU8, unzipSync } from 'fflate';

/** Why a file could not be read as an Excel sheet. */
export class XlsxReadError extends Error {
  constructor(readonly reason: 'notXlsx' | 'noSheet' | 'tooLarge' | 'locked') {
    super(`xlsx: ${reason}`);
    this.name = 'XlsxReadError';
  }
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name] ?? whole;
  });
}

/** The text of every `<t>` in a run of rich text, phonetic guides (`<rPh>`) left out. */
function textOf(xml: string): string {
  const plain = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const match of plain.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)) {
    out += decodeXml(match[1] ?? '');
  }
  return out;
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match === null ? null : decodeXml(match[1] ?? '');
}

/** Column letters to a zero-based index: A is 0, Z is 25, AA is 26. */
function columnIndex(ref: string): number {
  let index = 0;
  for (const char of ref.replace(/\d+$/, '')) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

type Files = Readonly<Record<string, Uint8Array>>;

/** The most Excel itself holds: a file saying more is not one it wrote. */
export const MAX_COLUMNS = 16_384;
const MAX_ROWS = 1_048_576;

interface SheetPlace {
  readonly name: string;
  readonly path: string;
  readonly hidden: boolean;
}

/** The workbook's sheets by the workbook's own order, each with its name and place in the zip. */
function sheetsOf(files: Files): SheetPlace[] {
  const workbook = files['xl/workbook.xml'];
  const rels = files['xl/_rels/workbook.xml.rels'];
  if (workbook !== undefined && rels !== undefined) {
    const targets = new Map(
      [...strFromU8(rels).matchAll(/<Relationship\b[^>]*>/g)].map(([rel]) => {
        const target = attribute(rel, 'Target') ?? '';
        return [attribute(rel, 'Id'), target.startsWith('/') ? target.slice(1) : `xl/${target}`];
      }),
    );
    const listed = [...strFromU8(workbook).matchAll(/<sheet\b[^>]*>/g)].flatMap(([sheet]) => {
      const path = targets.get(attribute(sheet, 'r:id'));
      return path == null || files[path] === undefined
        ? []
        : [
            {
              name: attribute(sheet, 'name') ?? '',
              path,
              hidden: /hidden/i.test(attribute(sheet, 'state') ?? ''),
            },
          ];
    });
    if (listed.length > 0) return listed;
  }
  return Object.keys(files)
    .filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path))
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .map((path) => ({ name: '', path, hidden: false }));
}

/** The parts of the zip a sheet is read from; `maxBytes` is the most they may unpack to. */
function unpacked(bytes: Uint8Array, maxBytes: number): Files {
  let left = maxBytes;
  let over = false;
  try {
    const files = unzipSync(bytes, {
      filter: (file) => {
        const wanted =
          file.name === 'xl/workbook.xml' ||
          file.name === 'xl/_rels/workbook.xml.rels' ||
          file.name === 'xl/sharedStrings.xml' ||
          file.name === 'xl/styles.xml' ||
          file.name.startsWith('xl/worksheets/sheet');
        if (!wanted) return false;
        // A part kept unpacked takes its own size, whatever it says to unpack to.
        left -= Math.max(file.size, file.originalSize);
        if (left < 0) over = true;
        return !over;
      },
    });
    if (over) throw new XlsxReadError('tooLarge');
    return files;
  } catch (error) {
    throw error instanceof XlsxReadError ? error : new XlsxReadError('notXlsx');
  }
}

function sharedStrings(files: Files): string[] {
  const sst = files['xl/sharedStrings.xml'];
  if (sst === undefined) return [];
  return [...strFromU8(sst).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((si) =>
    textOf(si[1] ?? ''),
  );
}

/** A row that says something: where it stands on the sheet, from 0, and its cells by column. */
export interface SheetRow {
  readonly at: number;
  readonly cells: string[];
}

/** The sheet's rows in order. Trailing empty cells are dropped. */
function* sheetRows(
  xml: string,
  shared: readonly string[],
  numberAs: (raw: string, style: string | null) => string = (raw) => raw,
): Generator<SheetRow> {
  let after = 0;
  for (const row of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const at = Number(attribute(row[1] ?? '', 'r') ?? after + 1) - 1;
    if (!(at >= 0 && at < MAX_ROWS)) continue;
    after = at + 1;
    const cells: string[] = [];
    let next = 0;
    for (const cell of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1] ?? '';
      const body = cell[2] ?? '';
      const ref = attribute(attrs, 'r');
      const column = ref === null ? next : columnIndex(ref);
      if (!(column >= 0 && column < MAX_COLUMNS)) continue;
      next = column + 1;
      const type = attribute(attrs, 't');
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: string;
      if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = textOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else if (raw === undefined) value = '';
      else
        value =
          type === null || type === 'n' ? numberAs(raw, attribute(attrs, 's')) : decodeXml(raw);
      while (cells.length < column) cells.push('');
      cells[column] = value;
    }
    while (cells.length > 0 && cells[cells.length - 1]!.trim() === '') cells.pop();
    yield { at, cells };
  }
}

/** What a workbook of the business itself unpacks to at most. */
const IMPORT_MAX_BYTES = 400_000_000;

/**
 * The first sheet's rows, each a list of cell texts by column (empty cells are ''). Trailing empty
 * cells and empty rows at the end are dropped; rows keep their place, so row 5 of the sheet is
 * index 4 here.
 */
export function readXlsxRows(bytes: Uint8Array): string[][] {
  const files = unpacked(bytes, IMPORT_MAX_BYTES);
  const [first] = sheetsOf(files);
  if (first === undefined) {
    throw new XlsxReadError(files['xl/workbook.xml'] ? 'noSheet' : 'notXlsx');
  }
  const rows: string[][] = [];
  for (const { at, cells } of sheetRows(strFromU8(files[first.path]!), sharedStrings(files))) {
    if (cells.length === 0) continue;
    while (rows.length < at) rows.push([]);
    rows[at] = cells;
  }
  return rows;
}

/** Excel's own number formats that are a day, or a day and a time. */
export const DAY_FORMATS: ReadonlySet<number> = new Set([14, 15, 16, 17, 22]);

/** Whether a number format of the workbook's own writes a day. */
export function writesDay(code: string): boolean {
  // What is quoted, escaped or in brackets is printed as it is: "Rp", [$Rp-421], [Red].
  const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  return /y/i.test(bare) || /d.*m|m.*d/i.test(bare);
}

/** For each cell style, whether its number is a day. */
function dayStyles(files: Files): boolean[] {
  const styles = files['xl/styles.xml'];
  if (styles === undefined) return [];
  const xml = strFromU8(styles);
  const own = new Set(
    [...xml.matchAll(/<numFmt\b[^>]*>/g)].flatMap(([format]) => {
      return writesDay(attribute(format, 'formatCode') ?? '')
        ? [Number(attribute(format, 'numFmtId'))]
        : [];
    }),
  );
  const cells = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  return [...cells.matchAll(/<xf\b[^>]*>/g)].map(([style]) => {
    const format = Number(attribute(style, 'numFmtId'));
    return DAY_FORMATS.has(format) || own.has(format);
  });
}

/** Excel counts days from the end of 1899. */
const EXCEL_DAY_0 = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/** "2026-12-22" for the number Excel keeps a day as; null for one no calendar has. */
function dayOf(raw: string): string | null {
  const day = Math.floor(Number(raw));
  return day >= 1 && day < 2_958_466
    ? new Date(EXCEL_DAY_0 + day * DAY_MS).toISOString().slice(0, 10)
    : null;
}

/** A sum kept as 91047.619999999995 is 91047.62. */
const tidy = (raw: string): string => {
  const value = Number(raw);
  return raw.trim() === '' || !Number.isFinite(value) ? raw : String(Number(value.toPrecision(12)));
};

function* withoutEmpty(rows: Iterable<SheetRow>): Generator<SheetRow> {
  for (const row of rows) if (row.cells.length > 0) yield row;
}

/** A number as it is told: the day it stands for where its cell shows one. */
export const numberText = (raw: string, isDay: boolean): string =>
  (isDay ? dayOf(raw) : null) ?? tidy(raw);

/** Cells joined into one: their rows and columns, from 0, the last ones included. */
export interface Merged {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
}

/**
 * Says a cell joined over several rows in each of them, as a person reads it: the maker beside all
 * of its phones.
 */
export function* saidInEach(
  rows: Iterable<SheetRow>,
  merged: readonly Merged[],
): Generator<SheetRow> {
  const coming = merged.filter(({ top, bottom }) => bottom > top).sort((a, b) => a.top - b.top);
  let from = 0;
  let open: (Merged & { readonly text: string })[] = [];
  for (const { at, cells } of rows) {
    open = open.filter(({ bottom }) => bottom >= at);
    for (const { left, text } of open) {
      while (cells.length <= left) cells.push('');
      if (cells[left]!.trim() === '') cells[left] = text;
    }
    for (; from < coming.length && coming[from]!.top <= at; from += 1) {
      const one = coming[from]!;
      const text = one.top === at ? (cells[one.left] ?? '') : '';
      if (text.trim() !== '') open.push({ ...one, text });
    }
    yield { at, cells };
  }
}

function mergedOf(xml: string): Merged[] {
  const from = xml.lastIndexOf('<mergeCells');
  if (from < 0) return [];
  return [
    ...xml
      .slice(from)
      .matchAll(/<mergeCell\b[^>]*\bref="([A-Z]{1,3})(\d{1,7}):[A-Z]{1,3}(\d{1,7})"/g),
  ].map(([, column, top, bottom]) => ({
    top: Number(top) - 1,
    bottom: Number(bottom) - 1,
    left: columnIndex(column!),
  }));
}

export interface XlsxSheet {
  readonly name: string;
  /** Without the empty ones. */
  readonly rows: Iterable<SheetRow>;
}

/** Every sheet that is not hidden, read as it is gone through, so a reader stops where it has enough. */
export function* readXlsxSheets(bytes: Uint8Array, maxBytes: number): Generator<XlsxSheet> {
  const files = unpacked(bytes, maxBytes);
  const sheets = sheetsOf(files);
  if (sheets.length === 0) {
    throw new XlsxReadError(files['xl/workbook.xml'] ? 'noSheet' : 'notXlsx');
  }
  const shared = sharedStrings(files);
  const days = dayStyles(files);
  const numberAs = (raw: string, style: string | null): string =>
    numberText(raw, days[Number(style ?? 0)] === true);
  for (const { name, path, hidden } of sheets) {
    if (hidden) continue;
    const xml = strFromU8(files[path]!);
    const rows = withoutEmpty(sheetRows(xml, shared, numberAs));
    yield { name, rows: saidInEach(rows, mergedOf(xml)) };
  }
}
