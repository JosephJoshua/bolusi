// "Unduh Excel": a list as an .xlsx file, the same on the phone and the PC. A list declares its
// sheet once (its columns and what each cell holds) and both clients write the rows their filters
// and search let through. Cells keep their type, so amounts add up and dates sort in Excel.
//
// The file is written here, without a spreadsheet library: one worksheet of inline strings, a
// header row that stays in sight with Excel's filter on it, and number formats for rupiah, counts
// and dates. fflate zips it, on Hermes as in a browser.
import { STORE_UTC_OFFSET_MS, storeClock } from '@bolusi/schemas';
import { strToU8, zipSync } from 'fflate';

/** What a cell holds; a column's kind decides how Excel shows and sorts it. */
export type SheetColumn<T> =
  | { readonly kind: 'text'; readonly header: string; readonly value: (row: T) => string | null }
  /** Whole numbers of things: stock, items, days. */
  | { readonly kind: 'count'; readonly header: string; readonly value: (row: T) => number | null }
  /** Whole rupiah. */
  | { readonly kind: 'rp'; readonly header: string; readonly value: (row: T) => number | null }
  /** A share as a fraction (0.125), shown as 12,5%. */
  | { readonly kind: 'percent'; readonly header: string; readonly value: (row: T) => number | null }
  /** A calendar day, `YYYY-MM-DD`. */
  | { readonly kind: 'day'; readonly header: string; readonly value: (row: T) => string | null }
  /** A day held as a moment (ms since the epoch), shown as that day in this device's time zone. */
  | { readonly kind: 'date'; readonly header: string; readonly value: (row: T) => number | null }
  /** A moment, ms since the epoch, shown in this device's time zone as the screen does. */
  | { readonly kind: 'time'; readonly header: string; readonly value: (row: T) => number | null };

export interface Sheet<T> {
  /** Already localized: the list's name, the file's name and its worksheet's. */
  readonly title: string;
  readonly columns: readonly SheetColumn<T>[];
  /** Its days, then its store: a long title is cut from the file's name before these. */
  readonly about?: readonly string[] | undefined;
  /** The last row, summing the others: outside Excel's filter, so sorting never moves it. */
  readonly total?: T | null | undefined;
  /** What the reader must know of the rows ("Hanya 200 catatan terbaru…"), said on the first line. */
  readonly remark?: string | undefined;
}

/** One list's "Unduh Excel": its name, and the file of what its view lets through (`listDownload`). */
export interface ListDownload extends Pick<Sheet<unknown>, 'title' | 'about' | 'remark'> {
  /** Reads the rows and writes the workbook, `note` its first line. */
  readonly write: (note: string) => Promise<{ readonly bytes: Uint8Array; readonly rows: number }>;
}

/** A list's download: its sheet, and every row its view lets through on all pages. */
export function listDownload<T>(sheet: Sheet<T>, rows: () => Promise<readonly T[]>): ListDownload {
  return {
    title: sheet.title,
    about: sheet.about,
    remark: sheet.remark,
    write: async (note) => {
      const all = await rows();
      return { bytes: writeSheet(sheet, all, note), rows: all.length };
    },
  };
}

/** The rows a paged read takes. */
export interface PageWindow {
  readonly offset: number;
  readonly limit: number;
}

/** The pages of a read that takes `limit`/`offset` (at most 100 a read), read until the last. */
export async function readEveryPage<T>(
  read: (window: PageWindow) => Promise<readonly T[]>,
): Promise<T[]> {
  const limit = 100;
  const rows: T[] = [];
  for (let offset = 0; ; offset += limit) {
    const page = await read({ offset, limit });
    rows.push(...page);
    if (page.length < limit) return rows;
  }
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Text as a file keeps it: spaces and joiners that only hold a line together on screen are plain. */
function plainText(text: string): string {
  return text.replace(/[\u200B\u2060\uFEFF]/g, '').replace(/[\u00A0\u202F]/g, ' ');
}

// The longest a list's name, or its days and store, run in a file's name; and the least left of
// the list's name when both are there.
const NAME_MAX = 80;
const NAME_MIN = 24;

/**
 * The file's name: the list, its days and store, and when it was taken on the store's clock,
 * `Barang 2026-12-09 14.05.xlsx`.
 */
export function sheetFileName(title: string, at: number, about: readonly string[] = []): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const clock = storeClock(at);
  const day = `${String(clock.year)}-${two(clock.month)}-${two(clock.day)}`;
  const cut = (text: string, room: number): string =>
    plainText(text)
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .trim()
      .slice(0, room)
      .trim();
  const of = cut(about.join(' '), NAME_MAX);
  const name = cut(title, Math.max(NAME_MIN, NAME_MAX - of.length)) || 'Bolusi';
  const safe = of === '' ? name : `${name} ${of}`;
  return `${safe} ${day} ${two(clock.hours)}.${two(clock.minutes)}.xlsx`;
}

