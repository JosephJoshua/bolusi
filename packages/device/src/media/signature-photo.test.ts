// A signature taken out of a photo of paper: what the shops' paper does to it is drawn here (colour,
// ruled lines, a shadow, a lamp on one side), and only the pen may come out.
import { describe, expect, test } from 'vitest';

import { extractSignature, findSignature, type PhotoPixels } from './signature-photo.js';

const WIDTH = 480;
const HEIGHT = 360;
/** Where the pen went, in pixels: a wavy line with a tall first letter. */
const PEN = { left: 150, right: 330, top: 130, bottom: 230 };

type Colour = readonly [number, number, number];
const PAPERS: Readonly<Record<string, Colour>> = {
  white: [228, 228, 224],
  yellow: [232, 214, 120],
  pink: [232, 168, 186],
};
const INKS: Readonly<Record<string, Colour>> = { blue: [38, 52, 140], black: [34, 32, 36] };

function paperPhoto(
  paper: Colour,
  ink: Colour | null,
  { ruled = false, shadow = false }: { ruled?: boolean; shadow?: boolean } = {},
): PhotoPixels {
  const data = new Uint8Array(WIDTH * HEIGHT * 3);
  const set = (x: number, y: number, colour: Colour, light: number): void => {
    for (let c = 0; c < 3; c += 1) data[(y * WIDTH + x) * 3 + c] = colour[c]! * light;
  };
  const lightAt = (x: number, y: number): number => {
    const lamp = 0.65 + (0.35 * x) / WIDTH;
    return shadow && x + y > 420 ? lamp * 0.6 : lamp;
  };
  let noise = 7;
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      noise = (noise * 1103515245 + 12345) % 2147483648;
      const line = ruled && y % 45 === 20 ? 0.82 : 1;
      set(x, y, paper, lightAt(x, y) * line * (0.985 + (noise / 2147483648) * 0.03));
    }
  }
  if (ink !== null) {
    for (let step = 0; step <= 4000; step += 1) {
      const along = step / 4000;
      const x = PEN.left + along * (PEN.right - PEN.left);
      const swing = ((PEN.bottom - PEN.top) / 2) * (1 - along * 0.6);
      const y = (PEN.top + PEN.bottom) / 2 + swing * Math.sin(along * 22);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const [px, py] = [Math.round(x + dx), Math.round(y + dy)];
          set(px, py, ink, lightAt(px, py));
        }
      }
    }
  }
  return { width: WIDTH, height: HEIGHT, channels: 3, data };
}

/** The part of the photo inside the box found, as a phone hands it over for the second reading. */
function cut(photo: PhotoPixels): PhotoPixels {
  const region = findSignature(photo);
  if (region === null) throw new Error('no signature found');
  const left = Math.floor(region.x * photo.width);
  const top = Math.floor(region.y * photo.height);
  const width = Math.round(region.width * photo.width);
  const height = Math.round(region.height * photo.height);
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const from = ((top + y) * photo.width + left) * 3;
    data.set(photo.data.subarray(from, from + width * 3), y * width * 3);
  }
  return { width, height, channels: 3, data };
}

const share = (ink: Uint8Array): number => ink.reduce((sum, bit) => sum + bit, 0) / ink.length;

