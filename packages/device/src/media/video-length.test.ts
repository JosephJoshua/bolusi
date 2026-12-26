import { describe, expect, test } from 'vitest';

import { clipLengthMs } from './video-length.js';

const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
const u32 = (value: number): number[] => [
  (value >>> 24) & 0xff,
  (value >>> 16) & 0xff,
  (value >>> 8) & 0xff,
  value & 0xff,
];
const box = (kind: string, body: readonly number[]): number[] => [
  ...u32(body.length + 8),
  ...ascii(kind),
  ...body,
];
const mvhd = (scale: number, length: number): number[] =>
  box('mvhd', [...u32(0), ...u32(0), ...u32(0), ...u32(scale), ...u32(length), ...u32(0)]);
const lengthOf = (bytes: readonly number[]): Promise<number | null> => {
  const file = Uint8Array.from(bytes);
  return clipLengthMs(
    (from, length) => Promise.resolve(file.slice(from, from + length)),
    file.length,
  );
};

describe('clipLengthMs', () => {
  const start = box('ftyp', ascii('qt  0000'));
  test('reads it wherever the file keeps it, before or after the pictures', async () => {
    const moov = box('moov', [...box('udta', [1, 2]), ...mvhd(600, 7_500)]);
    const pictures = box('mdat', new Array<number>(500).fill(7));
    expect(await lengthOf([...start, ...moov, ...pictures])).toBe(12_500);
    expect(await lengthOf([...start, ...pictures, ...moov])).toBe(12_500);
  });

  test('says nothing for a cut file, one with no length, and no clip at all', async () => {
    expect(await lengthOf(start)).toBeNull();
    expect(await lengthOf([...start, ...box('moov', mvhd(600, 0))])).toBeNull();
    expect(await lengthOf([...start, ...u32(3), ...ascii('moov')])).toBeNull();
    expect(await lengthOf(ascii('%PDF-1.7 not a clip at all'))).toBeNull();
    expect(await lengthOf([])).toBeNull();
  });
});
