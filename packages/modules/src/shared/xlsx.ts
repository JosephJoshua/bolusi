// Reading the first sheet of an Excel file (.xlsx) into rows of text, as an import reads a
// back-office export. An .xlsx is a zip of XML parts: the sheet's cells point into a shared list of
// strings or hold their value inline. Numbers come back as Excel stores them ("91047.62"), never
// formatted, so a reader parses them without guessing the locale. Pure and platform-free: the same
// code runs on the PC, the phone and in tests.
import { strFromU8, unzipSync } from 'fflate';

/** Why a file could not be read as an Excel sheet. */
export class XlsxReadError extends Error {
  constructor(readonly reason: 'notXlsx' | 'noSheet') {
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

/** Where the workbook's first sheet sits in the zip, by the workbook's own order. */
function firstSheetPath(files: Readonly<Record<string, Uint8Array>>): string | null {
  const workbook = files['xl/workbook.xml'];
  const rels = files['xl/_rels/workbook.xml.rels'];
  if (workbook !== undefined && rels !== undefined) {
    const sheet = /<sheet\b[^>]*>/.exec(strFromU8(workbook))?.[0];
    const relId = sheet === undefined ? null : attribute(sheet, 'r:id');
    if (relId !== null) {
      for (const rel of strFromU8(rels).matchAll(/<Relationship\b[^>]*>/g)) {
        if (attribute(rel[0], 'Id') !== relId) continue;
        const target = attribute(rel[0], 'Target') ?? '';
        const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
        if (files[path] !== undefined) return path;
      }
    }
  }
  const sheets = Object.keys(files)
    .filter((path) => /^xl\/worksheets\/sheet\d+\.xml$/.test(path))
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
  return sheets[0] ?? null;
}

/**
 * The first sheet's rows, each a list of cell texts by column (empty cells are ''). Trailing empty
 * cells and empty rows at the end are dropped; rows keep their place, so row 5 of the sheet is
 * index 4 here.
 */
export function readXlsxRows(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) =>
        file.name === 'xl/workbook.xml' ||
        file.name === 'xl/_rels/workbook.xml.rels' ||
        file.name === 'xl/sharedStrings.xml' ||
        file.name.startsWith('xl/worksheets/sheet'),
    });
  } catch {
    throw new XlsxReadError('notXlsx');
  }
  const path = firstSheetPath(files);
  if (path === null) throw new XlsxReadError(files['xl/workbook.xml'] ? 'noSheet' : 'notXlsx');

  const shared: string[] = [];
  const sst = files['xl/sharedStrings.xml'];
  if (sst !== undefined) {
    for (const si of strFromU8(sst).matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) {
      shared.push(textOf(si[1] ?? ''));
    }
  }

  const rows: string[][] = [];
  const sheet = strFromU8(files[path]!);
  for (const row of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const at = Number(attribute(row[1] ?? '', 'r') ?? rows.length + 1) - 1;
    const cells: string[] = [];
    let next = 0;
    for (const cell of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1] ?? '';
      const body = cell[2] ?? '';
      const ref = attribute(attrs, 'r');
      const column = ref === null ? next : columnIndex(ref);
      next = column + 1;
      const type = attribute(attrs, 't');
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: string;
      if (type === 's') value = shared[Number(raw)] ?? '';
      else if (type === 'inlineStr') value = textOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '');
      else if (type === 'b') value = raw === '1' ? 'TRUE' : 'FALSE';
      else value = raw === undefined ? '' : decodeXml(raw);
      while (cells.length < column) cells.push('');
      cells[column] = value;
    }
    while (cells.length > 0 && cells[cells.length - 1]!.trim() === '') cells.pop();
    while (rows.length < at) rows.push([]);
    rows[at] = cells;
  }
  while (rows.length > 0 && rows[rows.length - 1]!.length === 0) rows.pop();
  return rows;
}