describe.each(Object.entries(PAPERS))('%s paper', (_name, paper) => {
  test.each(Object.entries(INKS))(
    'in %s: the box is around the signature, and only the pen is kept',
    (_pen, ink) => {
      const photo = paperPhoto(paper, ink, { ruled: true, shadow: true });
      const region = findSignature(photo)!;
      const [left, top] = [region.x * WIDTH, region.y * HEIGHT];
      const [right, bottom] = [left + region.width * WIDTH, top + region.height * HEIGHT];
      // All of it inside, and not the whole sheet.
      expect(left).toBeLessThanOrEqual(PEN.left + 2);
      expect(right).toBeGreaterThanOrEqual(PEN.right - 2);
      expect(top).toBeLessThanOrEqual(PEN.top + 4);
      expect(bottom).toBeGreaterThanOrEqual(PEN.bottom - 4);
      expect(region.width * region.height).toBeLessThan(0.5);

      const { signature, cut: off } = extractSignature(cut(photo))!;
      expect(off).toBe(false);
      expect(signature).toMatchObject({ width: 800, height: 400 });
      // A shadow or the paper's colour let through would fill far more of it, a lost pen far less.
      expect(share(signature.ink)).toBeGreaterThan(0.02);
      expect(share(signature.ink)).toBeLessThan(0.25);
      // No ruled line runs the width of it.
      for (let y = 0; y < 400; y += 1) {
        expect(share(signature.ink.subarray(y * 800, (y + 1) * 800))).toBeLessThan(0.6);
      }
    },
  );

  test('with nothing written on it has no signature', () => {
    expect(findSignature(paperPhoto(paper, null, { ruled: true, shadow: true }))).toBeNull();
    expect(extractSignature(paperPhoto(paper, null, { ruled: true }))).toBeNull();
  });
});

test('a heading in print is not taken for a signature', () => {
  const { width, height, channels, data } = paperPhoto(PAPERS['white']!, null);
  // Seven upright letters, each two stems and a bar.
  for (let letter = 0; letter < 7; letter += 1) {
    const left = 120 + letter * 30;
    for (let y = 150; y < 180; y += 1) {
      for (let x = left; x < left + 20; x += 1) {
        if (x > left + 3 && x < left + 16 && Math.abs(y - 165) > 2) continue;
        data.fill(30, (y * width + x) * 3, (y * width + x + 1) * 3);
      }
    }
  }
  expect(findSignature({ width, height, channels, data: data as Uint8Array })).toBeNull();
});

test('a box that cuts through a stroke says so', () => {
  const whole = cut(paperPhoto(PAPERS['white']!, INKS['blue']!));
  const width = Math.round(whole.width * 0.6);
  const data = new Uint8Array(width * whole.height * 3);
  for (let y = 0; y < whole.height; y += 1) {
    data.set(
      whole.data.subarray(y * whole.width * 3, (y * whole.width + width) * 3),
      y * width * 3,
    );
  }
  expect(extractSignature({ ...whole, width, data })!.cut).toBe(true);
});

test('the stroke drawn under a signature stays, a printed line there goes', () => {
  const photo = paperPhoto(PAPERS['white']!, INKS['blue']!);
  const line = (thick: number, colour: number): number => {
    const data = new Uint8Array(photo.data);
    for (let x = 140; x < 340; x += 1) {
      for (let y = 250; y < 250 + thick; y += 1)
        data.fill(colour, (y * WIDTH + x) * 3, (y * WIDTH + x + 1) * 3);
    }
    const { ink } = extractSignature({ ...photo, data })!.signature;
    const rows = [...Array(400).keys()].filter(
      (y) => share(ink.subarray(y * 800, y * 800 + 800)) > 0.5,
    );
    return rows.length;
  };
  expect(line(3, 45)).toBeGreaterThan(0);
  expect(line(1, 130)).toBe(0);
});

test('a quarter turn stands a sideways signature up', () => {
  const part = cut(paperPhoto(PAPERS['white']!, INKS['blue']!));
  const height = (turns: 0 | 1): number => {
    const { ink } = extractSignature(part, turns)!.signature;
    const rows = [...Array(400).keys()].filter((y) =>
      ink.subarray(y * 800, y * 800 + 800).includes(1),
    );
    return rows.at(-1)! - rows[0]!;
  };
  const columns = (turns: 0 | 1): number => {
    const { ink } = extractSignature(part, turns)!.signature;
    const inked = [...Array(800).keys()].filter((x) =>
      [...Array(400).keys()].some((y) => ink[y * 800 + x] === 1),
    );
    return inked.at(-1)! - inked[0]!;
  };
  expect(columns(0)).toBeGreaterThan(height(0));
  expect(height(1)).toBeGreaterThan(columns(1));
});
