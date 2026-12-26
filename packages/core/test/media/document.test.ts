import {
  bigOle,
  docWords,
  OFFICE_PARTS,
  oleOf,
  textBytes,
  xlsBook,
  zipOf,
} from '@bolusi/test-support';
import { documentMimeOf, documentName, type DocumentMime } from '@bolusi/schemas';
import { deflateSync } from 'fflate';
import { describe, expect, test } from 'vitest';

import { isDocumentContent } from '../../src/index.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

const GOOD: readonly (readonly [DocumentMime, Uint8Array])[] = [
  ['application/pdf', textBytes('%PDF-1.7\n')],
  [XLSX, zipOf(OFFICE_PARTS.xlsx)],
  [DOCX, zipOf(OFFICE_PARTS.docx)],
  [PPTX, zipOf(OFFICE_PARTS.pptx)],
  ['application/vnd.ms-excel', oleOf(['Workbook'])],
  ['application/msword', oleOf(['WordDocument'])],
  ['text/csv', textBytes('nama;harga\r\nLCD;250000\r\n')],
  ['text/plain', textBytes('Kunci di laci.')],
];

describe('isDocumentContent', () => {
  test.each(GOOD)('takes a real %s', (mime, bytes) => {
    expect(isDocumentContent(bytes, mime)).toBe(true);
  });

  test('takes no kind for another', () => {
    for (const [mime] of GOOD) {
      for (const [other, bytes] of GOOD) {
        const words = ['text/csv', 'text/plain'];
        // Words are words: a list and a note have the same bytes, and a PDF's first line is text.
        if (mime === other || words.includes(mime)) continue;
        expect(isDocumentContent(bytes, mime), `${other} as ${mime}`).toBe(false);
      }
    }
  });

  test('refuses an Office file with macros, whichever way they are carried', () => {
    const xlsx = OFFICE_PARTS.xlsx;
    expect(isDocumentContent(zipOf({ ...xlsx, 'xl/vbaProject.bin': 'x' }), XLSX)).toBe(false);
    expect(isDocumentContent(zipOf({ ...xlsx, 'xl/macrosheets/sheet1.xml': 'x' }), XLSX)).toBe(
      false,
    );
    expect(isDocumentContent(zipOf({ ...xlsx, 'xl/activeX/activeX1.bin': 'x' }), XLSX)).toBe(false);
    expect(
      isDocumentContent(oleOf(['Workbook', '_VBA_PROJECT_CUR']), 'application/vnd.ms-excel'),
    ).toBe(false);
    expect(isDocumentContent(oleOf(['WordDocument', 'Macros']), 'application/msword')).toBe(false);
  });

  describe('an Office file as it is packed', () => {
    const packed = (parts: Readonly<Record<string, string>>): Uint8Array =>
      zipOf(parts, deflateSync);
    const types = OFFICE_PARTS.docx['[Content_Types].xml'];
    const typed = (list: string): boolean =>
      isDocumentContent(packed({ ...OFFICE_PARTS.docx, '[Content_Types].xml': list }), DOCX);
    const letters = (bytes: Uint8Array): string =>
      Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

    test('is taken, and refused where its list names a program under another name', () => {
      expect(typed(types)).toBe(true);
      expect(typed(types.replace('document.main', 'document.macroEnabled.main'))).toBe(false);
      // The same in letters this check would not read: written wide, or by their numbers.
      expect(typed(types.replace('document.main', 'document.macro&#69;nabled.main'))).toBe(false);
      expect(typed(`\u00ff\u00fe${[...types].map((char) => `${char}\u0000`).join('')}`)).toBe(
        false,
      );
    });

    test('is refused with two lists, or one that unpacks without end', () => {
      expect(
        isDocumentContent(
          packed({ ...OFFICE_PARTS.docx, '[content_types].xml': '<Types/>' }),
          DOCX,
        ),
      ).toBe(false);
      expect(typed(`${types}${' '.repeat(5 * 1024 * 1024)}`)).toBe(false);
    });

    test('may hold an equation, never a file set in as an object', () => {
      const holds = (name: string, object: string): boolean =>
        isDocumentContent(packed({ ...OFFICE_PARTS.docx, [name]: object }), DOCX);
      const object = 'word/embeddings/oleObject1.bin';
      expect(holds(object, letters(oleOf(['Equation Native'])))).toBe(true);
      expect(holds(object, letters(oleOf(['\u0001Ole10Native'])))).toBe(false);
      expect(holds(object, 'MZ')).toBe(false);
      expect(holds('word/evil.exe', 'x')).toBe(false);
      // Office finds a part by what refers to it, so another name changes nothing.
      for (const name of ['word/embeddings/oleObject1.dat', 'word/media/image1.png']) {
        expect(holds(name, letters(oleOf(['\u0001Ole10Native']))), name).toBe(false);
        expect(holds(name, 'MZ\u0090'), name).toBe(false);
      }
    });

    test('may hold a sheet, old or new, never one with a program in it', () => {
      const holds = (object: Uint8Array): boolean =>
        isDocumentContent(
          packed({ ...OFFICE_PARTS.docx, 'word/embeddings/oleObject1.bin': letters(object) }),
          DOCX,
        );
      const { xlsx } = OFFICE_PARTS;
      const bad = letters(oleOf(['\u0001Ole10Native']));
      expect(holds(oleOf(['Workbook']))).toBe(true);
      expect(holds(oleOf(['Workbook', '_VBA_PROJECT_CUR']))).toBe(false);
      expect(holds(oleOf([['Workbook', xlsBook(['sheet', 'macro'])]]))).toBe(false);
      expect(holds(packed(xlsx))).toBe(true);
      expect(holds(packed({ ...xlsx, 'xl/embeddings/oleObject1.bin': bad }))).toBe(false);
      expect(holds(oleOf([['Package', packed(xlsx)]]))).toBe(true);
      expect(
        holds(oleOf([['Package', packed({ ...xlsx, 'xl/embeddings/oleObject1.bin': bad })]])),
      ).toBe(false);
      expect(holds(packed({ 'program.txt': 'x' }))).toBe(false);
      expect(
        isDocumentContent(oleOf(['WordDocument', '\u0001Ole10Native']), 'application/msword'),
      ).toBe(false);
    });
  });

  test('takes a "Unicode" text of Windows Notepad, whatever letters it holds', () => {
    const wide = (words: string, big = false): Uint8Array =>
      Uint8Array.from(
        [...`\ufeff${words}`].flatMap((char) => {
          const pair = [char.charCodeAt(0) & 0xff, char.charCodeAt(0) >> 8];
          return big ? pair.reverse() : pair;
        }),
      );
    for (const big of [false, true]) {
      expect(isDocumentContent(wide('Harga \u2014 \u201cbaru\u201d\r\n', big), 'text/plain')).toBe(
        true,
      );
      expect(isDocumentContent(wide('<html>', big), 'text/plain')).toBe(false);
      expect(isDocumentContent(wide('a\u0000b', big), 'text/plain')).toBe(false);
    }
  });

  describe('an old Excel file', () => {
    const XLS = 'application/vnd.ms-excel';
    const taken = (book: Uint8Array, name = 'Workbook', small = false): boolean =>
      isDocumentContent(oleOf([[name, book]], { small }), XLS);

    test.each([5, 8] as const)('of BIFF%i is refused for a sheet that is a program', (version) => {
      const name = version === 5 ? 'Book' : 'Workbook';
      expect(taken(xlsBook(['sheet', 'chart'], { version }), name)).toBe(true);
      expect(taken(xlsBook(['sheet', 'macro'], { version }), name)).toBe(false);
      expect(taken(xlsBook(['sheet', 'module'], { version }), name)).toBe(false);
    });

    test('is refused when its list calls a macro sheet a plain one', () => {
      expect(taken(xlsBook(['macro'], { said: ['sheet'] }))).toBe(false);
    });

    test('is read the same where it is small, and under a name in other letters', () => {
      expect(taken(xlsBook(['sheet']), 'Workbook', true)).toBe(true);
      expect(taken(xlsBook(['sheet', 'macro']), 'Workbook', true)).toBe(false);
      const both = oleOf([
        ['Workbook', xlsBook(['sheet'])],
        ['WORKBOOK', xlsBook(['macro'])],
      ]);
      expect(isDocumentContent(both, XLS)).toBe(false);
    });

    test('that hides its sheets behind a password, or is cut, is not taken', () => {
      expect(taken(xlsBook(['sheet'], { locked: true }))).toBe(false);
      expect(taken(xlsBook(['sheet']).slice(0, 20))).toBe(false);
      expect(isDocumentContent(oleOf(['Workbook']).slice(0, 2048), XLS)).toBe(false);
    });
  });

  describe('an old Excel file made to be read for ever', () => {
    const XLS = 'application/vnd.ms-excel';
    const FILLED = xlsBook(['sheet']);
    const small = { sectors: 200, names: 1, streams: ['Workbook', 'A', 'B'], held: FILLED };
    const taken = (over: Partial<Parameters<typeof bigOle>[0]> = {}): boolean =>
      isDocumentContent(bigOle({ ...small, ...over }), XLS);

    test('is refused where a chain comes back to itself', () => {
      expect(taken()).toBe(true);
      expect(taken({ next: { names: 'itself' } })).toBe(false);
      expect(taken({ next: { held: 'itself' } })).toBe(false);
      // The small streams' own chain, in pieces of 64 bytes.
      const pieces = oleOf([['Workbook', new Uint8Array([...FILLED, ...new Uint8Array(200)])]], {
        small: true,
      });
      expect(isDocumentContent(pieces, XLS)).toBe(true);
      pieces[1536] = 0;
      expect(isDocumentContent(pieces, XLS)).toBe(false);
    });

    test('is refused where its table names itself again', () => {
      // Past 109 tables of 128 sectors the rest are named in a chain.
      const big = { ...small, sectors: 32_000 };
      expect(taken(big)).toBe(true);
      const looped = bigOle(big);
      // Its 251 tables come first, then the first list of them: now followed by itself.
      new DataView(looped.buffer).setUint32((251 + 1) * 512 + 508, 251, true);
      expect(isDocumentContent(looped, XLS)).toBe(false);
      const twice = bigOle(small);
      twice[80] = 0;
      expect(isDocumentContent(twice, XLS)).toBe(false);
    });

    test('is refused where two names share one book, or more hold one than any file does', () => {
      expect(taken({ streams: ['Workbook', 'Book'] })).toBe(false);
      expect(taken({ names: 100, streams: ['Workbook'] })).toBe(false);
    });

    test('of 16 MB costs no more than its size, whatever fills it', () => {
      const sectors = 32_767;
      // Four bytes to a record, and no end.
      const records = new Uint8Array(4);
      const files = [
        bigOle({ ...small, sectors, held: records }),
        bigOle({ ...small, sectors, names: 32_000, streams: ['Workbook'] }),
        bigOle({ ...small, sectors, names: 32_000, streams: ['A'.repeat(31)] }),
        bigOle({ ...small, sectors, names: 32_000, next: { names: 'itself' } }),
        bigOle({ ...small, sectors, held: FILLED }),
      ];
      const start = performance.now();
      expect(files.map((file) => isDocumentContent(file, XLS))).toEqual([
        false,
        false,
        false,
        false,
        true,
      ]);
      expect(performance.now() - start).toBeLessThan(15_000);
    }, 60_000);
  });

  test('of 16 MB of parts, an Office file costs no more than its size', () => {
    const parts = Object.fromEntries(
      Array.from({ length: 19_990 }, (_, i) => [`${String(i)}${'macro'.repeat(100)}`, '']),
    );
    const zip = zipOf({ ...OFFICE_PARTS.xlsx, ...parts });
    const start = performance.now();
    expect(isDocumentContent(zip, XLSX)).toBe(true);
    expect(performance.now() - start).toBeLessThan(15_000);
  }, 60_000);

  test('refuses a Word file from before Word 97, whose macros lie among its words', () => {
    expect(isDocumentContent(oleOf([['WordDocument', docWords(0x68)]]), 'application/msword')).toBe(
      false,
    );
  });

  test('refuses a zip that is no Office file, a cut one, and an app', () => {
    expect(isDocumentContent(zipOf({ 'a.txt': 'x' }), XLSX)).toBe(false);
    expect(isDocumentContent(zipOf({ 'AndroidManifest.xml': 'x' }), DOCX)).toBe(false);
    expect(isDocumentContent(zipOf(OFFICE_PARTS.xlsx).slice(0, 100), XLSX)).toBe(false);
    expect(isDocumentContent(new Uint8Array(0), XLSX)).toBe(false);
  });

  test('refuses a program, a web page, a drawing and a script named as text', () => {
    for (const words of [
      '<!DOCTYPE html><p>',
      ' <html>',
      '<svg xmlns="x">',
      '<?xml version="1.0"?>',
      '#!/bin/sh',
      'MZ\u0090\u0000',
      'a\u0000b',
      '',
    ]) {
      expect(isDocumentContent(textBytes(words), 'text/plain'), words).toBe(false);
    }
  });
});

