// The box a person drags on the photo of signed paper, and the signature that follows it.
import { expect, test } from 'vitest';

import { draggedRegion, handleAt, PaperSignature, type PaperPhoto } from './paper-signature.js';
import type { PhotoPixels, PhotoRegion } from './signature-photo.js';

const BOX: PhotoRegion = { x: 0.2, y: 0.2, width: 0.4, height: 0.4 };
const REACH = { x: 0.08, y: 0.08 };

test('a press takes the corner near it, the box from inside, and the nearest corner from outside', () => {
  expect(handleAt(BOX, 0.22, 0.18, REACH)).toBe('nw');
  expect(handleAt(BOX, 0.58, 0.61, REACH)).toBe('se');
  expect(handleAt(BOX, 0.4, 0.4, REACH)).toBe('move');
  expect(handleAt(BOX, 0.95, 0.05, REACH)).toBe('ne');
  // A small box can still be moved by its middle.
  expect(handleAt({ x: 0.5, y: 0.5, width: 0.1, height: 0.1 }, 0.55, 0.55, REACH)).toBe('move');
});

test('a drag never leaves the photo, nor turns the box inside out', () => {
  expect(draggedRegion(BOX, 'move', 5, -5)).toMatchObject({ x: 0.6, y: 0, width: 0.4 });
  const shut = draggedRegion(BOX, 'se', -5, -5);
  expect(shut).toMatchObject({ x: 0.2, y: 0.2 });
  expect(shut.width).toBeCloseTo(0.08);
  const wide = draggedRegion(BOX, 'nw', -5, -5);
  expect(wide.x).toBe(0);
  expect(wide.width).toBeCloseTo(0.6);
});

/** White paper with one thick pen stroke, whatever part of it is read. */
function signed(reads: PhotoRegion[], ink = true): PaperPhoto {
  const width = 300;
  const height = 200;
  const data = new Uint8Array(width * height * 3).fill(230);
  for (let x = 90; ink && x < 210; x += 1) {
    const y = Math.round(100 + 25 * Math.sin(x / 9));
    for (let dy = -2; dy <= 2; dy += 1)
      data.fill(30, ((y + dy) * width + x) * 3, ((y + dy) * width + x + 1) * 3);
  }
  const pixels: PhotoPixels = { width, height, channels: 3, data };
  return {
    uri: 'photo',
    width,
    height,
    read: (region) => {
      reads.push(region);
      return Promise.resolve(pixels);
    },
  };
}

const settled = (paper: PaperSignature): Promise<void> =>
  new Promise((resolve) => {
    const look = (): void => {
      if (!paper.snapshot().reading) resolve();
    };
    paper.subscribe(look);
    look();
  });

test('it finds the signature by itself, and reads again where the box is dragged to', async () => {
  const reads: PhotoRegion[] = [];
  const paper = new PaperSignature(signed(reads));
  expect(paper.snapshot()).toMatchObject({ region: null, reading: true, signature: null });
  await settled(paper);
  const found = paper.snapshot();
  expect(found.region!.width).toBeLessThan(0.8);
  expect(found.signature).not.toBeNull();
  expect(found.uri).toMatch(/^data:image\/png;base64,/);

  paper.moveTo(BOX);
  // What was read belongs to the old box: nothing may be kept until the new one is read.
  expect(paper.snapshot()).toMatchObject({ region: BOX, reading: true });
  paper.settle();
  await settled(paper);
  expect(reads.at(-1)).toEqual(BOX);
});

test('paper with nothing on it still gives a box to move, and no signature', async () => {
  const paper = new PaperSignature(signed([], false));
  await settled(paper);
  expect(paper.snapshot()).toMatchObject({ signature: null, uri: null, failed: false });
  expect(paper.snapshot().region).not.toBeNull();
});

test('a photo that cannot be read says so', async () => {
  const paper = new PaperSignature({
    ...signed([]),
    read: () => Promise.reject(new Error('no pixels')),
  });
  await settled(paper);
  expect(paper.snapshot().failed).toBe(true);
});
