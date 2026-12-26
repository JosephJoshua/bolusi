import { expect, test } from 'vitest';

import { dragged, squareOf, WHOLE, within, ZOOM_MAX } from '../src/renderer/photo-crop.js';

const WIDE = { width: 400, height: 200 };

test('the largest square in the middle comes first, and dragging stops at the picture’s edge', () => {
  expect(squareOf(WIDE, WHOLE)).toEqual({ left: 100, top: 0, edge: 200 });
  // The picture follows the hand: dragged right, its left part shows.
  const left = dragged(WIDE, WHOLE, { dx: 50, dy: 50 }, 100);
  expect(squareOf(WIDE, left)).toEqual({ left: 0, top: 0, edge: 200 });
  expect(squareOf(WIDE, dragged(WIDE, left, { dx: 500, dy: 0 }, 100)).left).toBe(0);
});

test('zooming out again brings the square back onto the picture', () => {
  const corner = within(WIDE, { x: 1, y: 1, zoom: 9 });
  expect(corner.zoom).toBe(ZOOM_MAX);
  expect(squareOf(WIDE, corner)).toEqual({ left: 350, top: 150, edge: 50 });
  expect(squareOf(WIDE, within(WIDE, { ...corner, zoom: 1 }))).toEqual({
    left: 200,
    top: 0,
    edge: 200,
  });
});
