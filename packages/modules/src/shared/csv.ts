// Reading a CSV file into rows of text, as an import reads a sheet a script or Excel wrote. Commas or
// semicolons (Excel set to Indonesian writes semicolons), quoted cells with doubled quotes and line
// breaks inside, a byte order mark, and CRLF line ends. Pure and platform-free, like xlsx.ts.

import { bytesToUtf8 } from '@bolusi/core';

/** The separator the header row uses most: a semicolon when it has more of them than commas. */
function separatorOf(text: string): ',' | ';' {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const count = (char: string) => firstLine.split(char).length - 1;
  return count(';') > count(',') ? ';' : ',';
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
 * A CSV file's bytes as text: UTF-8 when they are, else one byte per letter, as Excel on Windows
 * saves a plain "CSV" (its accents and the like come through; nothing is refused for them).
 */
export function csvText(bytes: Uint8Array): string {
  try {
    return bytesToUtf8(bytes);
  } catch {
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return text;
  }
}
