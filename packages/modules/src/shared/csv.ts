// Reading a CSV file into rows of text, as an import reads a sheet a script or Excel wrote. Commas,
// tabs or semicolons (Excel set to Indonesian writes semicolons), quoted cells with doubled quotes and line
// breaks inside, a byte order mark, and CRLF line ends. Pure and platform-free, like xlsx.ts.

import { bytesToUtf8 } from '@bolusi/core';

type Separator = ',' | ';' | '\t';

/** Lines looked at for the separator: a title or two may stand above the columns. */
const LINES_TRIED = 10;

/**
 * The separator most of the first lines hold, then the one used most. Alike, a tab or a semicolon is
 * the likelier: a comma is also in prices.
 */
function separatorOf(text: string): Separator {
  const lines = text
    .slice(0, 20_000)
    .split(/[\r\n]+/)
    .filter((line) => line.trim() !== '')
    .slice(0, LINES_TRIED);
  let best: Separator = ',';
  let most: readonly [number, number] = [0, 0];
  for (const separator of ['\t', ';', ','] as const) {
    const counts = lines.map((line) => line.split(separator).length - 1);
    const holding = counts.filter((count) => count > 0).length;
    const used = counts.reduce((sum, count) => sum + count, 0);
    if (holding > most[0] || (holding === most[0] && used > most[1])) {
      best = separator;
      most = [holding, used];
    }
  }
  return best;
}

export function readCsvRows(text: string): string[][] {
  const source = text.startsWith('﻿') ? text.slice(1) : text;
  const separator = separatorOf(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === separator) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Two bytes a letter, as Excel's "Unicode Text" and some banks save it: which of the two comes
 * first. Without a mark for it, the first letters say so by the empty byte of each.
 */
function utf16Low(bytes: Uint8Array): 0 | 1 | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 0;
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 1;
  const letters = [0, 2, 4, 6];
  if (bytes.length < 8) return null;
  if (letters.every((at) => bytes[at] !== 0 && bytes[at + 1] === 0)) return 0;
  return letters.every((at) => bytes[at] === 0 && bytes[at + 1] !== 0) ? 1 : null;
}

/**
 * A CSV file's bytes as text: UTF-16 or UTF-8 when they are, else one byte per letter, as Excel on Windows
 * saves a plain "CSV" (its accents and the like come through; nothing is refused for them).
 */
export function csvText(bytes: Uint8Array): string {
  const low = utf16Low(bytes);
  if (low !== null) {
    let text = '';
    for (let at = 0; at + 1 < bytes.length; at += 2) {
      text += String.fromCharCode(bytes[at + low]! | (bytes[at + 1 - low]! << 8));
    }
    return text;
  }
  try {
    return bytesToUtf8(bytes);
  } catch {
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return text;
  }
}
