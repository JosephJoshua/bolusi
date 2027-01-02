// PNGs as a phone's image library writes them: every row filter, 8 and 16 bits, with and without alpha.
import { zlibSync } from 'fflate';
import { expect, test } from 'vitest';

import { pngPixels } from './png-pixels.js';

const WIDTH = 5;
/** One row a filter: none, left, above, average, Paeth. */
const HEIGHT = 5;

function chunk(kind: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(
    [...kind].map((letter) => letter.charCodeAt(0)),
    4,
  );
  out.set(data, 8);
  return out;
}

function png(pixels: Uint8Array, channels: 3 | 4, depth: 8 | 16, colour = channels === 3 ? 2 : 6) {
  const size = channels * (depth / 8);
  const row = WIDTH * size;
  const raw = new Uint8Array((row + 1) * HEIGHT);
  const at = (x: number, y: number): number => (x < 0 || y < 0 ? 0 : pixels[y * row + x]!);
  for (let y = 0; y < HEIGHT; y += 1) {
    raw[y * (row + 1)] = y;
    for (let x = 0; x < row; x += 1) {
      const [a, b, c] = [at(x - size, y), at(x, y - 1), x < size ? 0 : at(x - size, y - 1)];
      const p = a + b - c;
      const near = [a, b, c].reduce((best, next) =>
        Math.abs(p - next) < Math.abs(p - best) ? next : best,
      );
      raw[y * (row + 1) + 1 + x] = at(x, y) - [0, a, b, (a + b) >> 1, near][y]!;
    }
  }
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, WIDTH);
  new DataView(header.buffer).setUint32(4, HEIGHT);
  header.set([depth, colour], 8);
  const packed = zlibSync(raw);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('tEXt', new Uint8Array(9)),
    // Split in two, as encoders do with a large picture.
    chunk('IDAT', packed.subarray(0, 10)),
    chunk('IDAT', packed.subarray(10)),
    chunk('IEND', new Uint8Array()),
  ];
  return new Uint8Array(parts.flatMap((part) => [...part]));
}

const made = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (i * 97 + (i >> 2) * 31) % 256);

test.each([3, 4] as const)('%i channels at 8 bits', (channels) => {
  const pixels = made(WIDTH * HEIGHT * channels);
  expect(pngPixels(png(pixels, channels, 8))).toEqual({
    width: WIDTH,
    height: HEIGHT,
    channels,
    data: pixels,
  });
});

test('16 bits are read to 8', () => {
  const pixels = made(WIDTH * HEIGHT * 8);
  const { data } = pngPixels(png(pixels, 4, 16));
  expect([...data]).toEqual([...pixels].filter((_, i) => i % 2 === 0));
});

test('anything else is refused, never read as a wrong picture', () => {
  expect(() => pngPixels(png(made(WIDTH * HEIGHT * 3), 3, 8, 3))).toThrow();
  expect(() => pngPixels(new Uint8Array(40))).toThrow();
});
