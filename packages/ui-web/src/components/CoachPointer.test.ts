// Where a lesson's hand and bubble stand (CoachPointer.tsx).
import { describe, expect, test } from 'vitest';
import { handStand } from '@bolusi/ui/coach-hand';

import { bubbleBeside, type CoachRect } from './CoachPointer.js';

const window = { width: 1024, height: 520 };
const bubble = { width: 320, height: 90 };
const apart = (a: CoachRect, b: CoachRect): boolean =>
  a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height;

describe('the bubble', () => {
  test.each([
    ['a tile at the top left', { x: 250, y: 120, width: 380, height: 88 }],
    ['a row as wide as the page', { x: 240, y: 260, width: 770, height: 56 }],
    ['a button in the top right corner', { x: 900, y: 90, width: 110, height: 36 }],
    ['a button in the bottom right corner', { x: 880, y: 470, width: 130, height: 36 }],
    ['one answer of a row', { x: 300, y: 300, width: 60, height: 32 }],
    ['a place in the sidebar', { x: 8, y: 200, width: 210, height: 40 }],
  ])('stands whole in the window, clear of %s and the hand', (_, at) => {
    const hand = handStand({ at }, window).box;
    const place = { ...bubbleBeside(at, hand, bubble, window), ...bubble };
    expect(place.x).toBeGreaterThanOrEqual(0);
    expect(place.y).toBeGreaterThanOrEqual(0);
    expect(place.x + place.width).toBeLessThanOrEqual(window.width);
    expect(place.y + place.height).toBeLessThanOrEqual(window.height);
    expect(apart(place, at)).toBe(true);
    expect(apart(place, hand)).toBe(true);
  });

  test('is not beside a small answer, where the other answers are', () => {
    const at = { x: 300, y: 200, width: 60, height: 32 };
    expect(bubbleBeside(at, null, bubble, window).side).toBe('below');
  });
});

test('the bubble takes the place that hides least', () => {
  const at = { x: 300, y: 200, width: 60, height: 32 };
  const under = { x: 200, y: 236, width: 300, height: 90 };
  expect(bubbleBeside(at, null, bubble, window, false, [under]).side).toBe('above');
});

test("a hand on the bubble's own button does not hang over what is to be read", () => {
  const at = { x: 700, y: 130, width: 70, height: 26 };
  const small = { width: 200, height: 90 };
  expect(
    bubbleBeside(at, null, small, window, false, [{ x: 640, y: 160, width: 200, height: 90 }]).side,
  ).toBe('above');
  const read = bubbleBeside(
    at,
    null,
    small,
    window,
    false,
    [{ x: 640, y: 160, width: 200, height: 90 }],
    56,
  );
  expect(read.side).not.toBe('above');
});

test('slides along a field, clear of the name over it', () => {
  const at = { x: 620, y: 180, width: 280, height: 40 };
  const name = { x: 620, y: 156, width: 60, height: 16 };
  const under = { x: 0, y: 230, width: 1024, height: 290 };
  const beside = { x: 200, y: 80, width: 400, height: 150 };
  const small = { width: 220, height: 70 };
  const place = bubbleBeside(at, null, small, window, true, [name, under, beside]);
  expect(place.side).toBe('above');
  expect(apart({ ...place, ...small }, name)).toBe(true);
});

test('stands over the name of a field with something at either end of it', () => {
  const at = { x: 620, y: 220, width: 150, height: 40 };
  const name = { x: 620, y: 196, width: 110, height: 16 };
  const small = { width: 220, height: 70 };
  const place = bubbleBeside(at, null, small, window, true, [
    name,
    { x: 0, y: 262, width: 1024, height: 258 },
    { x: 200, y: 130, width: 400, height: 130 },
    { x: 790, y: 130, width: 234, height: 130 },
  ]);
  expect(place.side).toBe('above');
  expect(apart({ ...place, ...small }, name)).toBe(true);
});
