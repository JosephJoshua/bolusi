// Unit tests for assembly + integrity primitives (api/03-media §3.4). The magic-byte and hash
// checks are the load-bearing content-validation guards (falsified in the task report); this file
// pins their exact behavior at the class level (T-12): every mime, a mismatch, and a short file.
import { describe, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

import { OFFICE_PARTS, zipOf } from '@bolusi/test-support';

import { assembleChunks, isAllowedMime, magicBytesMatch } from './assemble.js';

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// An MP4's first box: its size, then "ftyp". A WebM starts with the EBML header.
const MP4 = [0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];
const WEBM = [0x1a, 0x45, 0xdf, 0xa3];

function bytes(prefix: number[], padTo = 0): Uint8Array {
  const out = new Uint8Array(Math.max(prefix.length, padTo));
  out.set(prefix, 0);
  return out;
}

describe('assembleChunks', () => {
  test('concatenates chunks in order and hashes the assembled bytes', () => {
    const a = Uint8Array.from([1, 2, 3]);
    const b = Uint8Array.from([4, 5]);
    const c = Uint8Array.from([6]);
    const assembled = assembleChunks([a, b, c]);
    expect([...assembled.bytes]).toEqual([1, 2, 3, 4, 5, 6]);
    const expected = createHash('sha256')
      .update(Uint8Array.from([1, 2, 3, 4, 5, 6]))
      .digest('hex');
    expect(assembled.sha256).toBe(expected);
  });

  test('empty input → empty bytes + sha of empty', () => {
    const assembled = assembleChunks([]);
    expect(assembled.bytes.length).toBe(0);
    expect(assembled.sha256).toBe(createHash('sha256').update(new Uint8Array(0)).digest('hex'));
  });
});

describe('magicBytesMatch (the whole allowlist — T-12)', () => {
  test('jpeg magic matches image/jpeg, not image/png', () => {
    expect(magicBytesMatch(bytes(JPEG, 20), 'image/jpeg')).toBe(true);
    expect(magicBytesMatch(bytes(JPEG, 20), 'image/png')).toBe(false);
  });

  test('png magic matches image/png, not image/jpeg', () => {
    expect(magicBytesMatch(bytes(PNG, 20), 'image/png')).toBe(true);
    expect(magicBytesMatch(bytes(PNG, 20), 'image/jpeg')).toBe(false);
  });

  test('a near-miss prefix (one byte off) does not match', () => {
    const almostJpeg = Uint8Array.from([0xff, 0xd8, 0xfe, 0, 0]);
    expect(magicBytesMatch(almostJpeg, 'image/jpeg')).toBe(false);
  });

  test('an mp4 carries "ftyp" after its box size; a webm its EBML header', () => {
    expect(magicBytesMatch(bytes(MP4, 20), 'video/mp4')).toBe(true);
    expect(magicBytesMatch(bytes(WEBM, 20), 'video/webm')).toBe(true);
    expect(magicBytesMatch(bytes(WEBM, 20), 'video/mp4')).toBe(false);
    expect(magicBytesMatch(bytes(MP4, 20), 'video/webm')).toBe(false);
    // "ftyp" at the start is not an mp4: the box size comes first.
    expect(magicBytesMatch(bytes(MP4.slice(4), 20), 'video/mp4')).toBe(false);
    expect(magicBytesMatch(Uint8Array.from(MP4.slice(0, 7)), 'video/mp4')).toBe(false);
  });

  test('a packed Office file is read inside: a renamed program is still named as one there', () => {
    const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const pack = (parts: Record<string, string>): Uint8Array => zipOf(parts, deflateRawSync);
    expect(magicBytesMatch(pack(OFFICE_PARTS.xlsx), XLSX)).toBe(true);
    const withMacros = (type: string): Uint8Array =>
      pack({
        ...OFFICE_PARTS.xlsx,
        '[Content_Types].xml': `<Types><Override PartName="/xl/gambar.bin" ContentType="${type}"/></Types>`,
        'xl/gambar.bin': 'x',
      });
    expect(magicBytesMatch(withMacros('application/vnd.ms-office.vbaProject'), XLSX)).toBe(false);
    expect(
      magicBytesMatch(withMacros('application/vnd.ms-excel.sheet.macroEnabled.main+xml'), XLSX),
    ).toBe(false);
    // A list that unpacks to far more than any real one is not unpacked to the end.
    const huge = pack({
      ...OFFICE_PARTS.xlsx,
      '[Content_Types].xml': ' '.repeat(5 * 1024 * 1024),
    });
    expect(magicBytesMatch(huge, XLSX)).toBe(false);
  });

  test('a file shorter than the signature never matches', () => {
    expect(magicBytesMatch(Uint8Array.from([0x89, 0x50]), 'image/png')).toBe(false);
  });
});

describe('isAllowedMime', () => {
  test('accepts photos and video clips, rejects everything else', () => {
    expect(isAllowedMime('image/jpeg')).toBe(true);
    expect(isAllowedMime('image/png')).toBe(true);
    expect(isAllowedMime('video/mp4')).toBe(true);
    expect(isAllowedMime('video/webm')).toBe(true);
    expect(isAllowedMime('image/gif')).toBe(false);
    expect(isAllowedMime('video/quicktime')).toBe(false);
    expect(isAllowedMime('application/octet-stream')).toBe(false);
  });
});