describe('the name of a document', () => {
  test('its end says which it is, whatever type Windows gives it', () => {
    expect(documentMimeOf('Daftar Harga.CSV', 'application/vnd.ms-excel')).toBe('text/csv');
    expect(documentMimeOf('stok.xlsx', '')).toBe(XLSX);
    expect(documentMimeOf('image:1234', 'application/pdf')).toBe('application/pdf');
    for (const name of [
      'a.apk',
      'a.exe',
      'a.html',
      'a.svg',
      'a.zip',
      'a.xlsm',
      'a.docm',
      'a.ppt',
    ]) {
      expect(documentMimeOf(name, 'application/octet-stream'), name).toBeNull();
    }
  });

  test('is safe to save under and ends as its type does', () => {
    expect(documentName('nota.pdf', 'application/pdf', 120)).toBe('nota.pdf');
    expect(documentName('nota.apk', 'application/pdf', 120)).toBe('nota.apk.pdf');
    expect(documentName('../../etc/x.pdf', 'application/pdf', 120)).toBe('-..-etc-x.pdf');
    expect(documentName('nota\u202efdp.exe', 'application/pdf', 120)).toBe('notafdp.exe.pdf');
    expect(documentName('  ', 'text/csv', 120)).toBe('Dokumen.csv');
    const long = documentName(`${'a'.repeat(300)}.xlsx`, XLSX, 120);
    expect(long).toHaveLength(120);
    expect(long.endsWith('.xlsx')).toBe(true);
  });
});