// Characters of width one indent takes.
const INDENT = 2;

// Styles, by index into `cellXfs` below.
const STYLE = {
  // Text sits one indent in, so it never runs into a date or number set right before it.
  text: 0,
  header: 1,
  count: 2,
  rp: 3,
  day: 4,
  time: 5,
  note: 6,
  // Over numbers and dates, set right like them (docs/design-guide.md).
  headerEnd: 7,
  percent: 8,
} as const;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="&quot;Rp&quot;\\ #,##0;\\-&quot;Rp&quot;\\ #,##0"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy hh&quot;.&quot;mm"/><numFmt numFmtId="167" formatCode="0.0%"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" indent="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" indent="1"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf><xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

// Characters XML 1.0 cannot hold at all; a stray control character would make Excel refuse the file.
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function xml(text: string): string {
  return text
    .replace(NOT_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** `A`, `B`, … `Z`, `AA`: a column's letters from its index. */
function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

const EXCEL_EPOCH_DAYS = 25569; // 1970-01-01 as an Excel serial day
const DAY_MS = 86_400_000;

/** A moment as an Excel serial on the store's clock, as the screen shows it. */
function serialOfTime(ms: number): number {
  return (ms + STORE_UTC_OFFSET_MS) / DAY_MS + EXCEL_EPOCH_DAYS;
}

function serialOfDay(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  return (
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS + EXCEL_EPOCH_DAYS
  );
}

interface Cell {
  readonly xml: string;
  /** How wide it reads, in characters, for the column's width. */
  readonly width: number;
}

function textCell(ref: string, text: string, style: number): Cell {
  const shown = plainText(text).replace(NOT_XML, '');
  // Excel holds at most 32,767 characters in a cell.
  const kept = shown.length > 32_767 ? shown.slice(0, 32_767) : shown;
  const space = /^\s|\s$|\n/.test(kept) ? ' xml:space="preserve"' : '';
  return {
    xml: `<c r="${ref}" s="${String(style)}" t="inlineStr"><is><t${space}>${xml(kept)}</t></is></c>`,
    width:
      Math.max(...kept.split('\n').map((line) => line.length)) +
      (style === STYLE.text ? INDENT : 0),
  };
}

function numberCell(ref: string, value: number, style: number, width: number): Cell {
  return { xml: `<c r="${ref}" s="${String(style)}"><v>${String(value)}</v></c>`, width };
}

function cellOf<T>(column: SheetColumn<T>, row: T, ref: string): Cell | null {
  switch (column.kind) {
    case 'text': {
      const value = column.value(row);
      return value === null || value === '' ? null : textCell(ref, value, STYLE.text);
    }
    case 'count':
    case 'rp': {
      const value = column.value(row);
      if (value === null || !Number.isFinite(value)) return null;
      // Its digits and the dots between each three of them.
      const plain = String(Math.abs(Math.round(value))).length;
      const digits = plain + Math.floor((plain - 1) / 3);
      return numberCell(
        ref,
        Math.round(value),
        column.kind === 'rp' ? STYLE.rp : STYLE.count,
        digits + (column.kind === 'rp' ? 4 : 1),
      );
    }
    case 'percent': {
      const value = column.value(row);
      return value === null || !Number.isFinite(value)
        ? null
        : numberCell(ref, value, STYLE.percent, 7);
    }
    case 'day': {
      const value = column.value(row);
      const serial = value === null ? null : serialOfDay(value);
      return serial === null ? null : numberCell(ref, serial, STYLE.day, 11);
    }
    case 'date': {
      const value = column.value(row);
      return value === null || !Number.isFinite(value)
        ? null
        : numberCell(ref, Math.floor(serialOfTime(value)), STYLE.day, 11);
    }
    case 'time': {
      const value = column.value(row);
      return value === null || !Number.isFinite(value)
        ? null
        : numberCell(ref, serialOfTime(value), STYLE.time, 17);
    }
  }
}

/** One worksheet of a workbook: its columns, its rows and the line above them. */
export interface Worksheet<T> {
  readonly sheet: Pick<Sheet<T>, 'title' | 'columns' | 'total'>;
  readonly rows: readonly T[];
  /** Already localized ("Barang · diunduh 09/12/2026 14.05 · …"). */
  readonly note: string;
}

/** Holds rows of any kind beside each other: a workbook's sheets each have their own. */
export type AnyWorksheet = <R>(read: <T>(worksheet: Worksheet<T>) => R) => R;

/** A worksheet to set beside others in one workbook. */
export function worksheet<T>(one: Worksheet<T>): AnyWorksheet {
  return (read) => read(one);
}

/** A worksheet's XML, and the rows Excel's filter covers. */
function sheetXml<T>({ sheet, rows, note }: Worksheet<T>): { xml: string; filter: string } {
  const columns = sheet.columns;
  const last = columnName(Math.max(0, columns.length - 1));
  const widths = columns.map(
    (column) => column.header.length + 2 + (column.kind === 'text' ? INDENT : 0),
  );
  const lines: string[] = [];
  lines.push(`<row r="1">${textCell('A1', note, STYLE.note).xml}</row>`);
  lines.push(
    `<row r="2">${columns
      .map(
        (column, index) =>
          textCell(
            `${columnName(index)}2`,
            column.header,
            column.kind === 'text' ? STYLE.header : STYLE.headerEnd,
          ).xml,
      )
      .join('')}</row>`,
  );
  const total = sheet.total ?? null;
  (total === null ? rows : [...rows, total]).forEach((row, at) => {
    const r = at + 3;
    const cells = columns.map((column, index) => {
      const cell = cellOf(column, row, `${columnName(index)}${String(r)}`);
      if (cell !== null) widths[index] = Math.max(widths[index]!, cell.width + 1);
      return cell?.xml ?? '';
    });
    lines.push(`<row r="${String(r)}">${cells.join('')}</row>`);
  });
  const filtered = rows.length + 2;
  const end = filtered + (total === null ? 0 : 1);
  const cols = widths
    .map(
      (width, index) =>
        `<col min="${String(index + 1)}" max="${String(index + 1)}" width="${String(Math.min(60, Math.max(8, width)))}" customWidth="1"/>`,
    )
    .join('');
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${last}${String(end)}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${lines.join('')}</sheetData><autoFilter ref="A2:${last}${String(filtered)}"/></worksheet>`,
    filter: `$A$2:$${last}$${String(filtered)}`,
  };
}

/** A worksheet's name: at most 31 characters, none of []:*?/\, not starting or ending with '. */
function sheetNameOf(title: string): string {
  return (
    plainText(title)
      .replace(/[[\]:*?/\\]/g, ' ')
      .slice(0, 31)
      .replace(/^[\s']+|[\s']+$/g, '') || 'Bolusi'
  );
}

/**
 * The workbook: a first line saying what it is (and that filters narrowed it), the header row,
 * then one row per record. Excel's filter sits on the header and the header stays in sight.
 */
export function writeSheet<T>(
  sheet: Sheet<T>,
  rows: readonly T[],
  /** Already localized: the line above the table ("Barang · diunduh 09/12/2026 14.05 · …"). */
  note: string,
): Uint8Array {
  return writeBook([worksheet({ sheet, rows, note })]);
}

/** A workbook of several worksheets, each as `writeSheet` writes one. Their names must differ. */
export function writeBook(worksheets: readonly AnyWorksheet[]): Uint8Array {
  const sheets = worksheets.map((one, index) =>
    one((worksheet) => ({
      ...sheetXml(worksheet),
      name: sheetNameOf(worksheet.sheet.title),
      id: index + 1,
    })),
  );
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
    .map(
      ({ name, id }) =>
        `<sheet name="${xml(name)}" sheetId="${String(id)}" r:id="rId${String(id)}"/>`,
    )
    .join('')}</sheets><definedNames>${sheets
    .map(
      ({ name, id, filter }) =>
        `<definedName name="_xlnm._FilterDatabase" localSheetId="${String(id - 1)}" hidden="1">'${xml(name.replace(/'/g, "''"))}'!${filter}</definedName>`,
    )
    .join('')}</definedNames></workbook>`;
  return zipSync(
    {
      '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets
        .map(
          ({ id }) =>
            `<Override PartName="/xl/worksheets/sheet${String(id)}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join(
          '',
        )}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
      '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
      'xl/workbook.xml': strToU8(workbook),
      'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map(
          ({ id }) =>
            `<Relationship Id="rId${String(id)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${String(id)}.xml"/>`,
        )
        .join(
          '',
        )}<Relationship Id="rId${String(sheets.length + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
      'xl/styles.xml': strToU8(STYLES),
      ...Object.fromEntries(
        sheets.map((one) => [`xl/worksheets/sheet${String(one.id)}.xml`, strToU8(one.xml)]),
      ),
    },
    { level: 6 },
  );
}
