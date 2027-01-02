// The pixels of a PNG the phone's own image library just wrote, for what reads a picture itself (a
// signature taken from a photo): React Native hands out files, never pixels.
import { unzlibSync } from 'fflate';

import type { PhotoPixels } from './signature-photo.js';

const text = (bytes: Uint8Array, at: number): string =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

/** Bytes a pixel takes a channel count: true colour (2) or true colour with alpha (6). */
const CHANNELS: Readonly<Record<number, 3 | 4>> = { 2: 3, 6: 4 };

/**
 * Red, green and blue (and alpha) of a PNG in true colour, as Android and iOS write a photo; a
 * 16-bit one, which iPhones with a wide-colour screen write, is read to 8.
 */
export function pngPixels(file: Uint8Array): PhotoPixels {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let header: { width: number; height: number; depth: number; channels: 3 | 4 } | null = null;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let at = 8; at + 8 <= file.length;) {
    const length = view.getUint32(at);
    const kind = text(file, at + 4);
    const data = file.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      const channels = CHANNELS[data[9]!];
      const depth = data[8]!;
      if (channels === undefined || (depth !== 8 && depth !== 16) || data[12] !== 0) {
        throw new Error('not a PNG a photo is written as');
      }
      header = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth, channels };
    } else if (kind === 'IDAT') {
      parts.push(data);
      size += length;
    } else if (kind === 'IEND') break;
    at += 12 + length;
  }
  if (header === null) throw new Error('not a PNG');
  const { width, height, depth, channels } = header;
  const packed = new Uint8Array(size);
  let filled = 0;
  for (const part of parts) {
    packed.set(part, filled);
    filled += part.length;
  }
  const pixel = (channels * depth) / 8;
  const row = width * pixel;
  const raw = unzlibSync(packed, { out: new Uint8Array((row + 1) * height) });
  // Each row is stored as its difference from the pixel to the left, the row above, or both.
  const bytes = new Uint8Array(row * height);
  for (let y = 0; y < height; y += 1) {
    const from = y * (row + 1);
    const filter = raw[from]!;
    const to = y * row;
    for (let x = 0; x < row; x += 1) {
      const left = x >= pixel ? bytes[to + x - pixel]! : 0;
      const up = y > 0 ? bytes[to + x - row]! : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const corner = x >= pixel && y > 0 ? bytes[to + x - row - pixel]! : 0;
        const byLeft = Math.abs(up - corner);
        const byUp = Math.abs(left - corner);
        const byCorner = Math.abs(left + up - 2 * corner);
        guess = byLeft <= byUp && byLeft <= byCorner ? left : byUp <= byCorner ? up : corner;
      }
      bytes[to + x] = raw[from + 1 + x]! + guess;
    }
  }
  if (depth === 8) return { width, height, channels, data: bytes };
  const data = new Uint8Array(bytes.length / 2);
  for (let i = 0; i < data.length; i += 1) data[i] = bytes[i * 2]!;
  return { width, height, channels, data };
}
